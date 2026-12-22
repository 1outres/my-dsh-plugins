import type { Translate } from "../types"
import type { Draft } from "./codecs"
import type { FieldId } from "./fields"
import type { FieldView } from "./form-state"

export interface FieldControlProps {
  readonly t: Translate
  readonly id: FieldId
  readonly view: FieldView
  readonly disabled: boolean
  readonly edit: (id: FieldId, draft: Draft) => void
  readonly reset: (id: FieldId) => void
}
