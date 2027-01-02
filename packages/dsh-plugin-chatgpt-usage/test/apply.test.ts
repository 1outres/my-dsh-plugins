import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  apply,
  FOOTER_ID,
  FOOTER_ORDER,
  FOOTER_SLOT,
  inject,
  NAMESPACE,
  SECTION_ORDER,
} from "../src/client/index"
import type { ClientContext } from "../src/client/types"
import type { UsageStatus } from "../src/shared/contract"

vi.mock("@deepseek-ai/dsh-client-ui-primitives/client", () => ({
  writeClipboard: vi.fn(async () => true),
}))

interface StyleTag {
  dataset: Record<string, string>
  textContent: string
  removed: boolean
  remove(): void
}

const STATUS: UsageStatus = {
  state: "signed-out",
  codexAccount: "signed-out",
  codexEmail: null,
  chatgptEmail: null,
  accountMismatch: false,
  pendingLogin: null,
  snapshot: null,
  stale: false,
  lastLoginError: null,
  lastReadError: null,
  notice: null,
}

let styleTags: StyleTag[] = []

beforeEach(() => {
  styleTags = []
  vi.stubGlobal("document", {
    createElement: () => {
      const tag: StyleTag = {
        dataset: {},
        textContent: "",
        removed: false,
        remove() {
          tag.removed = true
        },
      }
      return tag
    },
    head: {
      append: (tag: StyleTag) => {
        styleTags.push(tag)
      },
    },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function harness() {
  const effects: (() => void)[] = []
  const registrations: { options: Record<string, unknown>; component: unknown }[] = []
  const locales: { namespace: string; dicts: Record<string, Record<string, string>> }[] = []
  const injected: string[] = []
  const navigation = { open: vi.fn() }
  let wake: (() => void) | undefined
  const stream = {
    [Symbol.asyncIterator]() {
      return stream
    },
    async next() {
      await new Promise<void>((resolve) => {
        wake = resolve
      })
      return { done: true, value: undefined }
    },
    dispose() {
      wake?.()
    },
  }
  const action = async () => ({ ok: true, value: STATUS })
  const remote = {
    $mount: async () => async () => {},
    chatgptUsage: {
      snapshots: () => stream,
      refresh: action,
      openPopover: action,
      startLogin: action,
      cancelLogin: action,
      logout: action,
    },
  }
  const ctx = {
    effect: (effect: () => (() => void) | undefined) => {
      const dispose = effect()
      if (typeof dispose === "function") effects.push(dispose)
    },
    get: (name: string) => {
      if (name === "remote:chatgptUsage") return remote.chatgptUsage
      if (name === "settingsNavigation") return navigation
      return undefined
    },
    slots: {
      inject: (key: string, register: () => () => void) => {
        injected.push(key)
        return register()
      },
      register: (options: Record<string, unknown>, component: unknown) => {
        const entry = { options, component }
        registrations.push(entry)
        return () => {
          registrations.splice(registrations.indexOf(entry), 1)
        }
      },
    },
    locale: {
      register: (namespace: string, dicts: Record<string, Record<string, string>>) => {
        const entry = { namespace, dicts }
        locales.push(entry)
        return () => {
          locales.splice(locales.indexOf(entry), 1)
        }
      },
      bind: () => (key: string) => key,
    },
    remote,
  }
  return {
    ctx: ctx as unknown as ClientContext,
    effects,
    registrations,
    locales,
    injected,
    navigation,
    dispose() {
      for (const dispose of effects.reverse()) dispose()
    },
  }
}

describe("chatgpt-usage client half", () => {
  it("waits for slots, locale and remote", () => {
    expect(inject).toEqual(expect.arrayContaining(["slots", "locale", "remote"]))
  })

  it("registers English, Japanese and Chinese dictionaries", () => {
    const test = harness()
    apply(test.ctx)
    expect(test.locales.map((entry) => entry.namespace)).toEqual([NAMESPACE])
    expect(Object.keys(test.locales[0]?.dicts ?? {}).sort()).toEqual(["en", "ja", "zh"])
    test.dispose()
  })

  it("registers the footer row after the Claude row with its bridge face", () => {
    const test = harness()
    apply(test.ctx)
    const footer = test.registrations.find((entry) => entry.options.name === FOOTER_SLOT)
    if (footer === undefined) throw new Error("no footer registration")
    expect(footer.options.id).toBe(FOOTER_ID)
    expect(footer.options.order).toBe(FOOTER_ORDER)
    expect(FOOTER_ORDER).toBeGreaterThan(10)
    expect(footer.options.locale).toBe(NAMESPACE)
    const face = (footer.options.inject as () => Record<string, unknown>)()
    expect(face.bridge).toBeDefined()
    expect(typeof face.openSettings).toBe("function")
    const openSettings = face.openSettings as () => void
    openSettings()
    expect(test.navigation.open).toHaveBeenCalledWith({ section: NAMESPACE })
    test.dispose()
  })

  it("registers the settings section with its localized label", () => {
    const test = harness()
    apply(test.ctx)
    const settings = test.registrations.find((entry) => entry.options.name === "settings.section")
    if (settings === undefined) throw new Error("no settings registration")
    expect(settings.options.id).toBe(NAMESPACE)
    expect(settings.options.order).toBe(SECTION_ORDER)
    expect(settings.options.locale).toBe(NAMESPACE)
    expect((settings.options.label as () => string)()).toBe("settings.nav")
    test.dispose()
  })

  it("injects its stylesheet and removes everything on teardown", () => {
    const test = harness()
    apply(test.ctx)
    expect(styleTags).toHaveLength(1)
    expect(styleTags[0]?.dataset.plugin).toBe("@loutres/dsh-plugin-chatgpt-usage")
    expect(styleTags[0]?.textContent).toContain(".dsh-gu-footer")
    expect(styleTags[0]?.textContent).toContain(".dsh-gu-popover")
    test.dispose()
    expect(styleTags[0]?.removed).toBe(true)
    expect(test.registrations).toEqual([])
    expect(test.locales).toEqual([])
  })
})
