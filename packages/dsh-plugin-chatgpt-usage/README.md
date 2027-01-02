# @loutres/dsh-plugin-chatgpt-usage

Shows the ChatGPT plan usage from the official Codex CLI as a row in the
DeepSeek Harness sidebar footer.

This plugin is unofficial and is not affiliated with OpenAI. It needs the
official Codex CLI. The shown values come from the Codex CLI's
`account/rateLimits/read` answer for the plugin's own Codex login. It is not yet
confirmed that traffic from the `chatgpt-subscription` model provider counts in
those values.

Install it with the provider:

```sh
dsh plugin add @loutres/dsh-plugin-chatgpt-subscription
dsh plugin add @loutres/dsh-plugin-chatgpt-usage
```

Or install the [`@loutres/dsh-plugins`](../dsh-plugins) bundle, which inserts
both rows.

## Requirements

- DeepSeek Harness `>=0.4.0-alpha.2 <0.5.0-0`.
- The `chatgpt-subscription` plugin, enabled. This plugin requires its
  `chatgptSubscriptionAccount` service and stays inactive without it.
- The official Codex CLI. It must support the `app-server` methods
  `account/read`, `account/rateLimits/read`, `account/login/start`,
  `account/login/cancel` and `account/logout`. The plugin was measured with
  codex-cli 0.180.0.

The optional `command` plugin setting is the name or absolute path of the Codex
executable. It defaults to `codex` from `PATH`.

## Why a second login

The Sign in with ChatGPT token of `chatgpt-subscription` cannot read plan usage.
This plugin uses `codex app-server` with a separate Codex login instead. The
Codex login may allow more than the ChatGPT subscription login. The plugin
never starts a thread or a turn and uses only the named account methods.

## Login and storage

The **ChatGPT usage** Settings section starts a device-code sign-in. It shows
the Codex sign-in link, the one-time code with a copy button, the time left and
a cancel button. The code goes only to the signed-in DSH browser. The plugin
does not read or log `auth.json`, tokens or the device code.

The Codex login is stored in a private folder of this plugin under the DSH home:
`data/chatgpt-usage/codex-home`, with mode `0700`. The folder's `config.toml`
sets `cli_auth_credentials_store = "file"`, so nothing goes to a shared keyring.
The plugin never uses `~/.codex`.

The child process environment removes `OPENAI_API_KEY`, `CODEX_API_KEY`,
`CODEX_ACCESS_TOKEN` and other inherited OpenAI or Codex variables that can
change the account or base URL.

All processes that use this Codex home run one after another, because Codex
rotates its refresh token. A short process is used per read, and one longer
process stays open while a login is pending. Stopping the plugin closes the
process input and waits a grace time before it ends the process.

Signing out calls `account/logout`. The local `auth.json` is removed even when
that call fails, and Settings shows a notice.

## Reading

The plugin reads the limits at start when Codex is signed in. After a ChatGPT
answer ends, it reads at most once per 60 seconds, with one trailing read. It
also reads when the popover opens if the last read is older than 15 seconds,
and when the **Refresh** button is used. Concurrent reads share one request.

The last good snapshot is kept with its time. A failed read keeps it, marks it
stale and carries a stable error code. The snapshot is not saved, so it may be
lost at restart.

## Sidebar footer and popover

The footer row takes its own line after the Claude usage row. A wide sidebar
shows the most used window with its meter, used percent and time left, and the
other window with its percent. The 56px rail shows a ring for the most used
window. When Codex is signed out or missing, the row stays small and quiet.

The popover names each window by its duration, and shows its percent and reset
time, the credits balance when the account has credits, the plan, the data age,
a refresh button, a link to ChatGPT usage settings, an account mismatch warning,
and stale or error text. It also links to the **ChatGPT usage** Settings section.

The Settings section explains why a second login is needed, shows both emails
and the mismatch warning, and offers sign-in, sign-out with confirmation, and
guidance when Codex is missing.
