# @loutres/dsh-plugin-claude-subscription

Use your own Claude subscription as an LLM provider in DeepSeek Harness (DSH).

This plugin is unofficial. It is not affiliated with or endorsed by Anthropic.

DSH keeps its agent loop, tools, approvals and compaction. For each model call,
the plugin runs the official `claude` CLI once, in `-p` stream-json mode, behind a
small relay on the loopback address. The relay lets exactly one request reach
Anthropic and refuses every other request from that process, except the single
fast mode retry described below. The CLI's own tools are off, so the model can
only call the tools DSH offers, and DSH runs them.

Install just this plugin:

```sh
dsh plugin add @loutres/dsh-plugin-claude-subscription
```

Or install it with every plugin in the repository through the
[`@loutres/dsh-plugins`](../dsh-plugins) bundle. Enable one or the other: both
insert the same `claude-subscription` row.

## Requirements

- DSH `>=0.4.0-alpha.2 <0.5.0-0`. Windows is not supported.
- The official Claude Code CLI, installed:

  ```sh
  npm install -g @anthropic-ai/claude-code
  ```

- A login, made as the same user that DSH runs as:

  ```sh
  claude auth login
  ```

The login belongs to the CLI. The plugin never opens or copies credential files,
has no login flow of its own, and asks for no API key. When the CLI is logged out,
a call fails with a message that tells you to run `claude auth login`.

The plugin refuses to run when the environment of DSH sends the CLI to another
backend. It fails with `CONFLICTING_ENVIRONMENT` and names the variables, never
their values. These are `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_USE_BEDROCK`,
`CLAUDE_CODE_USE_VERTEX` and `CLAUDE_CODE_USE_FOUNDRY`.

## Settings

The plugin has no settings page. Set these fields in your profile's
`cordis.patch.yml`:

```yaml
- id: claude-subscription
  config:
    claudeConfigDir: ~/.claude-work
```

DSH reads the edit when it recomposes the profile. Without its HMR plugin, restart
DSH instead.

| Field                    | Default  | Meaning                                                                                                                                        |
| ------------------------ | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `command`                | `claude` | Name found through `PATH`, or an absolute path.                                                                                                |
| `claudeConfigDir`        | empty    | Config directory of a separate Claude login. Empty uses `CLAUDE_CONFIG_DIR` from the environment, then the CLI's own default.                  |
| `claudeCodeTelemetry`    | on       | Lets the CLI send its telemetry and fetch feature flags. The flags unlock models in its picker, so turning this off can shrink the model list. |
| `readIdleTimeoutSeconds` | `1800`   | Seconds of silence from the CLI before a call fails with `TIMEOUT`. From 1 to 2147483.                                                         |

Whatever the settings say, the CLI is started with `DISABLE_AUTOUPDATER`,
`DISABLE_FEEDBACK_COMMAND` and `CLAUDE_CODE_DISABLE_TERMINAL_TITLE`.

The relay reads `https_proxy`, `http_proxy` and `NO_PROXY` from the environment of
DSH. Only an `http://` proxy that supports `CONNECT` works. Any other proxy URL
fails the call, and the plugin does not connect directly instead. Set
`CLAUDE_CODE_GZIP_REQUEST_BODIES=0` to send request bodies uncompressed.

## Models

The model list comes from the CLI's answer about your account. Pinned routes the
answer leaves out are added after it, except models Anthropic grants per
organization. If the CLI cannot answer, for example when it is logged out, no
model is listed, and the message appears on the provider's row under
**Settings → Models**. The next look at the list asks the CLI again.

A pinned 1M model is sent with `[1m]`. An id the plugin does not know is sent as it
is and reports a 200K window. An unknown id that ends in `[1m]` reports no window.

## Fast mode

Fast mode is a Claude speed setting that the CLI knows as `--fast-mode`. The
plugin asks for it only when the session turned it on, and passes
`--fast-mode on` to the CLI. The CLI then adds the beta header and the request
field itself. A model without fast mode ignores the flag.

Turn it on or off for the current session from the model picker. The setting is
offered only for a model the CLI says has a fast mode. The choice belongs to the
session and is kept in DSH storage, so restarting DSH keeps it.

The provider's client half registers its Fast mode remote, with the
`claude-subscription` provider id, in the model picker's provider-neutral
`modelPickerFastModeRegistry` client service. The provider works without the
model picker; the switch has no consumer when the picker is absent. The
behavior for Claude users is the same as before.

When dsh-bots is installed, its `bot` service can also turn fast mode on or off
for the sessions a bot manages. It reads and writes the same saved state as the
model picker. dsh-bots is optional, so the provider works without it. An older
dsh-bots that has no fast mode registration logs one warning and is not used.

A fast mode request can be rejected with 429 or 529. The CLI then sends the same
request once more at standard speed, with the `speed` field removed. The relay
admits that one request and refuses every other extra one, so the call can
finish. The retry is not counted as a blocked request. If the retry arrives with
any other difference, or after any other status, the relay refuses it as usual.

Known limits:

- The flag is not in the CLI help. A CLI update can remove or rename it.
- Fast mode needs a model that supports it. The model picker lists the setting
  only for those models.
- The relay allows one standard speed retry, not a general retry policy.

## Usage service

The Host half provides the Cordis service `claudeSubscriptionUsage`. Another
plugin can inject it to show subscription usage without starting the CLI by
itself.

| Method                 | What it does                                                                |
| ---------------------- | --------------------------------------------------------------------------- |
| `current()`            | The last rate limit snapshot, or `null` when no call has answered yet.      |
| `subscribe(listener)`  | Calls the listener with each new snapshot. Returns an unsubscribe function. |
| `fetchReport(signal?)` | Runs `claude ... /usage` and returns its report. It makes no model request. |

A snapshot comes from the unified rate limit headers of each Claude answer,
including a 429 answer. It holds the used fraction and reset time of the
five-hour and seven-day windows, the overage status, and the fallback
percentage. A field that does not parse is left out instead of guessed. The
snapshot lives in memory only, so a restart starts with `null` again.

The `/usage` report lists every usage meter the account returns. Unknown kinds
and severities are kept as they are, so a newer CLI can add a meter without a
plugin change.

## What the model sees

The CLI adds its own text to every request. Besides the DSH system prompt and
history, the request holds:

- A first system block with the CLI's version and the caller name, for example
  `x-anthropic-billing-header: cc_version=2.1.317.173; cc_entrypoint=deepseek-harness;`.
- A second system block: `You are a Claude agent, built on Anthropic's Claude Agent SDK.`
- A `# Environment` block, sent as a `system` message after the first user turn.
  It lists the working directory, whether it is a git repository, the platform, the
  shell and the OS version. It adds a note on downloaded files, the model's name
  and id, its knowledge cutoff and today's date.

The working directory in that block is a private directory the plugin keeps for the
CLI, not your workspace. The DSH system prompt names the real one.

A user turn that ends in text starting with `/` reaches the model with one leading
space. Without the space the CLI reads the text as a slash command, even with
`--disable-slash-commands`, and the call fails.

Text in this section was read from a request by Claude Code 2.1.317. Another CLI
version can differ.

## Known limits

- Each model call starts a new `claude` process, so a call has more start-up time
  than a direct API call.
- The plugin relies on how the CLI behaves today: its replay of history, its
  extra-body setting, and its stream-json output. A CLI update can change them.
- Calls count against your subscription limits. Your account decides whether a model
  uses usage credits. Some rows in the model list say so, and the plugin does not
  block them.
- DSH shows token counts for a call, but the plugin reports no cost.
- A reply cut off by the output limit runs no tool call, and DSH sees `max-tokens`.
- A refusal ends the call with `CONTENT_REFUSED` and the reason the service gave. A
  tool call in a refused reply never runs.
- A reply that ends normally with no text and no tool call, even one with thinking,
  fails with `EMPTY_RESPONSE`, which DSH retries. A reply cut off by the output limit
  reports `max-tokens` instead.
- Each request image is scaled to at most about 4.2 megapixels and 3000 pixels on each
  side, and encoded to at most 1 MiB. DSH shrinks a larger image, so the model sees a
  smaller image than the one you attached. The service refuses a longer side when a
  request has many images.
- A request whose retained images pass 20 MiB as base64 fails with `IMAGE_OFFLOAD_REQUIRED`.
  DSH then offloads the oldest images and retries. A dropped image keeps a text note that
  names its read-only path when DSH has one.
- `temperature` is checked and then dropped. It never reaches the model.
- DSH removes variables with `TOKEN` in their names before it starts a child process,
  so `CLAUDE_CODE_OAUTH_TOKEN` in the environment of DSH does not reach the CLI. Log in
  with `claude auth login` instead.
- The relay trusts Node's bundled certificate list and `NODE_EXTRA_CA_CERTS`. A
  TLS-inspecting proxy whose certificate is only in `SSL_CERT_FILE` fails the call.
- Every call declares the full active tool list, so adding or removing a tool during a
  conversation rewrites the prompt cache from that point.
- Signed thinking is replayed only for a message that was not edited, was made by the
  same model that the request names, and holds text or a tool call besides its thinking.
  Any other message, such as an edited one or one from before a model switch, is sent
  again as plain text and tool calls.

## Attribution

Ported from the `claude-subscription-directsdk` plugin of
[NousResearch/hermes-official-plugins](https://github.com/NousResearch/hermes-official-plugins),
at commit `83f0a89`, MIT licensed. See `LICENSE`.
