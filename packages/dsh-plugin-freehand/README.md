# @1outres/dsh-plugin-freehand

Runs DeepSeek Harness agents the way the
[Freehand](https://github.com/microsoft/FreeHand) harness runs its model:
one tool, a short prompt, and a context that the model manages itself by
editing a file.

```sh
dsh plugin add @1outres/dsh-plugin-freehand
```

Or install it with every plugin in the repository through the
[`@1outres/dsh-plugins`](../dsh-plugins) bundle. Enable one or the other: both
insert the same `freehand` row.

> **Status:** built and covered by unit tests and a scripted run of the real
> DSH agent loop. It has not been tried on a full DSH installation yet.

## What the model sees

An agent of the `freehand` preset sees only four things:

1. **A short system prompt.** It is Freehand's `prompt.md` word for word,
   with the path of the transcript file and the format of an image item filled
   in, and one paragraph with the edit rules below. Interactive sessions also
   get Freehand's note that a reply without a tool call ends the turn.
2. **One tool, `bash(command, timeout_s?)`.** It runs the command with
   `bash -c` in the session's working directory under the host sandbox and
   returns stdout and stderr together, followed by `[exit N, T.Ts]` or
   `[killed after Ns timeout]`. `timeout_s` defaults to 120 and must be
   between 1 and 86400 seconds; a bad value runs nothing and says why. A
   timeout kills the command and every process it started. A command killed by
   a signal from outside shows a negative exit code, as in Freehand. Output
   longer than `toolOutputMaxChars` is cut in the middle, and the full output
   is saved to `<DSH home>/freehand/<session id>/output/<call id>.txt`, whose
   path is shown. Under the host sandbox (read-only or workspace-write mode),
   processes started in the background stop when the command returns, because
   the sandbox ends with the command; wait for a long job with a long
   `timeout_s` instead. With full access, a job started with
   `nohup CMD > LOG 2>&1 &` keeps running after the command returns, until
   DSH stops. The tool description tells the model both rules.
3. **Its own context as `transcript.json`.** Before each command the file is
   written from the current conversation. If the command changes the file, the
   plugin checks the edit and applies it to the session in the same tool call.
4. **One status line after each bash result**, in Freehand's format:

   ```text
   [harness] turn 3 | context 12,345 / 1,000,000 tokens | total in 30,000 (cached 20,000) out 1,234 | $0.05 | 2.5 min elapsed
   ```

   `turn` counts the model calls of the session, `context` is the input of the
   latest call, and the time counts from the start of the first turn. The
   window is left out when the model's context window is unknown, and the cost
   is left out when a call used a model with no price. The line is added to
   every bash result.

The first step of a session also carries Freehand's context block, as its own
user message before the first prompt: the environment, the user's
`AGENTS.md` from the DSH home directory, and the `AGENTS.md` (or `CLAUDE.md`)
files from the repository root down to the working directory. Skills and MCP
servers are not listed.

There are no other tools, no reminders, no runtime context message, no
automatic compaction, and no pruning of tool results. If the context grows past the model's window, the
request fails and the error is shown as it is.

## transcript.json

The file lives at `<DSH home>/freehand/<session id>/transcript.json`:

```json
{
  "items": [
    { "id": "12", "role": "user", "content": [{ "type": "text", "text": "..." }] },
    {
      "id": "13",
      "role": "assistant",
      "content": [
        { "type": "text", "text": "..." },
        { "type": "tool-call", "id": "call_1", "name": "bash", "arguments": "{...}" }
      ]
    },
    {
      "id": "14",
      "role": "tool",
      "toolCallId": "call_1",
      "content": [{ "type": "text", "text": "..." }]
    }
  ]
}
```

`id` is the sequence number of the message in the session log. The system
prompt is not in the file. Images already in the conversation appear as
`{ "type": "image", "ref": "..." }`; the model adds a new one as
`{ "type": "image", "path": "/absolute/file.png" }` in a user item.

The session log stays the source of truth, so an edit must map to what DSH can
do with it:

- Items keep their order. Every `id` must be known and appear once.
- Assistant and developer items stay as they are. An assistant item may be
  removed; a developer item may not.
- A tool item may change its content. A user item may change its content.
- Removed items need one new user item (with no `id`) in their place, or a
  kept user item right next to them, which then takes their place.
- New user items can also go after the last item.
- A tool call and its result are removed together. The call that is running
  now cannot be removed.

A valid edit adds `[harness] loaded your edited transcript.json (A -> B items).`
to the tool result. An edit that breaks a rule changes nothing, the file is
written again from the real conversation, and the result says why.

### Limits of transcript edits

- DSH cannot insert a message between two kept ones, so a new item must take
  the place of removed items or go at the end. More than one new item in one
  place is refused; merge them into one.
- New items at the end are added after the result of the command that made the
  edit, not before it.
- A new image must be a PNG, JPEG, GIF or WebP file that the attachment store
  accepts. It is imported when the edit is applied; a file that cannot be read
  refuses the whole edit.
- Replacements cannot be undone. The plugin checks the whole edit before it
  changes anything, and writes all replacements as one batch.
- The edit changes only what the model sees. The chat in the Web UI keeps
  showing the original messages and tool outputs; items added at the end show
  as one context row each.
- A replaced range starts a new request series, so the provider's prompt cache
  starts again from that point.
- The file is checked only after a bash command. An edit made between turns by
  another program is picked up after the next command, if the file is still
  different then.

## The freehand preset

Pick the `freehand` agent preset when you start a session. The `freehand` row
registers the preset, and the preset mounts this plugin's agent part
(`@1outres/dsh-plugin-freehand/agent`) as its only plugin. The agent part:

- makes Freehand's prompt the complete system prompt and removes the runtime
  context message (the working directory included);
- hides every host tool and gives each agent its own `bash`;
- lets the bash sandbox write to the session's directory under
  `<DSH home>/freehand/`;
- drops the host reminders listed in `droppedReminderSources` before they reach
  the model;
- keeps the numbers of the status line in a session projection.

## Configuration

The `freehand` row takes these fields. The preset passes them on to its agent
part, so a change reloads the preset.

| Field                    | Default                    | Meaning                                                                                            |
| ------------------------ | -------------------------- | -------------------------------------------------------------------------------------------------- |
| `bashTimeoutSeconds`     | `120`                      | Timeout of a bash command when the model gives no `timeout_s`                                      |
| `toolOutputMaxChars`     | `40000`                    | Longer bash output is cut in the middle                                                            |
| `outputReadMaxBytes`     | `4000000`                  | Bash output read into memory; longer output is read from its file, head and tail                   |
| `instructionMaxChars`    | `40000`                    | Longer `AGENTS.md` files are cut in the first message                                              |
| `prices`                 | empty                      | USD per million tokens for `input`, `cacheRead`, `cacheWrite`, `output`, keyed by `provider/model` |
| `droppedReminderSources` | `["repeat-tool-reminder"]` | Source kinds of host reminders that freehand agents do not receive                                 |

Example:

```yaml
- id: freehand
  name: "@1outres/dsh-plugin-freehand"
  config:
    bashTimeoutSeconds: 300
    prices:
      deepseek/deepseek-chat:
        input: 0.28
        cacheRead: 0.028
        cacheWrite: 0.28
        output: 0.42
```
