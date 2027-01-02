export const FAST_MODE_PACKAGE = "@loutres/dsh-plugin-chatgpt-subscription"
export const FAST_MODE_SERVICE = "chatgptSubscriptionFastMode"

export interface FastModeStatus {
  supported: boolean
  enabled: boolean
}

export interface FastModeRemoteApi {
  status(sessionId: string, model: string): Promise<FastModeStatus>
  setEnabled(sessionId: string, enabled: boolean): Promise<boolean>
}
