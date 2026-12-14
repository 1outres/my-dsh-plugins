import { load } from "cheerio"
import type { PaperCandidate } from "../shared/model"
import type { FetchPort, SearchPort } from "./contract"
import { fail, PaperReaderOperationError } from "./errors"
import { extractHtml, PAYWALL_MESSAGE } from "./extract/html"
import { extractPdf } from "./extract/pdf"
import type { DocumentMetadata, SourceDocument } from "./parse/document"

export const USER_AGENT =
  "DeepSeek-Harness-Paper-Reader/0.15 (+https://github.com/1outres/my-dsh-plugins)"
export const HTML_LIMIT = 10 * 1024 * 1024
export const PDF_LIMIT = 25 * 1024 * 1024
const TIMEOUT_MS = 30_000
const MAX_REDIRECTS = 5

/** The global fetch as a FetchPort. */
export const globalFetchPort: FetchPort = { fetch: (url, init) => fetch(url, init) }

export interface FetchedSource {
  readonly document: SourceDocument
  readonly bytes: Uint8Array
  readonly extension: "pdf" | "html"
  readonly resolvedUrl: string
}

export type PdfExtractor = (bytes: Uint8Array) => Promise<SourceDocument>

/**
 * Resolve an arXiv, DOI, publisher, or direct PDF URL to extracted full text.
 * Abstract-only, login, and challenge pages become `paywalled`; nothing is inferred.
 */
export async function fetchPaper(
  url: string,
  port: FetchPort = globalFetchPort,
  pdf: PdfExtractor = extractPdf,
  depth = 0,
): Promise<FetchedSource> {
  const initial = httpUrl(url)
  const arxivId = arxivIdOf(initial)
  if (arxivId !== null) return await fetchArxiv(arxivId, port, pdf)
  const response = await fetchLimited(initial, port, PDF_LIMIT)
  if (isPdf(response.bytes, response.contentType)) {
    const document = await pdf(response.bytes)
    return { document, bytes: response.bytes, extension: "pdf", resolvedUrl: response.url }
  }
  if (response.bytes.byteLength > HTML_LIMIT) {
    fail("fetch_failed", "The HTML response exceeds the 10 MiB limit.")
  }
  const html = response.text
  const citation = readCitationMetadata(html)
  const redirectedArxiv = arxivIdOf(response.url)
  const arxivHint = citation.arxivId ?? redirectedArxiv
  if (arxivHint !== null && depth === 0) {
    try {
      const viaArxiv = await fetchArxiv(arxivHint, port, pdf)
      return { ...viaArxiv, document: withMetadata(viaArxiv.document, citation) }
    } catch {
      // The publisher page itself may still provide full text below.
    }
  }
  try {
    const document = await withFigureImages(extractHtml(html, response.url, response.url), port)
    return {
      document: withMetadata(document, citation),
      bytes: response.bytes,
      extension: "html",
      resolvedUrl: response.url,
    }
  } catch (error) {
    if (!(error instanceof PaperReaderOperationError) || error.code !== "paywalled") throw error
  }
  const pdfUrl = citationPdfUrl(html, response.url)
  if (pdfUrl !== null) {
    try {
      const file = await fetchLimited(pdfUrl, port, PDF_LIMIT)
      if (isPdf(file.bytes, file.contentType)) {
        const document = await pdf(file.bytes)
        return {
          document: withMetadata(document, citation),
          bytes: file.bytes,
          extension: "pdf",
          resolvedUrl: response.url,
        }
      }
    } catch (error) {
      if (error instanceof PaperReaderOperationError && error.code === "extraction_failed") {
        throw error
      }
    }
  }
  fail("paywalled", PAYWALL_MESSAGE)
}

async function fetchArxiv(
  arxivId: string,
  port: FetchPort,
  pdf: PdfExtractor,
): Promise<FetchedSource> {
  const resolvedUrl = `https://arxiv.org/abs/${arxivId}`
  const metadata = await arxivMetadata(arxivId, port).catch(() => null)
  try {
    const html = await fetchLimited(`https://arxiv.org/html/${arxivId}`, port, HTML_LIMIT)
    if (!isPdf(html.bytes, html.contentType)) {
      const document = await withFigureImages(extractHtml(html.text, resolvedUrl, html.url), port)
      return {
        document: metadata === null ? document : withMetadata(document, metadata),
        bytes: html.bytes,
        extension: "html",
        resolvedUrl,
      }
    }
  } catch {
    // Papers without arXiv HTML fall back to the public PDF.
  }
  const file = await fetchLimited(`https://arxiv.org/pdf/${arxivId}`, port, PDF_LIMIT)
  if (!isPdf(file.bytes, file.contentType)) {
    fail("fetch_failed", "The arXiv PDF URL did not return a PDF.")
  }
  const document = await pdf(file.bytes)
  const merged = withMetadata(document, metadata ?? emptyMetadata(arxivId))
  return { document: merged, bytes: file.bytes, extension: "pdf", resolvedUrl }
}

function emptyMetadata(arxivId: string | null): DocumentMetadata {
  return { title: null, authors: [], year: null, doi: null, arxivId }
}

/** Prefer authoritative publisher/arXiv metadata over PDF heuristics, field by field. */
export function withMetadata(
  document: SourceDocument,
  preferred: DocumentMetadata,
): SourceDocument {
  const base = document.metadata
  return {
    ...document,
    blocks: document.blocks,
    metadata: {
      title: preferred.title ?? base.title,
      authors: preferred.authors.length > 0 ? preferred.authors : base.authors,
      year: preferred.year ?? base.year,
      doi: preferred.doi ?? base.doi,
      arxivId: preferred.arxivId ?? base.arxivId,
    },
  }
}

/**
 * Complete a PDF's missing title/authors/year from the arXiv record when the PDF names its
 * arXiv id. Returns the document unchanged when nothing is missing or arXiv cannot answer.
 */
export async function enrichFromArxiv(
  document: SourceDocument,
  port: FetchPort,
): Promise<SourceDocument> {
  const { arxivId, authors, title, year } = document.metadata
  if (arxivId === null || (authors.length > 0 && title !== null && year !== null)) return document
  try {
    const preferred = await arxivMetadata(arxivId, port)
    const base = document.metadata
    return {
      ...document,
      blocks: document.blocks,
      metadata: {
        title: base.title ?? preferred.title,
        authors: base.authors.length > 0 ? base.authors : preferred.authors,
        year: base.year ?? preferred.year,
        doi: base.doi ?? preferred.doi,
        arxivId: base.arxivId,
      },
    }
  } catch {
    return document
  }
}

async function arxivMetadata(arxivId: string, port: FetchPort): Promise<DocumentMetadata> {
  const response = await fetchLimited(
    `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(arxivId)}`,
    port,
    HTML_LIMIT,
  )
  const $ = load(response.text, { xml: true })
  const entry = $("entry").first()
  const title = entry.children("title").text().replace(/\s+/gu, " ").trim()
  if (title === "" || /^error$/iu.test(title)) throw new Error("No arXiv metadata.")
  const published = entry.children("published").text()
  const year = /(?:19|20)\d{2}/u.exec(published)?.[0]
  const doi = entry.find("arxiv\\:doi").first().text().trim()
  return {
    title,
    authors: entry
      .children("author")
      .map((_index, author) => $(author).children("name").text().trim())
      .get()
      .filter(Boolean),
    year: year === undefined ? null : Number(year),
    doi: doi === "" ? null : doi,
    arxivId: arxivId.replace(/v\d+$/u, ""),
  }
}

const FIGURE_LIMIT = 8 * 1024 * 1024
const MAX_FIGURES = 40
const FIGURE_MIMES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/svg+xml",
  "image/webp",
] as const

/** Download the figure images an HTML source names; a missing image only drops that figure. */
export async function withFigureImages(
  document: SourceDocument,
  port: FetchPort,
): Promise<SourceDocument> {
  const refs = (document.figureRefs ?? []).slice(0, MAX_FIGURES)
  if (refs.length === 0) return document
  const figures = await Promise.all(
    refs.map(async (ref) => {
      try {
        const file = await fetchLimited(ref.url, port, FIGURE_LIMIT)
        const mime = FIGURE_MIMES.find((candidate) =>
          file.contentType.toLowerCase().startsWith(candidate),
        )
        if (mime === undefined) return null
        const kind: "figure" | "table" = ref.label.startsWith("Table") ? "table" : "figure"
        return { label: ref.label, kind, data: file.bytes, mime, width: null, height: null }
      } catch {
        return null
      }
    }),
  )
  return {
    ...document,
    figures: [
      ...(document.figures ?? []),
      ...figures.filter((figure): figure is NonNullable<typeof figure> => figure !== null),
    ],
  }
}

interface LimitedResponse {
  readonly bytes: Uint8Array
  readonly text: string
  readonly contentType: string
  readonly url: string
}

/** Fetch with manual redirects (max 5), a 30 s timeout, a size limit, and no credentials. */
export async function fetchLimited(
  url: string,
  port: FetchPort,
  maximum: number,
): Promise<LimitedResponse> {
  let current = httpUrl(url)
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect++) {
    let response: Response
    try {
      response = await port.fetch(current, {
        redirect: "manual",
        credentials: "omit",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          "user-agent": USER_AGENT,
          accept: "text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.1",
        },
      })
    } catch (error) {
      fail(
        "fetch_failed",
        `Could not fetch ${new URL(current).host}: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location")
      if (location === null) fail("fetch_failed", "The paper URL returned an invalid redirect.")
      if (redirect === MAX_REDIRECTS) fail("fetch_failed", "The paper URL exceeded five redirects.")
      current = httpUrl(new URL(location, current).href)
      continue
    }
    if (response.status === 401 || response.status === 402 || response.status === 403) {
      fail("paywalled", PAYWALL_MESSAGE)
    }
    if (!response.ok) {
      fail("fetch_failed", `${new URL(current).host} returned HTTP ${response.status}.`)
    }
    const limitText = `${Math.floor(maximum / 1024 / 1024)} MiB`
    const declared = Number(response.headers.get("content-length") ?? 0)
    if (declared > maximum) fail("fetch_failed", `The response exceeds the ${limitText} limit.`)
    const bytes = await readLimited(response, maximum, limitText)
    const contentType = response.headers.get("content-type")?.toLowerCase() ?? ""
    return {
      bytes,
      text: new TextDecoder().decode(bytes),
      contentType,
      url: current,
    }
  }
  fail("fetch_failed", "The paper URL exceeded five redirects.")
}

async function readLimited(
  response: Response,
  maximum: number,
  limitText: string,
): Promise<Uint8Array> {
  if (response.body === null) return new Uint8Array(await response.arrayBuffer())
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maximum) {
      await reader.cancel().catch(() => {})
      fail("fetch_failed", `The response exceeds the ${limitText} limit.`)
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

/** Validate and normalize an HTTP(S) URL; other schemes (file:, data:) are rejected. */
export function httpUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    fail("invalid_input", "Provide a valid HTTP(S) paper URL.")
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    fail("invalid_input", "Only HTTP(S) paper URLs are supported.")
  }
  if (url.username !== "" || url.password !== "") {
    fail("invalid_input", "Paper URLs must not contain credentials.")
  }
  url.hash = ""
  return url.href
}

/** arXiv id from an arxiv.org abs/pdf/html URL, keeping an explicit version. */
export function arxivIdOf(value: string): string | null {
  try {
    const url = new URL(value)
    if (!/(^|\.)arxiv\.org$/iu.test(url.hostname)) return null
    const match = /^\/(?:abs|pdf|html)\/(.+?)(?:\.pdf)?\/?$/u.exec(url.pathname)
    const id = match?.[1] ?? null
    return id !== null && /^(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?$/u.test(id)
      ? id
      : null
  } catch {
    return null
  }
}

export function isPdf(bytes: Uint8Array, contentType: string): boolean {
  return (
    new TextDecoder().decode(bytes.slice(0, 5)) === "%PDF-" ||
    (contentType.includes("application/pdf") && bytes.byteLength > 0)
  )
}

function citationPdfUrl(html: string, base: string): string | null {
  const $ = load(html)
  const value = $("meta[name='citation_pdf_url']").attr("content")
  if (value === undefined || value.trim() === "") return null
  try {
    return httpUrl(new URL(value, base).href)
  } catch {
    return null
  }
}

function readCitationMetadata(html: string): DocumentMetadata {
  const $ = load(html)
  const values = (name: string): string[] =>
    $(`meta[name='${name}']`)
      .map((_index, element) => $(element).attr("content")?.trim() ?? "")
      .get()
      .filter(Boolean)
  const date = values("citation_publication_date")[0] ?? values("citation_date")[0] ?? ""
  const year = /(?:19|20)\d{2}/u.exec(date)?.[0]
  const arxiv = values("citation_arxiv_id")[0] ?? null
  return {
    title: values("citation_title")[0] ?? null,
    authors: values("citation_author"),
    year: year === undefined ? null : Number(year),
    doi: values("citation_doi")[0] ?? null,
    arxivId: arxiv === null ? null : (/(\d{4}\.\d{4,5}(?:v\d+)?)/u.exec(arxiv)?.[1] ?? null),
  }
}

/** OpenAlex search with arXiv Atom fallback; exact metadata only, no ranking or synopsis. */
export class PaperSearch implements SearchPort {
  readonly #port: FetchPort
  constructor(port: FetchPort = globalFetchPort) {
    this.#port = port
  }

  async search(query: string, limit: number): Promise<readonly PaperCandidate[]> {
    let openAlexFailed = false
    try {
      const response = await fetchLimited(
        `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=${limit}`,
        this.#port,
        HTML_LIMIT,
      )
      const data = JSON.parse(response.text) as { results?: unknown[] }
      const candidates = (data.results ?? []).flatMap(openAlexCandidate).slice(0, limit)
      if (candidates.length > 0) return candidates
    } catch {
      openAlexFailed = true
    }
    try {
      const response = await fetchLimited(
        `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&start=0&max_results=${limit}`,
        this.#port,
        HTML_LIMIT,
      )
      return arxivCandidates(response.text).slice(0, limit)
    } catch (error) {
      if (openAlexFailed) {
        fail(
          "fetch_failed",
          `Paper search is unavailable: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
      return []
    }
  }
}

export function arxivCandidates(xml: string): PaperCandidate[] {
  const $ = load(xml, { xml: true })
  return $("entry")
    .map((_index, entry): PaperCandidate => {
      const id = $(entry).children("id").text().trim()
      const published = $(entry).children("published").text()
      const year = /(?:19|20)\d{2}/u.exec(published)?.[0]
      const doi = $(entry).find("arxiv\\:doi").first().text().trim()
      return {
        title: $(entry).children("title").text().replace(/\s+/gu, " ").trim(),
        authors: $(entry)
          .children("author")
          .map((_i, author) => $(author).children("name").text().trim())
          .get(),
        year: year === undefined ? null : Number(year),
        doi: doi === "" ? null : doi,
        arxivId: arxivIdOf(id),
        url: id.replace(/^http:/u, "https:"),
        venue: "arXiv",
      }
    })
    .get()
    .filter((candidate) => candidate.title !== "" && /^https?:\/\//u.test(candidate.url))
}

export function openAlexCandidate(value: unknown): PaperCandidate[] {
  if (typeof value !== "object" || value === null) return []
  const work = value as {
    title?: unknown
    display_name?: unknown
    publication_year?: unknown
    doi?: unknown
    authorships?: { author?: { display_name?: unknown } }[]
    primary_location?: { landing_page_url?: unknown; source?: { display_name?: unknown } | null }
    best_oa_location?: { landing_page_url?: unknown } | null
    ids?: { arxiv?: unknown }
    id?: unknown
  }
  const title = typeof work.title === "string" ? work.title : work.display_name
  if (typeof title !== "string" || title.trim() === "") return []
  const doi =
    typeof work.doi === "string" ? work.doi.replace(/^https?:\/\/(?:dx\.)?doi\.org\//iu, "") : null
  const landing =
    typeof work.primary_location?.landing_page_url === "string"
      ? work.primary_location.landing_page_url
      : null
  const arxivLanding = [landing, work.best_oa_location?.landing_page_url].find(
    (candidate): candidate is string =>
      typeof candidate === "string" && arxivIdOf(candidate) !== null,
  )
  const url =
    arxivLanding ??
    (doi !== null
      ? `https://doi.org/${doi}`
      : (landing ?? (typeof work.id === "string" ? work.id : null)))
  if (url === null || !/^https?:\/\//u.test(url)) return []
  return [
    {
      title: title.replace(/\s+/gu, " ").trim(),
      authors: (work.authorships ?? []).flatMap((entry) =>
        typeof entry.author?.display_name === "string" ? [entry.author.display_name] : [],
      ),
      year: typeof work.publication_year === "number" ? work.publication_year : null,
      doi,
      arxivId: arxivLanding === undefined ? null : arxivIdOf(arxivLanding),
      url,
      venue:
        typeof work.primary_location?.source?.display_name === "string"
          ? work.primary_location.source.display_name
          : null,
    },
  ]
}
