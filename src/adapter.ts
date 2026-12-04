import { createHash, randomUUID } from 'node:crypto'
import type {
  ApprovalView,
  ChannelAdapter,
  ChannelCredential,
  ChannelEvent,
  ChannelManifest,
  ChannelMessage,
  ChatTarget,
  ConnectOptions,
  InboundIntent,
  MessageRef,
  RenderContext,
} from '@agnes/plugin-runtime/channel-contract'
import { sessionKeyFor } from '@agnes/plugin-runtime/channel-contract'
import type { ContentBlock, UINode } from '@agnes/protocol'
import { ignoredReason, normalize, segment } from './events.js'
import type { Gateway, GatewayState } from './gateway.js'
import { imageMime, MAX_ATTACHMENTS, MAX_BYTES } from './media.js'
import { type Account, credential, WechatError } from './wire.js'
export class WechatAdapter implements ChannelAdapter {
  private epoch = 0
  private account: Account | undefined
  private options: ConnectOptions | undefined
  private abort = new AbortController()
  private context: string | undefined
  private removeAbort: (() => void) | undefined
  private intake: Promise<void> = Promise.resolve()
  private pending = 0
  private reported = new Set<string>()
  constructor(
    readonly manifest: ChannelManifest,
    private gateway: Gateway,
  ) {}
  async connect(options: ConnectOptions) {
    await this.disconnect()
    options.signal.throwIfAborted()
    const account = credential(options.credentials.account)
    this.account = account
    this.options = options
    this.abort = new AbortController()
    const epoch = this.epoch
    const own = this.abort
    const states = {
      connected: { status: 'connected', accountId: account.botId },
      reconnecting: { status: 'reconnecting' },
      'auth-expired': { status: 'auth-expired', code: 'token-revoked' },
    } as const
    const reportState = (state: GatewayState) => {
      if (epoch !== this.epoch || own.signal.aborted || options.signal.aborted) return
      options.onStateChange?.(states[state])
    }
    const cancel = () => {
      own.abort()
      void this.disconnect().catch(() => {})
    }
    options.signal.addEventListener('abort', cancel, { once: true })
    this.removeAbort = () => options.signal.removeEventListener('abort', cancel)
    try {
      await this.gateway.start(
        account,
        (raw) => this.receive(raw, epoch),
        this.abort.signal,
        (message) => options.log.warn(message),
        reportState,
      )
      if (epoch !== this.epoch || options.signal.aborted) throw new WechatError('CANCELLED')
      if (this.gateway.ready) reportState('connected')
    } catch (error) {
      if (epoch === this.epoch) await this.disconnect()
      throw error
    }
  }
  async disconnect() {
    this.epoch++
    this.abort.abort()
    this.removeAbort?.()
    this.removeAbort = undefined
    this.reported.clear()
    this.context = undefined
    this.account = undefined
    this.options = undefined
    await this.gateway.stop()
    await this.intake
  }
  private receive(raw: unknown, epoch: number) {
    if (epoch !== this.epoch) return Promise.resolve()
    if (this.pending >= 100) throw new WechatError('QUEUE_LIMIT')
    this.pending++
    const task = this.intake
      .catch(() => {})
      .then(() => this.deliver(raw, epoch))
      .finally(() => this.pending--)
    this.intake = task.catch(() => {})
    return task
  }
  private async deliver(raw: unknown, epoch: number) {
    if (epoch !== this.epoch || !this.account || !this.options || this.abort.signal.aborted) return
    let incoming: ReturnType<typeof normalize>
    try {
      incoming = normalize(raw, this.account)
    } catch (error) {
      const code = error instanceof WechatError ? error.code : 'FORMAT'
      if (!this.reported.has(code)) {
        this.reported.add(code)
        this.options.log.warn(`WeChat invalid inbound message (${code})`)
      }
      return
    }
    if (!incoming) {
      const reason = ignoredReason(raw, this.account)
      if (reason && !this.reported.has(reason)) {
        this.reported.add(reason)
        this.options.log.warn(`WeChat inbound ignored (${reason})`)
      }
      return
    }
    const { event, media } = incoming
    const signal = this.abort.signal
    let remaining = MAX_BYTES
    const failures: string[] = []
    for (const item of media.slice(0, MAX_ATTACHMENTS)) {
      try {
        if (remaining <= 0) throw new WechatError('LIMIT')
        const result = await this.gateway.download(item, remaining, signal)
        if (epoch !== this.epoch || signal.aborted) return
        if (!(result.bytes instanceof Uint8Array) || result.bytes.length > remaining)
          throw new WechatError('LIMIT')
        remaining -= result.bytes.length
        event.attachments.push(result)
      } catch (error) {
        if (epoch !== this.epoch || signal.aborted) return
        failures.push(error instanceof WechatError ? error.code : 'MEDIA_DOWNLOAD')
      }
    }
    if (media.length > MAX_ATTACHMENTS) failures.push('TOO_MANY_ATTACHMENTS')
    if (failures.length)
      event.text +=
        '\n[微信附件部分未同步 / Some WeChat attachments could not be imported: ' +
        [...new Set(failures)].join(', ') +
        ']'
    if (epoch !== this.epoch || signal.aborted || !this.options) return
    if (!event.text && !event.attachments.length) return
    // Context is transport state only, never an event credential, UI value or model input.
    this.context = incoming.context
    this.options.onEvent(event)
  }
  toSession(event: ChannelEvent, context: { tenant: string; agent: string }): InboundIntent | null {
    if (event.kind !== 'message') return null
    const content: ContentBlock[] = event.text.trim() ? [{ type: 'text', text: event.text.trim() }] : []
    for (const attachment of event.attachments) {
      if (!attachment.bytes || attachment.bytes.length > MAX_BYTES) continue
      const mime = imageMime(attachment.bytes),
        data = Buffer.from(attachment.bytes).toString('base64')
      if (mime === 'image/png' || mime === 'image/jpeg') content.push({ type: 'image', data, mimeType: mime })
      else content.push({ type: 'file', data, name: attachment.name, mimeType: attachment.mime })
    }
    if (!content.length) return null
    const command = event.attachments.length === 0 && event.chat.type === 'dm'
      ? /^\/(help|status|new|cancel|preset)(?:\s+(.*))?$/.exec(event.text.trim())
      : null
    return {
      sessionKey: sessionKeyFor({
        ...context,
        channel: this.manifest.id,
        chat: { ...event.chat, id: segment(event.chat.id) },
      }),
      credential: this.credentialOf(event),
      eventId: event.eventId,
      messageId: event.messageId,
      content,
      kind: command ? 'command' : 'message',
      ...(command ? { command: { name: command[1]!, args: (command[2] ?? '').split(/\s+/).filter(Boolean) } } : {}),
    }
  }
  resolveScope(event: ChannelEvent) {
    return { scope: event.chat.id, isDirectMessage: event.chat.type === 'dm' }
  }
  credentialOf(event: ChannelEvent): ChannelCredential {
    return {
      kind: 'channel',
      channel: this.manifest.id,
      accountId: event.accountId,
      userId: event.sender.userId,
      chatId: event.chat.id,
      chatType: event.chat.type,
      raw: {},
    }
  }
  get accountId() {
    return this.gateway.ready && !this.abort.signal.aborted ? this.account?.botId : undefined
  }
  capabilities() {
    return { ...this.manifest.capabilities, read: { chats: true } }
  }
  async listChats({ cursor }: { cursor?: string }) {
    const account = this.account
    if (!account || !this.gateway.ready || this.abort.signal.aborted || cursor) return { chats: [] }
    return {
      chats: [
        {
          id: account.userId,
          routeId: segment(account.userId),
          chatType: 'dm' as const,
        },
      ],
    }
  }
  render(node: UINode, context: RenderContext): ChannelMessage | null {
    if (node.kind === 'assistant') return { blocks: [{ kind: 'text', markdown: node.text }] }
    if (node.kind === 'artifact')
      return {
        blocks: [
          {
            kind: 'text',
            markdown: `${node.name} (${context.locale === 'zh-CN' ? '请在 AGH 中查看' : 'View in AGH'})`,
          },
        ],
      }
    return null
  }
  renderApproval(_request: ApprovalView) {
    return {
      blocks: [{ kind: 'text' as const, markdown: '请在 AGH 中确认审批 / Approval is required in AGH.' }],
    }
  }
  onApprovalAction(_event: ChannelEvent) {
    return null
  }
  async update(_reference: MessageRef, _message: ChannelMessage): Promise<void> {
    throw new WechatError('EDIT_UNSUPPORTED')
  }
  async send(target: ChatTarget, message: ChannelMessage): Promise<MessageRef> {
    if (
      !this.gateway.ready ||
      !this.context ||
      this.abort.signal.aborted ||
      target.chatId !== this.account?.userId ||
      target.threadId
    )
      throw new WechatError('TARGET_UNCONFIRMED')
    const epoch = this.epoch,
      context = this.context
    const key = target.deliveryKey ?? randomUUID()
    const deliveryId = (...part: unknown[]) =>
      'agh_' + createHash('sha256')
        .update(JSON.stringify([this.account?.botId, target.chatId, key, ...part]))
        .digest('hex')
        .slice(0, 48)
    const settled = () => {
      if (epoch !== this.epoch || !this.gateway.ready) throw new WechatError('CANCELLED')
    }
    let id = '', offset = 0
    let run: string[] = []
    const flush = async () => {
      const parts = [...run.filter(Boolean).join('\n\n')]
      run = []
      if (!parts.join('').trim()) return
      for (let index = 0; index < parts.length; index += 2000) {
        const part = parts.slice(index, index + 2000).join('')
        settled()
        id = deliveryId(offset, part)
        await this.gateway.send(target.chatId, context, part, id)
        offset += 2000
        settled()
      }
    }
    for (const [index, block] of message.blocks.entries()) {
      if (block.kind === 'file' && block.bytes?.length) {
        await flush()
        settled()
        const digest = createHash('sha256').update(block.bytes).digest('hex')
        id = deliveryId('file', index, block.name, block.mime, digest)
        await this.gateway.sendFile(target.chatId, context, { ...block, bytes: block.bytes }, id)
        settled()
      } else {
        run.push(blockText(block))
      }
    }
    await flush()
    if (!id) throw new WechatError('EMPTY_MESSAGE')
    // iLink acknowledges client_id rather than returning a server message ID.
    return { chatId: target.chatId, messageId: id }
  }
}

function blockText(block: ChannelMessage['blocks'][number]): string {
  switch (block.kind) {
    case 'text':
      return block.markdown
    case 'link':
      return block.title + ' ' + block.url
    case 'file':
      return block.name + ' (View in AGH / 请在 AGH 中查看)'
    case 'table':
      return [
        block.title ?? '',
        block.columns.join(' | '),
        ...block.rows.map((row) => row.join(' | ')),
      ].join('\n')
    case 'card':
      return block.title + '\n' + block.body
    case 'approval':
      return 'Approval is required in AGH / 请在 AGH 中确认审批'
  }
  throw new WechatError('BLOCK_UNSUPPORTED')
}
