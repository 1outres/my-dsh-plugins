const REMOVED = [
  "OPENAI_API_KEY",
  "CODEX_API_KEY",
  "CODEX_ACCESS_TOKEN",
  "OPENAI_BASE_URL",
  "OPENAI_API_BASE",
  "CODEX_AUTHAPI_BASE_URL",
  "CODEX_REFRESH_TOKEN_URL_OVERRIDE",
  "CODEX_REVOKE_TOKEN_URL_OVERRIDE",
  "CODEX_APP_SERVER_LOGIN_CLIENT_ID",
  "OPENAI_ORG_ID",
  "OPENAI_PROJECT_ID",
  "AZURE_OPENAI_API_KEY",
  "OPENAI_FEDERATION_RULE_ID",
  "OPENAI_IDENTITY_TOKEN_FILE",
  "OPENAI_IDENTITY_TOKEN_SOURCE",
  "OPENAI_SPIFFE_AUDIENCE",
  "OPENAI_SPIFFE_ID",
  "OPENAI_WORKLOAD_IDENTITY_CONTEXT",
  "CODEX_OSS_BASE_URL",
  "CODEX_OSS_PORT",
  "CHATGPT_BASE_URL",
] as const

const REMOVED_PREFIXES = ["OPENAI_", "CODEX_", "CHATGPT_", "AZURE_OPENAI_"] as const

export function codexChildEnvironment(
  codexHome: string,
  processEnv: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { CODEX_HOME: codexHome }
  for (const name of REMOVED) env[name] = undefined
  for (const name of Object.keys(processEnv)) {
    if (name === "CODEX_HOME") continue
    if (REMOVED_PREFIXES.some((prefix) => name.startsWith(prefix))) env[name] = undefined
  }
  return env
}
