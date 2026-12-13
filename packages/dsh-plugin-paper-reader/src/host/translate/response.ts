/** A model response that violates the sentence-id contract. */
export class TranslationResponseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "TranslationResponseError"
  }
}

/** Strip exactly one surrounding JSON code fence, if present. */
export function stripJsonFence(text: string): string {
  const trimmed = text.trim()
  const fenced = /^```(?:json|JSON)?[ \t]*\n([\s\S]*?)\n?```$/u.exec(trimmed)
  return fenced?.[1]?.trim() ?? trimmed
}

/**
 * Parse `[{"id","ja"}]` and require exactly the requested id set: no missing,
 * duplicate, or extra ids and nonblank strings. Never aligns by array index.
 */
export function parseTranslationResponse(
  text: string,
  ids: readonly string[],
): ReadonlyMap<string, string> {
  let parsed: unknown
  try {
    parsed = JSON.parse(stripJsonFence(text))
  } catch {
    throw new TranslationResponseError("The translation response is not a JSON array.")
  }
  if (!Array.isArray(parsed)) {
    throw new TranslationResponseError("The translation response is not a JSON array.")
  }
  const expected = new Set(ids)
  const result = new Map<string, string>()
  for (const item of parsed) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new TranslationResponseError("A translation item is not an object.")
    }
    const { id, ja } = item as { id?: unknown; ja?: unknown }
    if (typeof id !== "string" || !expected.has(id)) {
      throw new TranslationResponseError("The translation response contains an unknown id.")
    }
    if (result.has(id)) {
      throw new TranslationResponseError("The translation response repeats an id.")
    }
    if (typeof ja !== "string" || ja.trim() === "") {
      throw new TranslationResponseError("The translation response has a blank translation.")
    }
    result.set(id, ja.trim())
  }
  if (result.size !== expected.size) {
    throw new TranslationResponseError("The translation response is missing ids.")
  }
  return result
}

/** Parse `[{"id","bucket"}]` heading classifications with the same strict id-set rule. */
export function parseClassificationResponse<Bucket extends string>(
  text: string,
  ids: readonly string[],
  buckets: readonly Bucket[],
): Readonly<Record<string, Bucket>> {
  let parsed: unknown
  try {
    parsed = JSON.parse(stripJsonFence(text))
  } catch {
    throw new TranslationResponseError("The classification response is not JSON.")
  }
  if (!Array.isArray(parsed)) throw new TranslationResponseError("Classification is not an array.")
  const expected = new Set(ids)
  const result: Record<string, Bucket> = {}
  for (const item of parsed) {
    const { id, bucket } = (item ?? {}) as { id?: unknown; bucket?: unknown }
    if (typeof id !== "string" || !expected.has(id) || id in result) {
      throw new TranslationResponseError("Classification ids do not match.")
    }
    if (typeof bucket !== "string" || !buckets.includes(bucket as Bucket)) {
      throw new TranslationResponseError("Classification bucket is invalid.")
    }
    result[id] = bucket as Bucket
  }
  if (Object.keys(result).length !== expected.size) {
    throw new TranslationResponseError("Classification ids do not match.")
  }
  return result
}
