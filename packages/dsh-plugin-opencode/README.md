# @1outres/dsh-plugin-opencode

Use the models of your [opencode](https://opencode.ai) account in DeepSeek Harness. The plugin
adds two model providers:

| Provider                    | Models                              | Billing                        |
| --------------------------- | ----------------------------------- | ------------------------------ |
| `opencode-go` (OpenCode Go) | The OpenCode Go subscription models | Your Go plan's usage allowance |
| `opencode` (OpenCode Zen)   | The pay-as-you-go Zen models        | Your opencode balance          |

Not affiliated with opencode.

## Setup

1. Install the opencode CLI and sign in once: `opencode auth login`, then choose OpenCode.
2. Enable this plugin. The providers appear in the model picker.

No key goes into DSH. Each request reads the login through `opencode auth export`, cached for five
minutes, so a login that opencode refreshes reaches the next request without a restart.

## How it works

The plugin serves both routes through DSH's pi-ai adapter (`@deepseek-ai/dsh-llm-pi-ai`) with
pi-ai's built-in `opencode-go` and `opencode` providers. Each model is sent over its own protocol:
OpenAI Chat Completions, OpenAI Responses, Anthropic Messages or Gemini. The plugin adds:

- the opencode login as each request's key, plus the `x-opencode-org-id` and
  `x-opencode-session` headers;
- the live model list from `opencode.ai/inference/.../models`, so new models show up without a DSH
  upgrade. A model pi-ai's catalog describes keeps that entry; a new tool-capable chat model is
  converted from opencode's metadata. Until the first list arrives, and while opencode.ai is
  unreachable, the installed catalog is served.

## Settings

| Setting                | Default | Meaning                                                                    |
| ---------------------- | ------- | -------------------------------------------------------------------------- |
| `executable`           | empty   | Path of the opencode CLI. Empty looks in `~/.opencode/bin`, then on `PATH` |
| `go`                   | `true`  | Offer the OpenCode Go models                                               |
| `zen`                  | `true`  | Offer the OpenCode Zen models (billed to your balance)                     |
| `refreshModelsMinutes` | `360`   | Minutes between model-list refreshes. `0` reads the list once              |

## Errors

| Message                           | Fix                                                           |
| --------------------------------- | ------------------------------------------------------------- |
| could not read the opencode login | Install opencode, or set `executable`                         |
| no opencode account is signed in  | Run `opencode auth login` and choose OpenCode                 |
| the opencode login has expired    | Run opencode once so it refreshes the login, or sign in again |

The `opencode-go` and `opencode` route names are also pi-ai catalog routes. Do not configure them
in `llm-pi-ai` as well; two adapters cannot own one route.
