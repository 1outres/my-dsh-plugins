import { describe, expect, it } from "vitest"
import { extractHtml } from "../src/host/extract/html"
import { parseDocument } from "../src/host/parse/document"

const prose = "This sentence is part of the full text and keeps the article long enough. ".repeat(
  30,
)

const ARXIV_LIKE = `<!doctype html><html><head><title>Sentence Aligned Reading</title>
<meta name="citation_title" content="Sentence Aligned Reading">
<meta name="citation_author" content="Ochiai, Yoichi"><meta name="citation_author" content="Smith, Jane">
<meta name="citation_publication_date" content="2024/05/01"></head><body>
<nav>Skip navigation</nav>
<article class="ltx_document">
<h1 class="ltx_title ltx_title_document">Sentence Aligned Reading</h1>
<div class="ltx_authors"><span class="ltx_personname">Yoichi Ochiai</span></div>
<div class="ltx_abstract"><h6>Abstract</h6><p>We align sentences. ${prose}</p></div>
<section><h2>1 Introduction</h2>
<p>The window size <math alttext="W" display="inline"><semantics><mi>W</mi><annotation encoding="application/x-tex">W</annotation></semantics></math> is fixed. It matters.<span class="ltx_note ltx_role_footnote"><sup class="ltx_note_mark">1</sup><span class="ltx_note_outer"><span class="ltx_note_content"><sup class="ltx_note_mark">1</sup>See the appendix for details.</span></span></span></p>
<table class="ltx_equation"><tr><td><math alttext="E=mc^{2}" display="block"><semantics><mi>E</mi><annotation encoding="application/x-tex">E=mc^{2}</annotation></semantics></math></td><td>(1)</td></tr></table>
<pre><code class="language-python">def f(x):
    return x</code></pre>
<figure><figcaption>Figure 1: The reader. Colors mark translations.</figcaption></figure>
<table class="ltx_tabular"><tr><td><p>4096</p></td></tr></table>
</section>
<section><h2>5 User Study</h2><p>${prose}</p></section>
<section class="ltx_bibliography"><h2>References</h2><ul>
<li class="ltx_bibitem"><span class="ltx_tag ltx_tag_bibitem">[1]</span><span class="ltx_bibblock">A. Author. A paper. doi:10.1000/xyz123.</span><a href="https://example.org/a">link</a></li>
</ul></section>
</article><footer>Footer</footer></body></html>`

describe("extractHtml", () => {
  it("extracts arXiv-like semantic content with metadata, inline/display math, code, captions, and bibliography", async () => {
    const document = extractHtml(ARXIV_LIKE, "https://arxiv.org/abs/2401.01234")
    expect(document.metadata).toMatchObject({
      title: "Sentence Aligned Reading",
      authors: ["Ochiai, Yoichi", "Smith, Jane"],
      year: 2024,
      arxivId: "2401.01234",
    })
    const json = JSON.stringify(document.blocks)
    expect(json).not.toContain("Skip navigation")
    expect(json).not.toContain("4096")
    expect(document.blocks).toContainEqual({
      kind: "paragraph",
      text: "The window size $W$ is fixed. It matters.",
      role: "body",
    })
    expect(document.blocks).toContainEqual({
      kind: "paragraph",
      text: "See the appendix for details.",
      role: "body",
    })
    expect(document.blocks).toContainEqual({ kind: "equation", text: "E=mc^{2}", format: "latex" })
    expect(document.blocks).toContainEqual({
      kind: "code",
      text: "def f(x):\n    return x",
      language: "python",
    })
    expect(document.blocks).toContainEqual({
      kind: "paragraph",
      text: "Figure 1: The reader. Colors mark translations.",
      role: "caption",
    })
    expect(document.blocks).toContainEqual({
      kind: "reference",
      text: "A. Author. A paper. doi:10.1000/xyz123.",
      label: "[1]",
      doi: "10.1000/xyz123",
      url: "https://example.org/a",
    })

    const parsed = await parseDocument(document)
    expect(parsed.sections.map((section) => section.bucket)).toEqual([
      "abstract",
      "results",
      "introduction",
      "references",
    ])
    const intro = parsed.sections.find((section) => section.bucket === "introduction")
    expect(
      intro?.blocks
        .filter((block) => block.kind === "sentence")
        .map((block) => block.kind === "sentence" && block.en),
    ).toContain("The window size $W$ is fixed.")
    const caption = intro?.blocks.find(
      (block) => block.kind === "sentence" && block.role === "caption",
    )
    expect(caption).toBeDefined()
  })

  it("treats login and abstract-only pages as paywalled", () => {
    const abstractOnly = `<html><head><title>Paper</title></head><body><main><h1>Paper</h1><h2>Abstract</h2><p>Only the abstract is public.</p></main></body></html>`
    expect(() => extractHtml(abstractOnly)).toThrowError(
      expect.objectContaining({ code: "paywalled" }),
    )
    const login = `<html><head><title>Sign in to continue</title></head><body><main><p>${prose}</p></main></body></html>`
    expect(() => extractHtml(login)).toThrowError(
      expect.objectContaining({
        message: expect.stringContaining("Ask the user to provide a local PDF"),
      }),
    )
  })
})
