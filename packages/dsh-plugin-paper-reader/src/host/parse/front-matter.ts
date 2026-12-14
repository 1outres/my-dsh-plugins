/** Headings of matter that is about the paper, not part of its argument. */
const DROPPED_HEADING =
  /^(?:\d+(?:\.\d+)*\.?\s*)?(?:ccs concepts|keywords|key words|index terms|general terms|acm reference format|acknowledge?ments?|author contributions?|funding|conflicts? of interest|competing interests|data availability|artifact availability|ethics statement)\b/iu

const ABSTRACT_HEADING = /^(?:\d+\.?\s*)?abstract\b/iu

/** Paragraphs that are publishing boilerplate, wherever they appear. */
const BOILERPLATE = [
  /^permission to make digital or hard copies/iu,
  /^acm reference format/iu,
  /^©|\bcopyright\s+(?:©\s*)?\d{4}/iu,
  /^(?:publication rights|this work is licensed under)/iu,
  /\bisbn\b[\s\d-]{8,}|\bissn\b/iu,
  /^https?:\/\/doi\.org\/\S+$/iu,
  /^\s*[∗*†‡§¶]+\s*$/u,
  /^(?:\*|∗|†)?\s*(?:corresponding author|equal contribution|these authors contributed equally)/iu,
  /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/u,
]

/** A short line naming a venue: "HotNets ’26, November 16-17, 2026, Salt Lake City, UT, USA". */
const VENUE =
  /^(?:proceedings of |in )?[A-Z][\w-]*\s*(?:’|')\d{2}\b.{0,120}\b(?:19|20)\d{2}\b|^[\w\s’',.-]{0,80}\b(?:conference|symposium|workshop)\b.{0,80}\b(?:19|20)\d{2}\b/u

/** An affiliation line: an institution, optionally with a city and country. */
const AFFILIATION =
  /\b(?:university|universität|université|universidad|institute|institut|college|school of|department|laborator(?:y|ies)|lab\b|research|academy|inc\.|corporation|corp\.|ltd\.?|gmbh|google|microsoft|meta|nvidia|amazon|alibaba|tencent|bytedance|deepmind|kaist|eth zürich|epfl|mit\b)/iu

/** A section holding only authors' affiliations and addresses (no prose). */
export function isAffiliationText(text: string): boolean {
  const trimmed = text.trim()
  if (trimmed.length > 200) return false
  return AFFILIATION.test(trimmed) || /^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/u.test(trimmed)
}

export function isBoilerplate(text: string): boolean {
  const trimmed = text.trim()
  if (BOILERPLATE.some((pattern) => pattern.test(trimmed))) return true
  return trimmed.length <= 160 && VENUE.test(trimmed)
}

/** A heading that is not a section of the paper: untitled, or a name rather than a numbered/known section. */
function isFrontMatterHeading(heading: string): boolean {
  const trimmed = heading.trim()
  if (/^\(untitled\)$/u.test(trimmed)) return true
  return !/^(?:\d+(?:\.\d+)*\.?|[IVX]{1,5}\.|[A-Z]\.)\s|^(?:introduction|background|motivation|overview|related work|preliminaries)\b/iu.test(
    trimmed,
  )
}

export function isDroppedHeading(heading: string): boolean {
  return DROPPED_HEADING.test(heading.trim())
}

interface Section<Block> {
  readonly heading: string
  blocks: Block[]
}

/**
 * Remove matter around the paper's content: everything before the Abstract
 * (author names, affiliations, emails), CCS concepts, keywords, reference
 * format, acknowledgments, and publishing boilerplate paragraphs.
 * `textOf` reads a block's text; blocks without text (figures, equations) stay.
 */
export function dropFrontMatter<Block, S extends Section<Block>>(
  sections: readonly S[],
  textOf: (block: Block) => string | null,
): S[] {
  const abstractAt = sections.findIndex((section) => ABSTRACT_HEADING.test(section.heading.trim()))
  return (
    sections
      // Before the Abstract only unnumbered matter is dropped: author names, affiliations, notes.
      .filter(
        (section, index) =>
          !(abstractAt > 0 && index < abstractAt && isFrontMatterHeading(section.heading)),
      )
      .filter((section) => !isDroppedHeading(section.heading))
      // An author's name heading over an affiliation, wherever the layout put it.
      .filter((section) => {
        const texts = section.blocks.map(textOf).filter((text): text is string => text !== null)
        return !(texts.length > 0 && texts.length <= 3 && texts.every(isAffiliationText))
      })
      .map((section) => {
        section.blocks = section.blocks.filter((block) => {
          const text = textOf(block)
          return text === null || !isBoilerplate(text)
        })
        return section
      })
      .filter(
        (section, index) =>
          section.blocks.length > 0 || index > 0 || !/^\(untitled\)$/u.test(section.heading),
      )
  )
}
