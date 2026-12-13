import { type ChangeEvent, type FormEvent, useState } from "react"
import {
  MAX_PDF_UPLOAD_BYTES,
  type OpenPaperInput,
  type PaperCandidate,
  type PaperId,
} from "../shared/model"
import type { PaperReaderBridge } from "./bridge"
import type { Translate } from "./types"

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  let binary = ""
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}

export function OpenPaperForm(props: {
  readonly bridge: PaperReaderBridge
  readonly onOpened: (paperId: PaperId) => void
  readonly t: Translate
}) {
  const { bridge, t } = props
  const [path, setPath] = useState("")
  const [url, setUrl] = useState("")
  const [query, setQuery] = useState("")
  const [candidates, setCandidates] = useState<readonly PaperCandidate[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const open = async (input: OpenPaperInput, action: string): Promise<void> => {
    setBusy(action)
    setError(null)
    const result = await bridge.open(input)
    setBusy(null)
    if (result.status === "ok") props.onOpened(result.value.id)
    else
      setError(
        result.error.code === "paywalled"
          ? t("paywall")
          : t("openFailed", { message: result.error.message }),
      )
  }
  const submitPath = (event: FormEvent): void => {
    event.preventDefault()
    if (path.trim()) void open({ kind: "path", path: path.trim() }, "path")
  }
  const submitUrl = (event: FormEvent): void => {
    event.preventDefault()
    if (url.trim()) void open({ kind: "url", url: url.trim() }, "url")
  }
  const search = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (!query.trim()) return
    setBusy("search")
    setError(null)
    const result = await bridge.search(query.trim(), 5)
    setBusy(null)
    if (result.status === "ok") setCandidates(result.value)
    else setError(t("searchFailed", { message: result.error.message }))
  }
  const upload = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (file === undefined) return
    if (file.size > MAX_PDF_UPLOAD_BYTES) {
      setError(t("uploadTooLarge"))
      return
    }
    setBusy("upload")
    setError(null)
    try {
      const result = await bridge.uploadPdf({
        fileName: file.name,
        dataBase64: arrayBufferToBase64(await file.arrayBuffer()),
      })
      if (result.status === "ok") props.onOpened(result.value.id)
      else setError(t("openFailed", { message: result.error.message }))
    } catch (cause) {
      setError(t("openFailed", { message: cause instanceof Error ? cause.message : String(cause) }))
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="pr-open-form" aria-label={t("openPaperTitle")}>
      <h2>{t("openPaperTitle")}</h2>
      {error !== null && (
        <p className="pr-error" role="alert">
          {error}
        </p>
      )}
      <form onSubmit={submitPath}>
        <label htmlFor="pr-pdf-path">{t("pdfPath")}</label>
        <div className="pr-input-row">
          <input
            id="pr-pdf-path"
            value={path}
            onChange={(event) => setPath(event.target.value)}
            placeholder={t("pdfPathPlaceholder")}
          />
          <button type="submit" className="pr-primary" disabled={busy !== null || !path.trim()}>
            {t("openPdf")}
          </button>
        </div>
      </form>
      <form onSubmit={submitUrl}>
        <label htmlFor="pr-paper-url">URL</label>
        <div className="pr-input-row">
          <input
            id="pr-paper-url"
            type="url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder={t("urlPlaceholder")}
          />
          <button type="submit" className="pr-primary" disabled={busy !== null || !url.trim()}>
            {t("openUrl")}
          </button>
        </div>
      </form>
      <div className="pr-upload">
        <label className="pr-secondary pr-file-label">
          {busy === "upload" ? t("loading") : t("uploadPdf")}
          <input
            type="file"
            accept="application/pdf,.pdf"
            onChange={(event) => void upload(event)}
            disabled={busy !== null}
          />
        </label>
        <small>{t("uploadHint")}</small>
      </div>
      <form onSubmit={(event) => void search(event)}>
        <label htmlFor="pr-paper-search">{t("search")}</label>
        <div className="pr-input-row">
          <input
            id="pr-paper-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("keywordPlaceholder")}
            maxLength={300}
          />
          <button type="submit" className="pr-secondary" disabled={busy !== null || !query.trim()}>
            {busy === "search" ? t("loading") : t("search")}
          </button>
        </div>
      </form>
      {candidates !== null && (
        <div className="pr-candidates">
          {candidates.length === 0 && <p className="pr-muted">{t("noCandidates")}</p>}
          {candidates.map((candidate) => (
            <article key={candidate.url}>
              <h3>{candidate.title || t("untitled")}</h3>
              <p>{candidate.authors.join(", ")}</p>
              <p>
                {[candidate.year ?? "", candidate.venue ?? "", candidate.doi ?? ""]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              <a href={candidate.url} target="_blank" rel="noreferrer">
                {candidate.url}
              </a>
              <button
                type="button"
                className="pr-secondary"
                disabled={busy !== null}
                onClick={() => void open({ kind: "url", url: candidate.url }, candidate.url)}
              >
                {t("chooseCandidate")}
              </button>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}
