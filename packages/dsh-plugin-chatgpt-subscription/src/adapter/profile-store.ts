import type { ResolvedPiAiProviderProfile } from "@deepseek-ai/dsh-llm-pi-ai"
import type { CatalogSnapshot } from "../models/schema"
import { createProfiles } from "./profile"

function signatureOf(snapshot: CatalogSnapshot | undefined): string {
  return JSON.stringify({
    models: snapshot?.models ?? [],
    hidden: snapshot?.hidden ?? [],
  })
}

export class ProfileStore {
  private current: ReadonlyMap<string, ResolvedPiAiProviderProfile>
  private signature: string

  constructor(
    snapshot: CatalogSnapshot | undefined,
    private readonly onChange: () => void,
    private readonly fastMode?: (sessionId: string) => boolean,
  ) {
    this.current = createProfiles(snapshot?.models ?? [], fastMode)
    this.signature = signatureOf(snapshot)
  }

  profiles(): ReadonlyMap<string, ResolvedPiAiProviderProfile> {
    return this.current
  }

  update(snapshot: CatalogSnapshot | undefined): void {
    const signature = signatureOf(snapshot)
    if (signature === this.signature) return
    this.signature = signature
    this.current = createProfiles(snapshot?.models ?? [], this.fastMode)
    this.onChange()
  }
}
