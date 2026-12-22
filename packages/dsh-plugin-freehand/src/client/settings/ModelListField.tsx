import {
  Button,
  IconCloseOutlineRegular,
  IconPlusOutlineRegular,
  Menu,
  type MenuEntry,
  Tag,
} from "@deepseek-ai/dsh-client-ui-primitives/client"
import { useState } from "react"
import { addableModels, type CatalogState, listedModels, type ModelChoice } from "./catalog"
import { draftOf } from "./codecs"
import { controlId, fieldLabel, problemText } from "./copy"
import { FieldFrame } from "./FieldFrame"
import type { FieldControlProps } from "./field-props"

export interface ModelListFieldProps extends FieldControlProps {
  readonly catalog: CatalogState
  readonly retryCatalog: () => void
}

export function ModelListField(props: ModelListFieldProps) {
  const { t, id, view, catalog } = props
  const [open, setOpen] = useState(false)
  const routes = draftOf(view.draft, "modelList").models
  const providers = catalog.status === "ready" ? catalog.providers : []
  const rows = listedModels(routes, providers)
  const addable = addableModels(routes, providers)
  const listId = controlId(id)
  const problemId = `${listId}-problem`
  const items: MenuEntry[] = addable.flatMap((group) => [
    { type: "label" as const, id: `provider:${group.provider}`, text: group.providerName },
    ...group.models.map((model) => ({ id: model.key, label: model.modelName })),
  ])
  const add = (key: string): void => {
    setOpen(false)
    const choice = addable.flatMap((group) => group.models).find((model) => model.key === key)
    if (choice === undefined) return
    props.edit(id, {
      kind: "modelList",
      models: [...routes, { provider: choice.provider, model: choice.model }],
    })
  }
  const remove = (choice: ModelChoice): void => {
    props.edit(id, {
      kind: "modelList",
      models: routes.filter(
        (route) => route.provider !== choice.provider || route.model !== choice.model,
      ),
    })
  }
  return (
    <FieldFrame
      t={t}
      label={<span id={`${listId}-label`}>{fieldLabel(t, id)}</span>}
      problem={view.problem === undefined ? undefined : problemText(t, view.problem)}
      problemId={problemId}
      overridden={view.overridden}
      disabled={props.disabled}
      onReset={() => props.reset(id)}
      layout="block"
      control={
        <ul className="fh-set-models" id={listId} aria-labelledby={`${listId}-label`}>
          {rows.map((row) => (
            <li key={row.key} className="fh-set-model">
              <span className="fh-set-model-text">
                <span className="fh-set-model-name">{row.modelName}</span>
                <span className="fh-set-model-route">
                  {`${row.providerName} · ${row.provider}/${row.model}`}
                </span>
              </span>
              {catalog.status === "ready" && !row.offered ? (
                <Tag tone="warning">{t("settings.modelMissing")}</Tag>
              ) : null}
              <button
                type="button"
                className="fh-set-icon-button"
                aria-label={t("settings.removeModel", { model: row.modelName })}
                title={t("settings.removeModel", { model: row.modelName })}
                disabled={props.disabled}
                onClick={() => remove(row)}
              >
                <IconCloseOutlineRegular size={14} />
              </button>
            </li>
          ))}
        </ul>
      }
    >
      <div className="fh-set-model-actions">
        <Menu
          portal
          align="start"
          autoFocus
          maxVisibleRows={10}
          open={open && items.length > 0}
          onClose={() => setOpen(false)}
          items={items}
          onSelect={add}
          anchor={
            <Button
              variant="outline"
              size="sm"
              icon={<IconPlusOutlineRegular size={14} />}
              disabled={props.disabled || items.length === 0}
              aria-haspopup="menu"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              {t("settings.addModel")}
            </Button>
          }
        />
        {catalog.status === "loading" ? (
          <span className="fh-set-status" role="status">
            {t("settings.modelsLoading")}
          </span>
        ) : null}
        {catalog.status === "failed" ? (
          <span className="fh-set-catalog-error" role="alert">
            <span>{t("settings.modelsFailed", { message: catalog.message })}</span>
            <button type="button" className="fh-set-link" onClick={props.retryCatalog}>
              {t("settings.retry")}
            </button>
          </span>
        ) : null}
      </div>
    </FieldFrame>
  )
}
