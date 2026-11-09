import { createHash } from 'node:crypto'
import type { MessageEvent } from '@agnes/plugin-runtime/channel-contract'
import { MAX_ATTACHMENTS, type Media } from './media.js'
import { type Account, object, text, WechatError } from './wire.js'
export const segment = (value: string) => createHash('sha256').update(value).digest('hex')
/** Only fixed reason codes leave the parser; never include message content or identifiers. */
export function ignoredReason(raw: unknown, account: Account): string | null {
  const message = object(raw)
  if (message.group_id) return 'GROUP_UNSUPPORTED'
  if (message.message_type !== 1) return 'MESSAGE_NOT_USER'
  if (message.from_user_id !== account.userId) return 'SENDER_MISMATCH'
  // iLink/protobuf may serialize an unspecified optional recipient as the empty string.
  if (message.to_user_id !== undefined && message.to_user_id !== '' && message.to_user_id !== account.botId)
    return 'RECIPIENT_MISMATCH'
  if (message.delete_time_ms) return 'MESSAGE_DELETED'
  return null
}
export function normalize(raw: unknown, account: Account, now = Date.now()) {
  const message = object(raw)
  if (ignoredReason(message, account)) return null
  const user = text(message.from_user_id, 256),
    context = text(message.context_token)
  const rawId = message.message_id ?? message.seq
  const id =
    typeof rawId === 'number' && Number.isSafeInteger(rawId) && rawId >= 0 ? String(rawId) : text(rawId, 128)
  if (!Array.isArray(message.item_list) || message.item_list.length > 128) throw new WechatError('ITEMS')
  const media: Media[] = [],
    texts: string[] = []
  for (const value of message.item_list) {
    const item = object(value)
    if (item.type === 1) {
      const content = object(item.text_item).text
      if (typeof content !== 'string' || content.length > 60000) throw new WechatError('TEXT')
      texts.push(content)
    } else if ([2, 3, 4, 5].includes(item.type as number)) {
      const part = object(
        item[
          ({ 2: 'image_item', 3: 'voice_item', 4: 'file_item', 5: 'video_item' } as Record<number, string>)[
            item.type as number
          ]!
        ],
      )
      if (typeof part.text === 'string') texts.push(part.text.slice(0, 60000))
      if (!part.media && item.type === 3 && typeof part.text === 'string' && part.text.trim()) continue
      if (media.length <= MAX_ATTACHMENTS) media.push({ type: item.type as number, part })
    } else texts.push('[微信消息类型暂不支持 / Unsupported WeChat message]')
  }
  const timestamp = message.create_time_ms ?? now
  if (
    typeof timestamp !== 'number' ||
    !Number.isSafeInteger(timestamp) ||
    timestamp < 0 ||
    timestamp > 8.64e15
  )
    throw new WechatError('TIME')
  const event: MessageEvent = {
    kind: 'message',
    eventId: id,
    messageId: id,
    accountId: account.botId,
    chat: { id: user, type: 'dm' },
    sender: { userId: user, raw: {} },
    at: new Date(timestamp).toISOString(),
    text: texts.join('\n').trim(),
    attachments: [],
    mentions: { bot: false, replyToBot: false, quoteBot: false },
  }
  return { event, media, context }
}
