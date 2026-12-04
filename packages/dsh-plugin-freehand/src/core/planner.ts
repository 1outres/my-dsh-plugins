import type { FileBlock, ImageBlock } from "@deepseek-ai/dsh-llm"
import { writtenItem } from "./transcript"
import type {
  EditedBlock,
  EditedItem,
  EditOperation,
  EditPlan,
  EditPlanResult,
  SurfaceNode,
  ToolResultContentBlock,
  TranscriptItem,
  UserContentBlock,
} from "./types"

class EditRejection extends Error {}

interface Entry {
  node: SurfaceNode
  item: TranscriptItem
  index: number
  surfaceIndex: number
}

interface Kept {
  entry: Entry
  edited: EditedItem
}

interface Added {
  item: EditedItem
  position: number
}

interface Gap {
  removed: Entry[]
  added: Added[]
  before: Kept | null
  after: Kept | null
  last: boolean
}

interface Layout {
  kept: Kept[]
  gaps: Gap[]
}

interface UserRange {
  start: number
  end: number
  item: EditedItem
  label: string
}

interface Attachments {
  images: ReadonlyMap<string, ImageBlock>
  files: ReadonlyMap<string, FileBlock>
}

export function planEdit(
  nodes: readonly SurfaceNode[],
  edited: readonly EditedItem[],
): EditPlanResult {
  try {
    return { ok: true, plan: buildPlan(nodes, edited) }
  } catch (error) {
    if (error instanceof EditRejection) return { ok: false, reason: error.message }
    throw error
  }
}

function buildPlan(nodes: readonly SurfaceNode[], edited: readonly EditedItem[]): EditPlan {
  const entries = visibleEntries(nodes)
  const layout = matchItems(entries, edited)
  const attachments = collectAttachments(nodes)
  for (const gap of layout.gaps) gap.added.forEach(checkNewItem)
  layout.kept.forEach(checkKeptItem)
  for (const gap of layout.gaps) gap.removed.forEach(checkRemovable)
  const ranges = userRanges(layout)
  const replacements: { order: number; operation: EditOperation }[] = []
  for (const range of ranges) {
    const shadowed = checkRange(nodes, entries, range)
    replacements.push({
      order: range.start,
      operation: {
        kind: "replace-user",
        startSeq: shadowed[0]?.seq as number,
        endSeq: shadowed.at(-1)?.seq as number,
        shadowedSeqs: shadowed.map((node) => node.seq),
        content: userContent(range.item, range.label, attachments),
      },
    })
  }
  for (const kept of layout.kept) {
    if (kept.edited.role !== "tool" || sameJson(kept.edited.content, kept.entry.item.content)) {
      continue
    }
    replacements.push({
      order: kept.entry.index,
      operation: {
        kind: "replace-tool-result",
        seq: kept.entry.node.seq,
        content: toolContent(kept.edited, labelOf(kept), attachments),
      },
    })
  }
  replacements.sort((left, right) => left.order - right.order)
  const appends: EditOperation[] = appendedItems(layout).map((added) => ({
    kind: "append-user",
    content: userContent(added.item, labelOf(added), attachments),
  }))
  return {
    operations: [...replacements.map((replacement) => replacement.operation), ...appends],
    counts: { before: entries.length, after: edited.length },
  }
}

function visibleEntries(nodes: readonly SurfaceNode[]): Entry[] {
  const entries: Entry[] = []
  nodes.forEach((node, surfaceIndex) => {
    const item = writtenItem(node)
    if (item !== null) entries.push({ node, item, index: entries.length, surfaceIndex })
  })
  return entries
}

function matchItems(entries: readonly Entry[], edited: readonly EditedItem[]): Layout {
  const byId = new Map(entries.map((entry) => [entry.item.id, entry]))
  const seen = new Set<string>()
  const kept: Kept[] = []
  const gaps: Gap[] = []
  let added: Added[] = []
  let next = 0
  edited.forEach((item, offset) => {
    if (item.id === null) {
      added.push({ item, position: offset + 1 })
      return
    }
    const entry = byId.get(item.id)
    if (entry === undefined) {
      throw new EditRejection(`item ${item.id} is not in the transcript; a new item has no id`)
    }
    if (seen.has(item.id)) throw new EditRejection(`item ${item.id} appears more than once`)
    seen.add(item.id)
    if (entry.index < next) {
      throw new EditRejection(
        `item ${item.id} is out of order; keep the items in their original order`,
      )
    }
    if (entry.item.role !== item.role) {
      throw new EditRejection(`item ${item.id} must keep its role ${entry.item.role}`)
    }
    const current: Kept = { entry, edited: item }
    gaps.push({
      removed: entries.slice(next, entry.index),
      added,
      before: kept.at(-1) ?? null,
      after: current,
      last: false,
    })
    kept.push(current)
    added = []
    next = entry.index + 1
  })
  gaps.push({
    removed: entries.slice(next),
    added,
    before: kept.at(-1) ?? null,
    after: null,
    last: true,
  })
  return { kept, gaps }
}

function checkNewItem(added: Added): void {
  const label = labelOf(added)
  if (added.item.role !== "user") throw new EditRejection(`${label} must have role user`)
  if (!added.item.content.every((block) => block.type === "text" || block.type === "image")) {
    throw new EditRejection(`${label} can only hold text and image blocks`)
  }
}

function checkKeptItem(kept: Kept): void {
  const { entry, edited } = kept
  const label = labelOf(kept)
  if (entry.item.role === "assistant" && !sameJson(edited, entry.item)) {
    throw new EditRejection(`${label} is an assistant item; keep it as it is or remove it`)
  }
  if (entry.item.role === "developer" && !sameJson(edited, entry.item)) {
    throw new EditRejection(`${label} is a developer item; keep it as it is`)
  }
  if (entry.item.role === "tool" && edited.role === "tool") {
    if (edited.toolCallId !== entry.item.toolCallId) {
      throw new EditRejection(`${label} must keep its toolCallId ${entry.item.toolCallId}`)
    }
  }
}

function checkRemovable(entry: Entry): void {
  if (entry.item.role === "developer") {
    throw new EditRejection(`item ${entry.item.id} is a developer item; keep it as it is`)
  }
}

function userRanges(layout: Layout): UserRange[] {
  const absorbed = new Map<Kept, Entry[]>()
  const ranges: UserRange[] = []
  for (const gap of layout.gaps) {
    if (gap.removed.length === 0) {
      const first = gap.added[0]
      if (first !== undefined && !gap.last) {
        throw new EditRejection(
          `${labelOf(first)} is between kept items; a new item can only take the place of removed items or go at the end`,
        )
      }
      continue
    }
    if (gap.added.length > 1) {
      const positions = joinWords(gap.added.map((added) => String(added.position)))
      throw new EditRejection(
        `the new items at positions ${positions} take the place of ${runLabel(gap.removed)}; use one new item there`,
      )
    }
    const replacement = gap.added[0]
    if (replacement !== undefined) {
      ranges.push({
        start: gap.removed[0]?.index as number,
        end: gap.removed.at(-1)?.index as number,
        item: replacement.item,
        label: labelOf(replacement),
      })
      continue
    }
    const anchor = [gap.before, gap.after].find((kept) => kept?.entry.item.role === "user")
    if (anchor === undefined || anchor === null) throw new EditRejection(unplacedRun(gap.removed))
    absorbed.set(anchor, [...(absorbed.get(anchor) ?? []), ...gap.removed])
  }
  for (const kept of layout.kept) {
    if (kept.entry.item.role !== "user") continue
    const extra = absorbed.get(kept)
    if (extra === undefined && sameJson(kept.edited.content, kept.entry.item.content)) continue
    const indexes = [kept.entry.index, ...(extra ?? []).map((entry) => entry.index)]
    ranges.push({
      start: Math.min(...indexes),
      end: Math.max(...indexes),
      item: kept.edited,
      label: labelOf(kept),
    })
  }
  return ranges.sort((left, right) => left.start - right.start)
}

function appendedItems(layout: Layout): Added[] {
  const tail = layout.gaps.at(-1)
  return tail === undefined || tail.removed.length > 0 ? [] : tail.added
}

function checkRange(
  nodes: readonly SurfaceNode[],
  entries: readonly Entry[],
  range: UserRange,
): SurfaceNode[] {
  const first = entries[range.start] as Entry
  const last = entries[range.end] as Entry
  const shadowed = nodes.slice(first.surfaceIndex, last.surfaceIndex + 1)
  const label = runLabel([first, last])
  if (shadowed.some((node) => node.kind === "system")) {
    throw new EditRejection(`${label} cannot be replaced because a system message lies inside them`)
  }
  const calls = new Map<string, number>()
  const results = new Map<string, number>()
  for (const node of shadowed) {
    if (node.kind === "assistant") {
      for (const block of node.message.content) {
        if (block.type === "tool-call") calls.set(String(block.id), node.seq)
      }
    }
    if (node.kind === "tool") results.set(String(node.message.toolCallId), node.seq)
  }
  for (const [id, seq] of calls) {
    if (results.has(id)) continue
    const result = resultSeq(nodes, id)
    if (result === null) {
      throw new EditRejection(`item ${seq} holds the tool call ${id} that is running now; keep it`)
    }
    throw new EditRejection(splitPair(id, seq, result))
  }
  for (const [id, seq] of results) {
    if (!calls.has(id)) throw new EditRejection(splitPair(id, callSeq(nodes, id), seq))
  }
  return shadowed
}

function resultSeq(nodes: readonly SurfaceNode[], id: string): number | null {
  const node = nodes.find((candidate) => {
    return candidate.kind === "tool" && String(candidate.message.toolCallId) === id
  })
  return node === undefined ? null : node.seq
}

function callSeq(nodes: readonly SurfaceNode[], id: string): number {
  const node = nodes.find((candidate) => {
    return (
      candidate.kind === "assistant" &&
      candidate.message.content.some(
        (block) => block.type === "tool-call" && String(block.id) === id,
      )
    )
  })
  if (node === undefined)
    throw new Error(`the surface holds a result of tool call ${id} without its call`)
  return node.seq
}

function splitPair(id: string, call: number, result: number): string {
  return `the tool call ${id} (item ${call}) and its result (item ${result}) must be removed together`
}

function collectAttachments(nodes: readonly SurfaceNode[]): Attachments {
  const images = new Map<string, ImageBlock>()
  const files = new Map<string, FileBlock>()
  for (const node of nodes) {
    for (const block of node.message.content) {
      if (block.type === "image" && !images.has(String(block.attachment.attachmentId))) {
        images.set(String(block.attachment.attachmentId), block)
      }
      if (block.type === "file" && !files.has(String(block.attachment.attachmentId))) {
        files.set(String(block.attachment.attachmentId), block)
      }
    }
  }
  return { images, files }
}

function userContent(
  item: EditedItem,
  label: string,
  attachments: Attachments,
): UserContentBlock[] {
  if (item.content.length === 0) throw new EditRejection(`${label} must not be empty`)
  return item.content.map((block) => {
    if (block.type === "image" && "path" in block) return imageFromPath(block.path, label)
    return knownBlock(block, label, attachments)
  })
}

function toolContent(
  item: EditedItem,
  label: string,
  attachments: Attachments,
): ToolResultContentBlock[] {
  if (item.content.length === 0) throw new EditRejection(`${label} must not be empty`)
  return item.content.map((block) => {
    if (block.type === "image" && "path" in block) {
      throw new EditRejection(`${label}: put a new image in a user item, not in a tool result`)
    }
    return knownBlock(block, label, attachments)
  })
}

function knownBlock(
  block: EditedBlock,
  label: string,
  attachments: Attachments,
): ToolResultContentBlock {
  switch (block.type) {
    case "text":
      return { type: "text", text: block.text }
    case "image": {
      const ref = "ref" in block ? block.ref : ""
      const image = attachments.images.get(ref)
      if (image === undefined) {
        throw new EditRejection(
          `${label}: image ref "${ref}" is not known; give a new image by its "path"`,
        )
      }
      return image
    }
    case "file": {
      const known = attachments.files.get(block.ref)
      if (known === undefined)
        throw new EditRejection(`${label}: file ref "${block.ref}" is not known`)
      return known
    }
    default:
      throw new EditRejection(`${label} can only hold text, image and file blocks`)
  }
}

function imageFromPath(path: string, label: string): UserContentBlock {
  if (!path.startsWith("/")) {
    throw new EditRejection(`${label}: image path "${path}" must be absolute`)
  }
  return { type: "image-from-path", path }
}

function labelOf(subject: Added | Kept): string {
  return "position" in subject
    ? `the new item at position ${subject.position}`
    : `item ${subject.entry.item.id}`
}

function runLabel(run: readonly Entry[]): string {
  const first = run[0]?.item.id
  const last = run.at(-1)?.item.id
  return first === last ? `item ${first}` : `items ${first}-${last}`
}

function unplacedRun(run: readonly Entry[]): string {
  const label = runLabel(run)
  return run.length === 1
    ? `the removed ${label} needs a kept user item next to it or one new user item in its place`
    : `the removed ${label} need a kept user item next to them or one new user item in their place`
}

function joinWords(words: readonly string[]): string {
  return words.length <= 1 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`
}

function sameJson(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) => sameJson(value, right[index]))
    )
  }
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) {
    return false
  }
  const leftRecord = left as Record<string, unknown>
  const rightRecord = right as Record<string, unknown>
  const keys = Object.keys(leftRecord)
  return (
    keys.length === Object.keys(rightRecord).length &&
    keys.every(
      (key) => Object.hasOwn(rightRecord, key) && sameJson(leftRecord[key], rightRecord[key]),
    )
  )
}
