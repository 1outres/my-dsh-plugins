import type { AudioLang } from "../../shared/audio"

/** Numeric citation markers such as [12], [3, 5], [3–7]. */
const NUMERIC_CITATION = /\s*\[\s*\d+(?:\s*[-–—,;]\s*\d+)*\s*\]/gu
/** Bracketed author-year citations such as [Wu et al. 2012; Rubinstein 2014]. */
const BRACKET_AUTHOR_YEAR = /\s*\[[A-Z][^[\]]{0,200}?\b(?:19|20)\d{2}[a-z]?\]/gu
/** Parenthesised author-year citations such as (Vaswani et al., 2017; Bahdanau et al., 2014). */
const PAREN_AUTHOR_YEAR =
  /\s*[(（](?:see |e\.g\.,? |cf\. |i\.e\.,? )?[A-Z][^()（）]{0,200}?\b(?:19|20)\d{2}[a-z]?[)）]/gu
const INLINE_MATH = /\s*(?:\$[^$]{1,300}\$|\\\([^)]{1,300}\\\))/gu
const NOTE_MARKS = /[∗*†‡§¶]+/gu
/** The parenthesised English of a 訳語（English） pair, written right after Japanese text. */
const JA_GLOSS = /(\P{ASCII})\s*[（(]\s*[A-Za-z][A-Za-z \-'’/.&,]*[）)]/gu

function tidy(text: string): string {
  return text
    .replace(/\s+/gu, " ")
    .replace(/\s+([,.;:!?、。，．）)])/gu, "$1")
    .replace(/([（(])\s+/gu, "$1")
    .replace(/[（(]\s*[）)]/gu, "")
    .trim()
}

/**
 * The text spoken for one sentence. It only removes what a listener should not
 * hear (citation markers, inline math, note marks, the English gloss of a
 * translated term); it never rewrites the wording. Null means nothing to say.
 */
export function speechText(text: string | null, lang: AudioLang): string | null {
  if (text === null) return null
  let value = text
    .replace(NUMERIC_CITATION, "")
    .replace(BRACKET_AUTHOR_YEAR, "")
    .replace(PAREN_AUTHOR_YEAR, "")
    .replace(INLINE_MATH, "")
    .replace(NOTE_MARKS, "")
  if (lang === "ja") value = value.replace(JA_GLOSS, "$1")
  value = tidy(value)
  const speakable =
    lang === "en"
      ? /[A-Za-z0-9]/u
      : /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}A-Za-z0-9]/u
  return speakable.test(value) ? value : null
}
