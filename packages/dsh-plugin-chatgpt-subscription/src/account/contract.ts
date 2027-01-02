export const ACCOUNT_SERVICE = "chatgptSubscriptionAccount"

export interface ChatGPTSubscriptionAccount {
  currentEmail(): Promise<string | null>
  subscribe(listener: (email: string | null) => void): () => void
  onAnswerEnded(listener: () => void): () => void
}
