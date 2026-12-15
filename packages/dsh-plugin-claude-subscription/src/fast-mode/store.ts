export interface FastModeRecord {
  enabled: boolean
}

export interface FastModeTable {
  get(key: string): FastModeRecord | undefined
  put(key: string, value: FastModeRecord): Promise<void>
  delete(key: string): Promise<void>
}

export interface FastModeStore {
  enabled(sessionId: string): boolean
  setEnabled(sessionId: string, enabled: boolean): Promise<void>
}

export function createFastModeStore(table: FastModeTable): FastModeStore {
  return {
    enabled: (sessionId) => table.get(sessionId)?.enabled === true,
    setEnabled: async (sessionId, enabled) => {
      const current = table.get(sessionId)
      if (enabled) {
        if (current?.enabled === true) return
        await table.put(sessionId, { enabled: true })
        return
      }
      if (current === undefined) return
      await table.delete(sessionId)
    },
  }
}
