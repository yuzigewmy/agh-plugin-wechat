import { createDecipheriv } from 'node:crypto'
import { bytes, CDN, type Fetch, object, text, WechatError } from './wire.js'
export const MAX_BYTES = 20 * 1024 * 1024
export const MAX_ATTACHMENTS = 16
export type Media = { type: number; part: Record<string, unknown> }
export function mediaUrl(part: Record<string, unknown>) {
  const media = object(part.media)
  const url = media.full_url === undefined ? new URL('download', CDN) : new URL(text(media.full_url, 16384))
  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'novac2c.cdn.weixin.qq.com' ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    !url.pathname.startsWith('/c2c/')
  )
    throw new WechatError('MEDIA_ORIGIN')
  if (media.full_url === undefined)
    url.searchParams.set('encrypted_query_param', text(media.encrypt_query_param, 8192))
  return url.href
}
function mediaKey(part: Record<string, unknown>) {
  if (part.aeskey !== undefined) {
    if (typeof part.aeskey !== 'string' || !/^[a-f\d]{32}$/i.test(part.aeskey))
      throw new WechatError('MEDIA_KEY')
    return Buffer.from(part.aeskey, 'hex')
  }
  const raw = object(part.media).aes_key
  if (raw === undefined) return undefined
  const value = text(raw, 128)
  if (!/^[a-z\d+/]+={0,2}$/i.test(value)) throw new WechatError('MEDIA_KEY')
  const decoded = Buffer.from(value, 'base64')
  const key = /^[a-f\d]{32}$/i.test(decoded.toString()) ? Buffer.from(decoded.toString(), 'hex') : decoded
  if (key.length !== 16) throw new WechatError('MEDIA_KEY')
  return key
}
export function imageMime(bytes: Uint8Array) {
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n))
    return 'image/png'
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg'
  if (
    Buffer.from(bytes.subarray(0, 6))
      .toString()
      .match(/^GIF8[79]a$/)
  )
    return 'image/gif'
  if (
    Buffer.from(bytes.subarray(0, 4)).toString() === 'RIFF' &&
    Buffer.from(bytes.subarray(8, 12)).toString() === 'WEBP'
  )
    return 'image/webp'
  return undefined
}
export function safeName(input: unknown, fallback: string) {
  return (
    [...(typeof input === 'string' ? (input.replaceAll('\\', '/').split('/').at(-1) ?? fallback) : fallback)]
      .filter((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127)
      .join('')
      .slice(0, 256)
      .trim() || fallback
  )
}
export async function download(
  media: Media,
  max: number,
  signal: AbortSignal,
  fetcher: Fetch = globalThis.fetch,
) {
  const url = mediaUrl(media.part),
    key = mediaKey(media.part)
  if (!key && media.type !== 2) throw new WechatError('MEDIA_KEY')
  let data: Buffer
  try {
    const response = await fetcher(url, {
      redirect: 'manual',
      signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new WechatError(response.status >= 300 && response.status < 400 ? 'MEDIA_REDIRECT' : 'MEDIA_HTTP')
    }
    const encrypted = await bytes(response, max + 16)
    if (key) {
      const decipher = createDecipheriv('aes-128-ecb', key, null)
      data = Buffer.concat([decipher.update(encrypted), decipher.final()])
    } else data = encrypted
  } catch (error) {
    if (error instanceof WechatError) throw error
    throw new WechatError('MEDIA_DOWNLOAD_OR_DECRYPT')
  }
  signal.throwIfAborted()
  if (data.length > max) throw new WechatError('LIMIT')
  const image = imageMime(data)
  if (media.type === 2 && !image) throw new WechatError('MEDIA_FORMAT')
  const audio =
    media.part.encode_type === 5
      ? ['amr', 'audio/amr']
      : media.part.encode_type === 7
        ? ['mp3', 'audio/mpeg']
        : ['silk', 'audio/silk']
  const mime =
    media.type === 2
      ? image!
      : media.type === 3
        ? audio[1]!
        : media.type === 5
          ? 'video/mp4'
          : 'application/octet-stream'
  const name = safeName(
    media.part.file_name,
    media.type === 2
      ? `image.${image!.split('/')[1]}`
      : media.type === 3
        ? `voice.${audio[0]}`
        : media.type === 5
          ? 'video.mp4'
          : 'attachment.bin',
  )
  return { bytes: data, mime, name, sizeBytes: data.length }
}
