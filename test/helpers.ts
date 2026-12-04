import type { Gateway } from '../src/gateway.js'
import type { Media, OutboundFile } from '../src/media.js'
import type { Account } from '../src/wire.js'
export const account: Account = {
  botToken: 'synthetic-token',
  botId: 'bot@im.bot',
  userId: 'owner@im.wechat',
  baseUrl: 'https://ilinkai.weixin.qq.com',
}
export const payload = (items: unknown[] = [{ type: 1, text_item: { text: '你好' } }]) => ({
  message_type: 1,
  message_id: '9007199254740993',
  from_user_id: account.userId,
  to_user_id: account.botId,
  create_time_ms: 1760000000000,
  context_token: 'private-context',
  item_list: items,
})
export const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)
export class FakeGateway implements Gateway {
  ready = false
  handler: ((raw: unknown) => Promise<void>) | undefined
  sent: { user: string; context: string; value: string; id: string }[] = []
  downloaded: Media[] = []
  async start(_account: Account, handler: (raw: unknown) => Promise<void>, signal: AbortSignal) {
    signal.throwIfAborted()
    this.handler = handler
    this.ready = true
  }
  async stop() {
    this.ready = false
  }
  async download(media: Media, _max: number, _signal: AbortSignal) {
    this.downloaded.push(media)
    return { bytes: png, mime: 'image/png', name: 'image.png', sizeBytes: png.length }
  }
  async send(user: string, context: string, value: string, id: string) {
    this.sent.push({ user, context, value, id })
  }
  async sendFile(_user: string, _context: string, _file: OutboundFile, _id: string) {}
  async emit(raw: unknown) {
    await this.handler?.(raw)
  }
}
