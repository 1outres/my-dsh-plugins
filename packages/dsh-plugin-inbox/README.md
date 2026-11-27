# @1outres/dsh-plugin-inbox

An inbox view for the DeepSeek Harness session list, modeled on the T3 Code
sidebar. Every session sits in one flat list, split by what it needs from you:

| Section     | A session is here when                                                 | Order                               |
| ----------- | ---------------------------------------------------------------------- | ----------------------------------- |
| **Pinned**  | you pinned it (the DSH pin)                                            | pin order                           |
| **Active**  | it is your turn: it waits for you, it finished, or nothing is going on | the newest time it came back to you |
| **Working** | the agent or its subagents run and nothing waits for you               | the newest prompt                   |
| **Snoozed** | you snoozed it and the wake time has not come                          | the earliest wake time              |
| **Settled** | you settled it, or nothing happened in it for the auto-settle period   | the newest settle time              |

The goal is an empty **Active** section: settle a session when it is done for
now, snooze it when you want to look at it later.

## Use it

The button left of **New session** switches the Workspaces region between
the inbox and the shipped Workspaces browser. The choice is kept per browser.
The Workspaces browser still owns workspace management (add, rename, delete,
reorder, Workspace Tree).

- **Settle**: hover a card and press **Settle**, or use the session menu. The
  session moves to **Settled**. Any new prompt or finished turn brings it back
  to **Active**. **Unsettle** brings it back by hand.
- **Snooze**: hover a card and pick a time. The session hides in **Snoozed**
  and comes back at that time. It comes back early when it asks for an
  approval, a plan review, or an answer, or when a turn fails. A session that
  came back shows **Woke** until you open it.
- **Undo**: settling or snoozing shows a notice with **Undo** for 5 seconds.
- **Search**: the search field filters by title and workspace name, and adds
  sessions whose messages match.

Settle and snooze marks are stored on the Host, so every browser and device
sees the same inbox.

## Settings

| Key              | Default | Meaning                                                                                        |
| ---------------- | ------- | ---------------------------------------------------------------------------------------------- |
| `autoSettleDays` | `7`     | Days without a prompt or a finished turn before a session settles by itself. `0` turns it off. |

Pinned sessions, running sessions, and sessions that wait for you never settle
by themselves.

## How it works

- **Host half.** A session projection unit, `inboxActivity`, folds each log
  into three facts: when the open turn started, when the last turn ended, and
  how it ended. The value rides on the Session list rows, so the browser gets
  it without opening a session. Sessions whose cached projections predate the
  plugin have no value until they are opened again; for them the inbox uses
  only the last prompt time, which every list row carries.
- **Marks.** The `inbox` storage domain keeps one record per session with
  `settledAt`, `returnedAt`, `snoozedAt`, and `snoozedUntil`. The Host
  stamps every change with its own clock. A Remote service streams the whole
  mark table and the settings to the browser.
- **Placement.** The browser derives each session's section from the marks,
  the list row, the live status, and the current time. Nothing is written
  back when a session returns to **Active**: a settle mark older than the
  session's latest activity no longer counts.
- **Region.** While the inbox is selected, the plugin registers its own
  component into the `sidebar.workspaces` slot, which shadows the shipped
  browser. Switching back removes the registration. The session menu, the
  rename and archive dialogs, and the workspace picker are the shipped ones.
