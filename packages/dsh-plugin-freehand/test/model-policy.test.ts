import { describe, expect, it } from "vitest"
import {
  allowedModelList,
  MODEL_POLICY_SERVICE,
  modelAllowed,
  modelNotAllowedMessage,
  policyOf,
} from "../src/core/model-policy"
import { freehandConfig } from "./config-fixture"

const MODELS = [
  { provider: "claude-subscription", model: "claude-opus-5-5" },
  { provider: "claude-subscription", model: "claude-fable-5-2[1m]" },
]

describe("model policy", () => {
  it("allows only an exact provider and model match", () => {
    expect(
      modelAllowed(MODELS, { provider: "claude-subscription", model: "claude-opus-5-5" }),
    ).toBe(true)
    expect(modelAllowed(MODELS, { provider: "other", model: "claude-opus-5-5" })).toBe(false)
    expect(
      modelAllowed(MODELS, { provider: "claude-subscription", model: "claude-opus-5-5[1m]" }),
    ).toBe(false)
    expect(modelAllowed([], { provider: "claude-subscription", model: "claude-opus-5-5" })).toBe(
      false,
    )
  })

  it("lists the allowed models as provider/model", () => {
    expect(allowedModelList(MODELS)).toBe(
      "claude-subscription/claude-opus-5-5, claude-subscription/claude-fable-5-2[1m]",
    )
  })

  it("builds a short message for a blocked subagent", () => {
    expect(
      modelNotAllowedMessage(MODELS, { provider: "orcarouter", model: "deepseek/x" }, "standard"),
    ).toBe(
      'The freehand preset runs only with claude-subscription/claude-opus-5-5, claude-subscription/claude-fable-5-2[1m]. This subagent uses orcarouter/deepseek/x. Start it again with one of these models, or with the "standard" preset.',
    )
  })
})

describe("model policy contract", () => {
  it("takes the allowed models and the preset for other models from the config", () => {
    const config = freehandConfig({ models: MODELS, presetForOtherModels: "chat" })
    expect(policyOf(config)).toEqual({ models: MODELS, presetForOtherModels: "chat" })
  })

  it("serves the policy under its own remote service", () => {
    expect(MODEL_POLICY_SERVICE).toBe("freehandModelPolicy")
  })
})
