# @loutres/dsh-plugin-chatgpt-subscription

Unofficial DeepSeek Harness plugin that adds your own ChatGPT plan as a model
provider through OpenAI's "Sign in with ChatGPT" flow for open-source apps.
It is not affiliated with or endorsed by OpenAI.

## Requirements

- DeepSeek Harness `>=0.4.0-alpha.2 <0.5.0-0`.
- Node.js `^24.22.3`.
- A ChatGPT account whose plan allows ChatGPT plan usage through the
  Responses API.
- A local browser on the Host, or another device that can open the ChatGPT
  sign-in page and copy the callback address back.

## Sign-in

Open Settings and find the **ChatGPT subscription** section. Choose
**Continue with ChatGPT** to use the saved account, or **Use another account**
to register a new ChatGPT client for this Host.

The Host listens on `http://127.0.0.1:1455/auth/callback`. After you approve
the sign-in, the browser returns to that address and the Host finishes the
sign-in by itself. The first sign-in registers this Host and this DSH
installation as an agent; later sign-ins reuse the issued client id and keep
the same host id.

The plugin stores the access token, refresh token, ID token, expiry, and
granted scopes in the DSH credential store. The host id, the registration, and
the last model catalog are kept in a non-secret storage domain table.

Signing out revokes the saved refresh token at
`https://auth.openai.com/api/accounts/oauth/revoke` with up to three tries and
a 15 second limit, then removes the local record.
When a sign-in replaces a grant for another account (or another client id),
the old refresh token is revoked too. A sign-in to the same account with the
same client id keeps its grant. If revocation is not confirmed, the local
sign-out still finishes and Settings shows a notice with a link to ChatGPT
Settings, where the app can be disconnected. The notice goes away with the
next successful sign-in.

A failure to write the registration from the grant does not keep the grant:
sign-out still revokes it, removes it locally, and reports `storage-failed`.

## Remote device paste

If the sign-in page is open on another device, the callback page cannot reach
`127.0.0.1` on that device. That page failing to load is normal. Copy the full
address from the browser, including `http://127.0.0.1:1455/auth/callback?...`,
and paste it into the **Callback URL** field in Settings. The pasted address
and the loopback listener use the same code path, and only the first callback
finishes the attempt.

If port `1455` is already in use, the listener is not available and the
Settings page says so. The attempt still works through the pasted callback
address. An attempt expires after 30 minutes, and starting another sign-in
replaces the pending attempt.

## Models

The model list comes from the signed-in account's `GET /v1/models` response.
Models with `visibility: "list"` are offered in server order with their
display names. The list is saved and refreshed after sign-in, when it is older
than five minutes, and with the **Refresh models** button.

When a catalog is already saved, listing models returns it at once and
refreshes a stale one in the background. Only a Host with no saved catalog
waits for the first refresh.

A model is hidden with a reason when the account and the installed pi-ai
catalog do not give its context window or its reasoning levels. The offered
reasoning efforts are only the levels pi-ai knows. Each model's
`default_reasoning_level` becomes its default effort when that effort is
offered.

Each model also records whether its `service_tiers` includes `priority`. A
catalog saved by an older version has no such field; it loads without failing
start, does not claim Fast mode support, and is treated as stale so the next
list refresh replaces it.

## Fast mode

Fast mode is a per-session switch offered by the model picker. It is off by
default and is saved in its own storage domain table, so it stays after DSH
restarts. A model supports it only when the stored catalog says the account
offers the `priority` service tier.

When Fast mode is on for the session and the selected model supports it, the
request carries `service_tier: "priority"`. With Fast mode off the request is
unchanged, and calls without a session id never use Fast mode. Title and
compaction calls follow the same session rule. The applied tier is never read
from the response; `ultrafast` is out of scope.

The Host provides the Typert remote service `chatgptSubscriptionFastMode` with
`status(sessionId, model)` and `setEnabled(sessionId, enabled)`. The browser
half registers that remote, with the provider id, in the model picker's
provider-neutral `modelPickerFastModeRegistry` client service. The provider
works without the model picker; without that registry, the switch simply has
no consumer.

## Limits

- `temperature` is not sent, and no output token cap is sent.
- Tools are sent as `additional_tools` input items.
- Server-side compaction, usage display, and multiple accounts are not
  supported.
- Fast mode uses only the `priority` tier. The response's `service_tier` is
  not used to decide what was applied.
- Remote revocation needs the network. When it cannot be confirmed, the local
  sign-out still completes and Settings shows the revocation notice.
- A failed model refresh keeps the last model list and shows the error in
  Settings.
- A terminal refresh error removes the tokens and keeps the registration, so
  the next sign-in can reuse the issued client id.
