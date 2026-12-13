import { fail } from "../errors"
import type { TranslationRoute } from "./llm"

/**
 * Translation route: explicit provider+model override when both are set,
 * otherwise the user's current default model. Half an override is invalid.
 */
export function resolveTranslationRoute(
  provider: string,
  model: string,
  currentSelection: () => { readonly provider: string; readonly model: string },
): TranslationRoute {
  const overrideProvider = provider.trim()
  const overrideModel = model.trim()
  if (overrideProvider !== "" && overrideModel !== "") {
    return { provider: overrideProvider, model: overrideModel }
  }
  if (overrideProvider !== "" || overrideModel !== "") {
    fail(
      "translation_unavailable",
      "Set both the translation provider and model in the Paper reader settings, or leave both empty.",
    )
  }
  let selection: { readonly provider: string; readonly model: string }
  try {
    selection = currentSelection()
  } catch (error) {
    fail(
      "translation_unavailable",
      `No default model is available: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  if (selection.provider.trim() === "" || selection.model.trim() === "") {
    fail("translation_unavailable", "No default model is selected in DeepSeek Harness.")
  }
  return { provider: selection.provider, model: selection.model }
}
