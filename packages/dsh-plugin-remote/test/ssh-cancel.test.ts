import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { PromptBroker } from "../src/host/prompts/broker"
import { CallPrompter } from "../src/host/runtime"
import { SecretStore } from "../src/host/secrets/store"
import { AskpassServer } from "../src/host/transport/ssh/askpass-server"
import { SshConnections } from "../src/host/transport/ssh/connection"
import type { TransportPrompter } from "../src/host/transport/transport"
import { TrustPolicy, type TrustResolver } from "../src/host/trust/policy"
import { TrustedRanges } from "../src/shared/trusted-ranges"
import type { RemotePromptRequest, SshTarget } from "../src/shared/types"

const target: SshTarget = {
  name: "web1",
  transport: "ssh",
  kind: "linux",
  host: "example.com",
  sshOptions: [],
  secrets: ["login", "sudo"],
  initCommands: [],
}

const cleanup: Array<() => Promise<void>> = []

const unusedResolver: TrustResolver = {
  effectiveHost: async (target) => ({
    hostName: target.host,
    hostKeyAlias: target.host,
    proxied: false,
  }),
  addresses: async () => [],
}

afterEach(async () => {
  for (const action of cleanup.splice(0).reverse()) await action()
})

async function waitForPrompt(broker: PromptBroker): Promise<RemotePromptRequest> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const prompt = broker.pending()[0]
    if (prompt !== undefined) return prompt
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error("The password prompt did not open")
}

async function setup(script: string): Promise<{
  broker: PromptBroker
  secrets: SecretStore
  connections: SshConnections
  prompter: TransportPrompter
}> {
  const directory = await mkdtemp(join(tmpdir(), "dsh-remote-cancel-"))
  cleanup.push(async () => rm(directory, { recursive: true, force: true }))
  const sshPath = join(directory, "ssh")
  await writeFile(sshPath, script, { mode: 0o700 })
  const askpass = await AskpassServer.create()
  cleanup.push(async () => askpass.dispose())
  const broker = new PromptBroker()
  const secrets = new SecretStore()
  const internal = new CallPrompter({
    broker,
    secrets,
    trust: new TrustPolicy(() => TrustedRanges.parse([]), unusedResolver),
    sessionId: "root",
    callId: "call-1",
    signal: new AbortController().signal,
    allowUserCards: true,
  })
  let calls = 0
  const prompter: TransportPrompter = {
    async secret(target, field, options) {
      calls += 1
      if (calls > 1) throw new Error("The password was asked again")
      return await internal.secret(target, field, options)
    },
    async hostKey(target, hostKey) {
      return await internal.hostKey(target, hostKey)
    },
  }
  const connections = new SshConnections(
    "root",
    (name) => (name === target.name ? target : undefined),
    {
      sshPath,
      persistSeconds: 60,
      maxSecretRetries: 2,
      maxOutputBytes: 30_000,
      maxFileBytes: 8_000_000,
      askpass,
      secrets,
    },
  )
  cleanup.push(async () => connections.disposeSession())
  return { broker, secrets, connections, prompter }
}

describe("ssh password cancellation", () => {
  it("stops a login without asking again or storing the password", async () => {
    const { broker, secrets, connections, prompter } = await setup(`#!/bin/sh
case "$*" in
  *"-O exit"*) exit 0 ;;
esac
"$SSH_ASKPASS" "user@example.com's password:" >/dev/null 2>&1
echo "Permission denied" >&2
exit 255
`)
    const connecting = connections.connect(target, prompter, new AbortController().signal)
    const prompt = await waitForPrompt(broker)
    broker.answer(prompt.id, { decision: "reject" })
    await expect(connecting).rejects.toThrow("The user cancelled the password input")
    expect(broker.pending()).toEqual([])
    expect(secrets.get("root", target.name, "login")).toBeUndefined()
  })

  it("stops sudo without asking again or storing the password", async () => {
    const { broker, secrets, connections, prompter } = await setup(`#!/bin/sh
control=""
previous=""
for argument in "$@"; do
  if [ "$previous" = "-S" ]; then control="$argument"; fi
  previous="$argument"
done
case "$*" in
  *"-O exit"*) exit 0 ;;
  *"-O check"*) exit 0 ;;
  *"sudo -n true"*) exit 1 ;;
  *"-M"*) if [ -n "$control" ]; then : > "$control"; fi; exit 0 ;;
esac
exit 0
`)
    await connections.connect(target, prompter, new AbortController().signal)
    const running = connections.exec(
      target,
      "id",
      undefined,
      true,
      5000,
      prompter,
      new AbortController().signal,
    )
    const prompt = await waitForPrompt(broker)
    broker.answer(prompt.id, { decision: "reject" })
    await expect(running).rejects.toThrow("The user cancelled the password input")
    expect(broker.pending()).toEqual([])
    expect(secrets.get("root", target.name, "sudo")).toBeUndefined()
  })
})
