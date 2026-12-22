import { Config, type FreehandConfig, snapshotConfig } from "../src/config"

export function freehandConfig(input: Parameters<typeof Config>[0] = {}): FreehandConfig {
  return snapshotConfig(Config(input))
}
