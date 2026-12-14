import { type CheerioAPI, load } from "cheerio"
import { fail } from "../errors"
import type { SourceBlock, SourceDocument } from "../parse/document"
import { cleanInline, normalizeWhitespace } from "./normalize"
import { figureLabel } from "./pdf-figures"

/** DOM node type as exposed by cheerio (domhandler is not a direct dependency). */
type AnyNode = ReturnType<CheerioAPI>[number]

export const PAYWALL_MESSAGE =
  "Full text is not accessible at this URL. Ask the user to provide a local PDF; do not infer the paper from its abstract."
const PAYWALL_TITLE =
  /(?:sign in|log in|login|purchase|access denied|enable javascript|captcha|checking your browser|just a moment|subscribe|institutional access)/iu
/** Below this many characters of body prose, a page is treated as abstract-only. */
export const MINIMUM_FULL_TEXT_CHARACTERS = 2500

const DISPLAY_MATH = ".ltx_equation, .ltx_equationgroup, math[display='block']"
const BLOCK_SELECTOR = [
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "li",
  "figcaption",
  "caption",
  "pre",
  DISPLAY_MATH,
  ".ltx_bibitem",
].join(", ")

/** Extract semantic article blocks from HTML; throws `paywalled` when no full text is present. */
export function extractHtml(html: string, canonicalUrl?: string, pageUrl?: string): SourceDocument {
  const $ = load(html)
  const figureRefs = readFigureRefs($, pageUrl ?? canonicalUrl)
  const pageTitle = $("title").first().text()
  const metadata = readMetadata($, canonicalUrl)
  $(
    "script, style, noscript, nav, header, footer, form, button, svg, .ltx_page_footer, .ltx_authors",
  ).remove()
  const root = $("article.ltx_document, article, main, [role='main']").first()
  const scope = root.length > 0 ? root : $("body")
  const blocks: SourceBlock[] = []
  scope.find(BLOCK_SELECTOR).each((_index, element) => {
    const $element = $(element)
    if ($element.parents(".ltx_bibitem, pre").length > 0) return
    if ($element.parents(DISPLAY_MATH).length > 0) return
    if ($element.is("p, li") && $element.parents("p, li, figcaption, caption").length > 0) return
    if ($element.is("p, li") && $element.parents("table, .ltx_tabular").length > 0) return
    if ($element.parents(".ltx_note_outer").length > 0) return
    if ($element.is("h1, h2, h3, h4, h5, h6")) {
      const text = cleanInline(inlineText($, element))
      if (text !== "")
        blocks.push({ kind: "heading", text, level: Number(element.tagName.slice(1)) })
      return
    }
    if ($element.is("pre")) {
      const text = $element.text().replace(/^\n+|\n+$/gu, "")
      if (text.trim() !== "") blocks.push({ kind: "code", text, language: languageOf($, element) })
      return
    }
    if ($element.is(DISPLAY_MATH)) {
      const latex = $element
        .find("math")
        .map((_i, math) => texOf($, math))
        .get()
        .filter(Boolean)
      const own = $element.is("math") ? [texOf($, element)] : []
      const tex = [...own, ...latex].join(" \\\\ ").trim()
      const text = tex || normalizeWhitespace($element.text())
      if (text !== "")
        blocks.push({ kind: "equation", text, format: tex === "" ? "text" : "latex" })
      return
    }
    if ($element.is(".ltx_bibitem")) {
      const label = cleanInline($element.find(".ltx_tag_bibitem").first().text()) || null
      const parts = $element.find(".ltx_bibblock")
      const text = cleanInline(
        parts.length > 0
          ? parts
              .map((_i, part) => inlineText($, part))
              .get()
              .join(" ")
          : inlineText($, element).replace(label ?? "", ""),
      )
      if (text !== "") {
        blocks.push({
          kind: "reference",
          text,
          label,
          doi: doiOf(text),
          url: $element.find("a[href^='http']").first().attr("href") ?? urlOf(text) ?? null,
        })
      }
      return
    }
    const notes = $element
      .find(".ltx_note_content")
      .map((_i, note) => {
        const clone = $(note).clone()
        clone.find(".ltx_note_mark, .ltx_tag_note").remove()
        return cleanInline(inlineText($, clone.get(0) as AnyNode))
      })
      .get()
      .filter(Boolean)
    const text = cleanInline(inlineText($, element, true))
    const caption = $element.is("figcaption, caption") || $element.hasClass("ltx_caption")
    if (text !== "") blocks.push({ kind: "paragraph", text, role: caption ? "caption" : "body" })
    for (const note of notes) blocks.push({ kind: "paragraph", text: note, role: "body" })
  })
  const prose = blocks
    .filter((block) => block.kind === "paragraph")
    .reduce((sum, block) => sum + block.text.length, 0)
  const headings = blocks.filter((block) => block.kind === "heading").length
  if (prose < MINIMUM_FULL_TEXT_CHARACTERS || (PAYWALL_TITLE.test(pageTitle) && headings < 3)) {
    fail("paywalled", PAYWALL_MESSAGE)
  }
  return { metadata, blocks, figureRefs }
}

/** Text of an element with inline math as `$LaTeX$` and footnotes optionally removed. */
/** The first image of each captioned figure, resolved against the page (and its <base>). */
function readFigureRefs($: CheerioAPI, pageUrl?: string): { label: string; url: string }[] {
  if (pageUrl === undefined) return []
  let base = pageUrl
  const baseHref = $("base[href]").first().attr("href")
  try {
    if (baseHref !== undefined) base = new URL(baseHref, pageUrl).href
  } catch {
    // Keep the page URL.
  }
  const refs: { label: string; url: string }[] = []
  const seen = new Set<string>()
  $("figure").each((_index, element) => {
    const $figure = $(element)
    const caption = cleanInline($figure.children("figcaption").first().text())
    const found = figureLabel(caption)
    const src = $figure.find("img[src]").first().attr("src")
    if (found === null || src === undefined || seen.has(found.label)) return
    try {
      const url = new URL(src, base)
      if (url.protocol !== "https:" && url.protocol !== "http:") return
      seen.add(found.label)
      refs.push({ label: found.label, url: url.href })
    } catch {
      // Skip an unusable image URL.
    }
  })
  return refs
}

function inlineText($: CheerioAPI, element: AnyNode, dropNotes = false): string {
  const clone = $(element).clone()
  if (dropNotes) clone.find(".ltx_note").remove()
  clone.find("math").each((_i, math) => {
    const tex = texOf($, math)
    $(math).replaceWith(tex === "" ? "" : `$${tex}$`)
  })
  clone.find("annotation, .ltx_MathML").remove()
  return clone.text()
}

function texOf($: CheerioAPI, math: AnyNode): string {
  const $math = $(math)
  const annotation = $math.find("annotation[encoding='application/x-tex']").first().text().trim()
  const alt = $math.attr("alttext")?.trim() ?? ""
  return normalizeWhitespace(annotation || alt || $math.text()).replace(/\n/gu, " ")
}

function readMetadata($: CheerioAPI, canonicalUrl?: string): SourceDocument["metadata"] {
  const meta = (name: string): string[] =>
    $(`meta[name='${name}'], meta[property='${name}']`)
      .map((_index, element) => $(element).attr("content")?.trim() ?? "")
      .get()
      .filter(Boolean)
  const heading = cleanInline(
    $(".ltx_title_document, article h1, main h1").first().text() || $("title").first().text(),
  )
  const title = meta("citation_title")[0] ?? meta("dc.title")[0] ?? heading
  const date =
    meta("citation_publication_date")[0] ?? meta("citation_date")[0] ?? meta("dc.date")[0] ?? ""
  const yearMatch = /(?:19|20)\d{2}/u.exec(date)
  const metaAuthors = meta("citation_author")
  const personNames = $(".ltx_authors .ltx_personname")
    .map((_index, element) => cleanInline($(element).contents().first().text()))
    .get()
    .filter((name) => name !== "" && !name.includes("@") && name.length < 80)
  const arxivSource = `${meta("citation_arxiv_id")[0] ?? ""} ${canonicalUrl ?? ""}`
  const arxivId = /(\d{4}\.\d{4,5}|[a-z-]+\/\d{7})(?:v\d+)?/iu.exec(arxivSource)?.[1] ?? null
  return {
    title: title === "" ? null : title,
    authors: metaAuthors.length > 0 ? metaAuthors : personNames,
    year: yearMatch === null ? null : Number(yearMatch[0]),
    doi: meta("citation_doi")[0] ?? meta("dc.identifier")[0]?.replace(/^doi:/iu, "") ?? null,
    arxivId,
  }
}

function languageOf($: CheerioAPI, element: AnyNode): string | null {
  const className = $(element).find("code").attr("class") ?? $(element).attr("class") ?? ""
  return /language-([\w+-]+)/u.exec(className)?.[1] ?? null
}

export function doiOf(text: string): string | null {
  return /\b10\.\d{4,9}\/[^\s,;]+/iu.exec(text)?.[0]?.replace(/[.)]+$/u, "") ?? null
}

export function urlOf(text: string): string | null {
  return /https?:\/\/[^\s>]+/u.exec(text)?.[0]?.replace(/[.)]+$/u, "") ?? null
}
