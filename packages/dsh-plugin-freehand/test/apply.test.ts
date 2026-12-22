import type { PresetDefinition } from "@deepseek-ai/dsh-agent-preset-registry"
import { describe, expect, it, vi } from "vitest"
import { Config, snapshotConfig } from "../src/config"
import { apply, inject, name } from "../src/index"
import {
  AGENT_ENTRY,
  CREATOR_PRESET_ID,
  creatorPresetDefinition,
  PRESET_ID,
  presetDefinition,
} from "../src/preset"
import { freehandConfig } from "./config-fixture"

vi.mock("../src/host/context-remote", () => ({ FreehandContextRemote: class {} }))

const served = vi.hoisted(() => [] as unknown[][])

vi.mock("../src/host/model-policy-remote", () => ({
  FreehandModelPolicyRemote: class {
    constructor(...args: unknown[]) {
      served.push(args)
    }
  },
}))

function contextOf() {
  const registered: PresetDefinition[] = []
  const cleanups: (() => Promise<void>)[] = []
  const injected: string[][] = []
  let unregistered = 0
  const listeners = new Map<string, () => void>()
  const settingsPolicies: unknown[][] = []
  const fibers: { config: unknown; disposed: boolean }[] = []
  const pendingDisposals: (() => void)[] = []
  const ctx = {
    fiber: { id: 7 },
    on: (event: string, listener: () => void) => {
      listeners.set(event, listener)
      return () => {}
    },
    plugin(plugin: { apply: (scope: unknown, config: unknown) => void }, config: unknown) {
      const fiber = { config, disposed: false }
      fibers.push(fiber)
      plugin.apply(ctx, config)
      return {
        dispose: () =>
          new Promise<void>((resolve) => {
            pendingDisposals.push(() => {
              fiber.disposed = true
              resolve()
            })
          }),
      }
    },
    agentPresets: {
      register: async (definition: PresetDefinition) => {
        registered.push(definition)
        return async () => {
          unregistered += 1
        }
      },
    },
    effect: (execute: () => Promise<() => Promise<void>>) => {
      const disposer = execute()
      cleanups.push(async () => (await disposer)())
      return async () => {}
    },
    get: () => undefined,
    inject: (deps: string[], callback: (scoped: object) => void) => {
      injected.push(deps)
      if (deps[0] === "settings") {
        callback({
          settings: { configure: (...args: unknown[]) => settingsPolicies.push(args) },
          effect: (execute: () => unknown) => execute(),
        })
        return
      }
      callback({
        sessionPersistence: { list: async () => [] },
        sessions: { list: () => [] },
        logger: { info: () => {}, error: () => {} },
        effect: (execute: () => () => void) => {
          execute()
          return () => {}
        },
        sessionProjections: { register: async () => ({}) },
        sessionQuery: { inspectSession: async () => undefined },
        tokenMeter: {
          measure: () => ({ nodes: [] }),
          contextPressure: () => ({}),
        },
      })
    },
  }
  return {
    ctx,
    registered,
    cleanups,
    injected,
    listeners,
    settingsPolicies,
    fibers,
    finishDisposals: async () => {
      for (const finish of pendingDisposals.splice(0)) finish()
      for (let index = 0; index < 5; index += 1) await Promise.resolve()
    },
    unregistered: () => unregistered,
  }
}

describe("freehand plugin entry", () => {
  it("declares its name and the registry it needs", () => {
    expect(name).toBe("freehand")
    expect(inject).toEqual(["agentPresets"])
  })

  it("registers the freehand and creator presets for as long as the plugin runs", async () => {
    const { ctx, registered, cleanups, injected, unregistered } = contextOf()
    const config = Config({ bashTimeoutSeconds: 30 })
    apply(ctx as never, config)
    await Promise.resolve()

    const snapshot = snapshotConfig(config)
    expect(registered).toEqual([presetDefinition(snapshot), creatorPresetDefinition(snapshot)])
    expect(registered.map((definition) => definition.id)).toEqual([PRESET_ID, CREATOR_PRESET_ID])
    expect(injected).toEqual([
      ["settings"],
      ["sessions", "sessionPersistence"],
      ["sessionProjections", "sessionQuery", "tokenMeter"],
    ])
    for (const cleanup of cleanups) await cleanup()
    expect(unregistered()).toBe(2)
  })

  it("serves the model policy to the Web client", () => {
    const { ctx } = contextOf()
    served.length = 0
    const config = Config({ presetForOtherModels: "chat" })
    apply(ctx as never, config)
    expect(served).toEqual([
      [ctx, { models: snapshotConfig(config).models, presetForOtherModels: "chat" }],
    ])
  })

  it("serves the model's context view only where the session services exist", () => {
    const { ctx, injected } = contextOf()
    apply(ctx as never, Config({}))
    expect(injected).toContainEqual(["sessionProjections", "sessionQuery", "tokenMeter"])
  })

  it("tells the settings service that it draws its own page", () => {
    const { ctx, settingsPolicies } = contextOf()
    apply(ctx as never, Config({}))
    expect(settingsPolicies).toEqual([[{ auto: false }, ctx.fiber]])
  })

  it("starts again with the new values only after the old runtime has stopped", async () => {
    const { ctx, listeners, fibers, finishDisposals } = contextOf()
    served.length = 0
    const config = Config({})
    apply(ctx as never, config)
    expect(fibers).toHaveLength(1)
    const write = Symbol.for("cosmokit.volatile.write")
    const ref = config.presetForOtherModels as unknown as Record<symbol, (value: unknown) => void>
    ref[write]?.("chat")
    listeners.get("loader/volatile-update")?.()
    await Promise.resolve()
    expect(fibers).toHaveLength(1)
    await finishDisposals()
    expect(fibers.map((fiber) => fiber.disposed)).toEqual([true, false])
    expect(fibers[1]?.config).toEqual(snapshotConfig(config))
    expect(served.at(-1)?.[1]).toMatchObject({ presetForOtherModels: "chat" })
  })

  it("keeps running when an update leaves the values the same", () => {
    const { ctx, listeners, fibers } = contextOf()
    apply(ctx as never, Config({}))
    listeners.get("loader/volatile-update")?.()
    expect(fibers.map((fiber) => fiber.disposed)).toEqual([false])
  })
})

describe("freehand preset", () => {
  it("mounts the agent entry with the plugin config", () => {
    const config = freehandConfig({ toolOutputMaxChars: 1000 })
    const definition = presetDefinition(config)
    expect(definition.id).toBe(PRESET_ID)
    expect(definition.name).toBe("Freehand")
    expect(definition.plugins[0]).toEqual({
      id: "agent",
      name: AGENT_ENTRY,
      config: { creator: false, freehand: config },
    })
    expect(AGENT_ENTRY).toBe("@loutres/dsh-plugin-freehand/agent")
  })

  it("mounts the same agent entry for the creator preset, marked as a creator", () => {
    const definition = creatorPresetDefinition(freehandConfig({}))
    expect(definition.plugins[0]).toEqual({
      id: "agent",
      name: AGENT_ENTRY,
      config: { creator: true, freehand: freehandConfig({}) },
    })
  })

  it("finds skills in the same places as the standard preset", () => {
    expect(presetDefinition(freehandConfig({})).plugins).toContainEqual({
      id: "skill-filesystem",
      name: "@deepseek-ai/dsh-skill-filesystem",
      config: {
        customSkillDirs: [
          {
            __jsExpr:
              "process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:path').dirname(process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('@deepseek-ai/dsh-agent-preset/package.json')), 'skills')",
          },
        ],
      },
    })
  })

  it("offers a manual /compact with automatic compaction turned off", () => {
    const definition = presetDefinition(freehandConfig({}))
    expect(definition.plugins).toContainEqual({
      id: "compaction",
      name: "cordis:group",
      group: true,
      isolate: { compaction: true },
      config: [
        {
          id: "compaction-basic",
          name: "@deepseek-ai/dsh-compaction-basic",
          config: { auto: false },
        },
        { id: "command-compact", name: "@deepseek-ai/dsh-command-compact" },
      ],
    })
  })
})
