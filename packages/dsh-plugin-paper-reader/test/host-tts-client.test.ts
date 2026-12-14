import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { afterEach, describe, expect, it } from "vitest"
import { HttpTtsClient, TtsUnavailableError } from "../src/host/audio/tts-client"

let server: Server | undefined
afterEach(async () => {
  await new Promise<void>((resolve) =>
    server === undefined ? resolve() : server.close(() => resolve()),
  )
  server = undefined
})

async function serve(
  handler: (path: string, body: Record<string, unknown>) => [number, unknown],
): Promise<string> {
  const created = createServer((request, response) => {
    let data = ""
    request.on("data", (chunk) => {
      data += chunk
    })
    request.on("end", () => {
      const [status, body] = handler(request.url ?? "", data === "" ? {} : JSON.parse(data))
      response.writeHead(status, { "content-type": "application/json" })
      response.end(JSON.stringify(body))
    })
  })
  server = created
  await new Promise<void>((resolve) => created.listen(0, "127.0.0.1", resolve))
  return `http://127.0.0.1:${(created.address() as AddressInfo).port}/`
}

describe("HttpTtsClient", () => {
  it("speaks the paper-tts contract", async () => {
    const seen: Record<string, unknown>[] = []
    const url = await serve((path, body) => {
      seen.push({ path, ...body })
      if (path === "/health") {
        return [
          200,
          {
            ok: true,
            engines: {
              en: { id: "drama3", voice: "en-narrator", loaded: true },
              ja: { id: "irodori-v5", voice: "ja", loaded: false },
            },
          },
        ]
      }
      if (path === "/synthesize") {
        return [
          200,
          {
            items: [
              {
                id: "a",
                ok: true,
                audio_base64: Buffer.from("OggS").toString("base64"),
                duration_ms: 1200,
                engine: "drama3",
                voice: "en-narrator",
              },
              { id: "b", ok: false, error: "too long" },
            ],
          },
        ]
      }
      return [200, { ok: true, duration_ms: 5000 }]
    })
    const client = new HttpTtsClient(
      () => url,
      () => 10_000,
    )
    const health = await client.health()
    expect(health).toMatchObject({
      ok: true,
      engines: { en: { id: "drama3", loaded: true }, ja: { id: "irodori-v5" } },
    })
    const results = await client.synthesize("en", [
      { id: "a", text: "Hello." },
      { id: "b", text: "World." },
      { id: "c", text: "Missing." },
    ])
    expect(results[0]).toMatchObject({ ok: true, durationMs: 1200, engine: "drama3" })
    expect(results[0]?.ok === true && Buffer.from(results[0].audio).toString()).toBe("OggS")
    expect(results[1]).toEqual({ id: "b", ok: false, error: "too long" })
    expect(results[2]).toMatchObject({ id: "c", ok: false })
    expect(seen[1]).toMatchObject({
      path: "/synthesize",
      format: "ogg",
      items: [{ id: "a", text: "Hello.", lang: "en" }, {}, {}],
    })
    expect(await client.concat(["/p/a.ogg"], "/p/out.mp3", 300)).toEqual({ durationMs: 5000 })
    expect(seen[2]).toMatchObject({
      path: "/concat",
      inputs: ["/p/a.ogg"],
      output: "/p/out.mp3",
      gap_ms: 300,
    })
  })

  it("reports an unreachable or unready server as unavailable", async () => {
    const down = new HttpTtsClient(
      () => "http://127.0.0.1:9",
      () => 2000,
    )
    expect((await down.health()).ok).toBe(false)
    await expect(down.synthesize("ja", [{ id: "a", text: "あ" }])).rejects.toBeInstanceOf(
      TtsUnavailableError,
    )
    const url = await serve(() => [503, { ok: false, error: "engine drama3 unavailable" }])
    const unready = new HttpTtsClient(
      () => url,
      () => 2000,
    )
    await expect(unready.synthesize("en", [{ id: "a", text: "Hi." }])).rejects.toThrow(
      "engine drama3 unavailable",
    )
  })
})
