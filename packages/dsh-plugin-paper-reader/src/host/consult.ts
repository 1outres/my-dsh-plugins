import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type { PaperId } from "../shared/model"
import { atomicWrite } from "./paths"

/**
 * Remembers, per paper, the Session to consult about it: the Session whose
 * `paper_reader` call opened or used the paper, or the Session the panel
 * created for consultation. Stored in `.paper-reader/consult.json`.
 */
export class ConsultStore {
  readonly #path: string
  #map: Record<string, string> | undefined
  #tail: Promise<void> = Promise.resolve()

  constructor(root: string) {
    this.#path = join(root, ".paper-reader", "consult.json")
  }

  async #load(): Promise<Record<string, string>> {
    if (this.#map !== undefined) return this.#map
    try {
      const parsed: unknown = JSON.parse(await readFile(this.#path, "utf8"))
      this.#map =
        typeof parsed === "object" && parsed !== null
          ? Object.fromEntries(
              Object.entries(parsed as Record<string, unknown>).filter(
                (entry): entry is [string, string] => typeof entry[1] === "string",
              ),
            )
          : {}
    } catch {
      this.#map = {}
    }
    return this.#map
  }

  async get(paperId: PaperId): Promise<string | null> {
    return (await this.#load())[paperId] ?? null
  }

  /** Record a Session; without `replace`, only when the paper has none yet. */
  set(paperId: PaperId, sessionId: string, replace = true): Promise<void> {
    const run = this.#tail.then(async () => {
      const map = await this.#load()
      if (map[paperId] === sessionId || (!replace && map[paperId] !== undefined)) return
      map[paperId] = sessionId
      await atomicWrite(this.#path, `${JSON.stringify(map, null, 2)}\n`)
    })
    this.#tail = run.catch(() => undefined)
    return run
  }
}
