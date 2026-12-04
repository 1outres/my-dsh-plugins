import type { ImageAttachmentRef, SaveImageAttachment } from "@deepseek-ai/dsh-attachment"
import type { ImageBlock } from "@deepseek-ai/dsh-llm"
import { imageMediaType } from "../core/image"

export interface ImagePorts {
  readFile(path: string): Promise<Uint8Array>
  save(input: SaveImageAttachment): Promise<ImageAttachmentRef>
  isAttachmentError(error: unknown): boolean
}

export type ImageImport = { ok: true; image: ImageBlock } | { ok: false; reason: string }

export async function importImage(ports: ImagePorts, path: string): Promise<ImageImport> {
  let data: Uint8Array
  try {
    data = await ports.readFile(path)
  } catch (error) {
    if (!isFileError(error)) throw error
    return { ok: false, reason: `image ${path} cannot be read: ${error.message}` }
  }
  const mediaType = imageMediaType(data)
  if (mediaType === null) {
    return { ok: false, reason: `image ${path} is not a PNG, JPEG, GIF or WebP file` }
  }
  try {
    const attachment = await ports.save({ data, mediaType, name: fileName(path) })
    return { ok: true, image: { type: "image", attachment } }
  } catch (error) {
    if (!ports.isAttachmentError(error)) throw error
    return { ok: false, reason: `image ${path} was refused: ${(error as Error).message}` }
  }
}

function isFileError(error: unknown): error is Error & { code: string } {
  return error instanceof Error && typeof (error as { code?: unknown }).code === "string"
}

function fileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1)
}
