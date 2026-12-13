import { describe, expect, it } from "vitest"
import type { FetchPort } from "../src/host/contract"
import { arxivIdOf, enrichFromArxiv, fetchPaper, httpUrl, PaperSearch } from "../src/host/fetch"
import type { SourceDocument } from "../src/host/parse/document"

const prose = "Full text sentence with enough content for the reader to accept it. ".repeat(50)
const article = `<html><head><title>T</title><meta name="citation_title" content="Publisher Title"></head><body><article><h2>1 Introduction</h2><p>${prose}</p></article></body></html>`

type Route = (url: string) => Response

function port(routes: Record<string, Route | Response>): FetchPort & { calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    async fetch(url, init) {
      calls.push(url)
      expect(init?.redirect).toBe("manual")
      expect(new Headers(init?.headers).get("user-agent")).toContain("Paper-Reader")
      const route = routes[url]
      if (route === undefined) return new Response("missing", { status: 404 })
      return typeof route === "function" ? route(url) : route.clone()
    },
  }
}

const html = (body: string) => new Response(body, { headers: { "content-type": "text/html" } })
const fakePdf: (bytes: Uint8Array) => Promise<SourceDocument> = async () => ({
  metadata: { title: "From PDF", authors: [], year: null, doi: null, arxivId: null },
  blocks: [{ kind: "paragraph", text: "PDF body." }],
})

describe("URL handling", () => {
  it("normalizes arXiv abs/pdf/html URLs and rejects non-HTTP schemes", () => {
    expect(arxivIdOf("https://arxiv.org/abs/1706.03762v7")).toBe("1706.03762v7")
    expect(arxivIdOf("https://arxiv.org/pdf/1706.03762.pdf")).toBe("1706.03762")
    expect(arxivIdOf("https://arxiv.org/html/2310.06825v1")).toBe("2310.06825v1")
    expect(arxivIdOf("https://example.org/abs/1706.03762")).toBeNull()
    expect(() => httpUrl("file:///etc/passwd")).toThrowError(
      expect.objectContaining({ code: "invalid_input" }),
    )
    expect(() => httpUrl("https://user:pw@example.org/")).toThrow()
  })
})

describe("fetchPaper", () => {
  it("prefers arXiv HTML and falls back to the arXiv PDF", async () => {
    const network = port({
      "https://arxiv.org/html/2401.00001": html(article),
      "https://arxiv.org/pdf/2401.00002": new Response("%PDF-1.4 x", {
        headers: { "content-type": "application/pdf" },
      }),
    })
    const viaHtml = await fetchPaper("https://arxiv.org/pdf/2401.00001", network, fakePdf)
    expect(viaHtml).toMatchObject({
      extension: "html",
      resolvedUrl: "https://arxiv.org/abs/2401.00001",
    })
    const viaPdf = await fetchPaper("https://arxiv.org/abs/2401.00002", network, fakePdf)
    expect(viaPdf).toMatchObject({
      extension: "pdf",
      resolvedUrl: "https://arxiv.org/abs/2401.00002",
    })
    expect(viaPdf.document.metadata.arxivId).toBe("2401.00002")
  })

  it("follows DOI redirects to publisher full text", async () => {
    const network = port({
      "https://doi.org/10.1000/abc": new Response(null, {
        status: 302,
        headers: { location: "https://publisher.example/article/1" },
      }),
      "https://publisher.example/article/1": html(article),
    })
    const result = await fetchPaper("https://doi.org/10.1000/abc", network, fakePdf)
    expect(result).toMatchObject({
      extension: "html",
      resolvedUrl: "https://publisher.example/article/1",
    })
    expect(result.document.metadata.title).toBe("Publisher Title")
  })

  it("uses a public citation PDF for abstract-only pages and otherwise reports paywalled", async () => {
    const landing = `<html><head><title>Paper</title><meta name="citation_pdf_url" content="/paper.pdf"></head><body><main><h2>Abstract</h2><p>Short.</p></main></body></html>`
    const withPdf = port({
      "https://pub.example/a": html(landing),
      "https://pub.example/paper.pdf": new Response("%PDF-1.4", {
        headers: { "content-type": "application/pdf" },
      }),
    })
    expect(await fetchPaper("https://pub.example/a", withPdf, fakePdf)).toMatchObject({
      extension: "pdf",
    })
    const locked = port({
      "https://pub.example/a": html(landing),
      "https://pub.example/paper.pdf": new Response("login", { status: 403 }),
    })
    await expect(fetchPaper("https://pub.example/a", locked, fakePdf)).rejects.toMatchObject({
      code: "paywalled",
    })
    await expect(
      fetchPaper(
        "https://pub.example/b",
        port({ "https://pub.example/b": new Response("no", { status: 401 }) }),
        fakePdf,
      ),
    ).rejects.toMatchObject({ code: "paywalled" })
  })

  it("bounds redirects", async () => {
    const loop = port({
      "https://loop.example/": new Response(null, {
        status: 302,
        headers: { location: "https://loop.example/" },
      }),
    })
    await expect(fetchPaper("https://loop.example/", loop, fakePdf)).rejects.toMatchObject({
      code: "fetch_failed",
    })
    expect(loop.calls.length).toBe(6)
  })
})

describe("PaperSearch", () => {
  it("maps exact OpenAlex metadata, preferring arXiv landing pages", async () => {
    const network = port({
      "https://api.openalex.org/works?search=attention&per-page=2": new Response(
        JSON.stringify({
          results: [
            {
              title: "Attention Is All You Need",
              publication_year: 2017,
              doi: "https://doi.org/10.48550/arxiv.1706.03762",
              authorships: [{ author: { display_name: "Ashish Vaswani" } }],
              primary_location: {
                landing_page_url: "https://arxiv.org/abs/1706.03762",
                source: { display_name: "arXiv" },
              },
            },
            { title: "No URL" },
          ],
        }),
      ),
    })
    const candidates = await new PaperSearch(network).search("attention", 2)
    expect(candidates).toEqual([
      {
        title: "Attention Is All You Need",
        authors: ["Ashish Vaswani"],
        year: 2017,
        doi: "10.48550/arxiv.1706.03762",
        arxivId: "1706.03762",
        url: "https://arxiv.org/abs/1706.03762",
        venue: "arXiv",
      },
    ])
  })

  it("falls back to arXiv Atom search", async () => {
    const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><id>http://arxiv.org/abs/2401.00001v1</id><title>A  Title</title><published>2024-01-01T00:00:00Z</published><author><name>A B</name></author></entry></feed>`
    const network = port({
      "https://api.openalex.org/works?search=x&per-page=3": new Response("down", { status: 500 }),
      "https://export.arxiv.org/api/query?search_query=all:x&start=0&max_results=3": new Response(
        atom,
      ),
    })
    expect(await new PaperSearch(network).search("x", 3)).toEqual([
      {
        title: "A Title",
        authors: ["A B"],
        year: 2024,
        doi: null,
        arxivId: "2401.00001v1",
        url: "https://arxiv.org/abs/2401.00001v1",
        venue: "arXiv",
      },
    ])
  })
})

describe("enrichFromArxiv", () => {
  const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Attention Is All You Need</title><published>2017-06-12T17:57:34Z</published><author><name>Ashish Vaswani</name></author><author><name>Noam Shazeer</name></author></entry></feed>`
  const local: SourceDocument = {
    metadata: {
      title: "Attention Is All You Need",
      authors: [],
      year: 2017,
      doi: null,
      arxivId: "1706.03762",
    },
    blocks: [{ kind: "paragraph", text: "Body." }],
  }

  it("fills missing PDF authors from the arXiv record and keeps PDF values", async () => {
    const enriched = await enrichFromArxiv(
      local,
      port({ "https://export.arxiv.org/api/query?id_list=1706.03762": html(atom) }),
    )
    expect(enriched.metadata).toEqual({
      ...local.metadata,
      authors: ["Ashish Vaswani", "Noam Shazeer"],
    })
    expect(enriched.blocks).toBe(local.blocks)
  })

  it("keeps the PDF metadata when arXiv fails or no arXiv id is known", async () => {
    const failing = port({})
    expect(await enrichFromArxiv(local, failing)).toBe(local)
    const noId = { ...local, metadata: { ...local.metadata, arxivId: null } }
    const unused = port({})
    expect(await enrichFromArxiv(noId, unused)).toBe(noId)
    expect(unused.calls).toEqual([])
  })
})
