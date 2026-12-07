import { randomBytes } from 'node:crypto'

export const VERSION = '0.1.8'
export const OFFICIAL = 'https://ilinkai.weixin.qq.com'
export const CDN = 'https://novac2c.cdn.weixin.qq.com/c2c/'
export class WechatError extends Error {
  constructor(readonly code: string) {
    super(`WeChat ${code}`)
    this.name = 'WechatError'
  }
}
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new WechatError('FORMAT')
  return value as Record<string, unknown>
}
export function text(value: unknown, max = 8192): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > max ||
    [...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
  )
    throw new WechatError('FORMAT')
  return value
}
export function apiOrigin(value: unknown): string {
  const url = new URL(text(value, 2048))
  if (
    url.protocol !== 'https:' ||
    !url.hostname.endsWith('.weixin.qq.com') ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  )
    throw new WechatError('ORIGIN')
  return url.origin
}
export type Account = { botToken: string; botId: string; userId: string; baseUrl: string }
export function account(input: unknown): Account {
  const data = object(input)
  if (Object.keys(data).some((key) => !['botToken', 'botId', 'userId', 'baseUrl'].includes(key)))
    throw new WechatError('CREDENTIAL')
  return {
    botToken: text(data.botToken),
    botId: text(data.botId, 256),
    userId: text(data.userId, 256),
    baseUrl: apiOrigin(data.baseUrl),
  }
}
export function credential(value: string | undefined): Account {
  try {
    return account(JSON.parse(text(value, 32768)))
  } catch {
    throw new WechatError('CREDENTIAL')
  }
}
export function parseJson(raw: string): Record<string, unknown> {
  return object(
    JSON.parse(raw, (key: string, value: unknown, context?: { source?: string }) => {
      if (
        ['message_id', 'msg_id', 'svr_id', 'seq'].includes(key) &&
        typeof value === 'number' &&
        !Number.isSafeInteger(value)
      ) {
        if (!context?.source || !/^\d+$/.test(context.source)) throw new WechatError('MESSAGE_ID')
        return context.source
      }
      return value
    }),
  )
}
export async function bytes(response: Response, max: number): Promise<Buffer> {
  if (!response.body) throw new WechatError('EMPTY_RESPONSE')
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = []
  let size = 0
  try {
    const length = response.headers.get('content-length')
    if (length && (!/^\d+$/.test(length) || Number(length) > max)) throw new WechatError('LIMIT')
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.length
      if (size > max) throw new WechatError('LIMIT')
      chunks.push(part.value)
    }
    return Buffer.concat(chunks)
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
export type Fetch = typeof globalThis.fetch
export class Api {
  constructor(private readonly fetcher: Fetch = globalThis.fetch) {}
  async request(
    base: string,
    path: string,
    signal: AbortSignal,
    body?: Record<string, unknown>,
    token?: string,
    timeoutMs = 20000,
  ) {
    signal.throwIfAborted()
    if (!/^ilink\/bot\/[a-z_/?=0-9%&.-]+$/i.test(path)) throw new WechatError('PATH')
    const headers: Record<string, string> = { 'iLink-App-Id': 'bot', 'iLink-App-ClientVersion': '258' }
    if (body !== undefined)
      Object.assign(headers, {
        'Content-Type': 'application/json',
        AuthorizationType: 'ilink_bot_token',
        'X-WECHAT-UIN': Buffer.from(String(randomBytes(4).readUInt32BE())).toString('base64'),
        ...(token ? { Authorization: `Bearer ${text(token)}` } : {}),
      })
    let response: Response
    try {
      response = await this.fetcher(`${apiOrigin(base)}/${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers,
        redirect: 'manual',
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      })
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel()
        throw new WechatError('REDIRECT')
      }
      if (!response.ok) {
        await response.body?.cancel()
        throw new WechatError(`HTTP_${response.status}`)
      }
      const result = parseJson((await bytes(response, 1024 * 1024)).toString('utf8'))
      if (result.ret === -14 || result.errcode === -14) throw new WechatError('AUTH_EXPIRED')
      for (const key of ['ret', 'errcode'])
        if (result[key] !== undefined && result[key] !== 0) throw new WechatError('API')
      signal.throwIfAborted()
      return result
    } catch (error) {
      if (signal.aborted) throw new WechatError('CANCELLED')
      if (error instanceof WechatError) throw error
      if (error instanceof Error && error.name === 'TimeoutError') throw new WechatError('TIMEOUT')
      throw new WechatError('NETWORK_OR_FORMAT')
    }
  }
}
export const baseInfo = { channel_version: VERSION, bot_agent: `AgnesHarness/${VERSION}` }
