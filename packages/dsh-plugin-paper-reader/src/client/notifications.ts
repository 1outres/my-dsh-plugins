import type { PaperId, PaperTimer } from "../shared/model"
import { PAPER_READER_PANEL_ID } from "../shared/remote"
import type { LayoutService, Translate } from "./types"

export interface NotificationFace {
  readonly permission: NotificationPermission
  requestPermission(): Promise<NotificationPermission>
}

export interface NotificationConstructorFace {
  new (title: string, options?: NotificationOptions): unknown
  readonly permission: NotificationPermission
  requestPermission(): Promise<NotificationPermission>
}

function browserNotifications(): NotificationConstructorFace | undefined {
  return globalThis.Notification as NotificationConstructorFace | undefined
}

/** Call synchronously from the timer Start click; never from a watch or page-load effect. */
export async function requestNotificationPermission(
  notifications: NotificationFace | undefined = browserNotifications(),
): Promise<NotificationPermission | undefined> {
  if (notifications === undefined || notifications.permission !== "default") {
    return notifications?.permission
  }
  try {
    return await notifications.requestPermission()
  } catch {
    return "default"
  }
}

export function createExpiryNotifier(options: {
  readonly layout: LayoutService
  readonly t: Translate
  readonly onMemoFocus: () => void
  readonly notifications?: NotificationConstructorFace | undefined
}) {
  const seen = new Map<PaperId, number>()
  const notifications = options.notifications ?? browserNotifications()
  return {
    /** Returns true only for a newly observed expiry after this controller's initial baseline. */
    observe(paperId: PaperId, timer: PaperTimer): boolean {
      const previous = seen.get(paperId)
      if (previous === timer.memoPromptSeq) return false
      const isNew = previous !== undefined && timer.memoPromptSeq > previous
      seen.set(paperId, timer.memoPromptSeq)
      if (!isNew) return false
      options.layout.selectPanel(PAPER_READER_PANEL_ID)
      options.onMemoFocus()
      if (notifications?.permission === "granted") {
        try {
          new notifications(options.t("panel"), {
            body: options.t("timeExpired"),
            tag: `paper-reader-${paperId}-${timer.memoPromptSeq}`,
          })
        } catch {
          // The in-panel memo notice remains available if browser notification construction fails.
        }
      }
      return true
    },
    reset() {
      seen.clear()
    },
  }
}

export type ExpiryNotifier = ReturnType<typeof createExpiryNotifier>
