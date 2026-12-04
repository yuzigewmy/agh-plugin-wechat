import { setTimeout as delay } from 'node:timers/promises'
import { download, type Media } from './media.js'
import { type Account, Api, baseInfo, WechatError } from './wire.js'
export interface Gateway {
  readonly ready: boolean
  start(
    account: Account,
    handler: (raw: unknown) => Promise<void>,
    signal: AbortSignal,
    warn?: (message: string) => void,
  ): Promise<void>
  stop(): Promise<void>
  download(media: Media, max: number, signal: AbortSignal): ReturnType<typeof download>
  send(user: string, context: string, value: string, id: string): Promise<void>
}
export class RealGateway implements Gateway {
  ready = false
  private epoch = 0
  private abort = new AbortController()
  private task: Promise<void> | undefined
  private current: Account | undefined
  constructor(
    private api = new Api(),
    private warn: (message: string) => void = () => {},
    private wait: typeof delay = delay,
  ) {}
  private async request(path: string, body: Record<string, unknown>, timeout = 20000) {
    const epoch = this.epoch,
      account = this.current,
      signal = this.abort.signal
    if (!account || signal.aborted) throw new WechatError('DISCONNECTED')
    try {
      const result = await this.api.request(
        account.baseUrl,
        `ilink/bot/${path}`,
        signal,
        { ...body, base_info: baseInfo },
        account.botToken,
        timeout,
      )
      if (epoch !== this.epoch || signal.aborted) throw new WechatError('CANCELLED')
      return result
    } catch (error) {
      if (epoch === this.epoch && error instanceof WechatError && error.code === 'AUTH_EXPIRED') {
        this.ready = false
        this.current = undefined
        this.abort.abort()
        this.warn('WeChat authorization expired; scan again and replace the account credential')
      }
      throw error
    }
  }
  async start(
    account: Account,
    handler: (raw: unknown) => Promise<void>,
    signal: AbortSignal,
    warn = this.warn,
  ) {
    this.warn = warn
    await this.stop()
    signal.throwIfAborted()
    this.abort = new AbortController()
    const own = this.abort,
      epoch = this.epoch
    const cancel = () => own.abort()
    signal.addEventListener('abort', cancel, { once: true })
    this.removeAbort = () => signal.removeEventListener('abort', cancel)
    this.current = { ...account }
    try {
      const result = await this.request('getconfig', { ilink_user_id: account.userId })
      const hasTypingTicket = typeof result.typing_ticket === 'string' && result.typing_ticket.length > 0
      if (result.ret !== 0 && result.errcode !== 0 && !hasTypingTicket)
        throw new WechatError('CONFIG_RESPONSE')
      if (own.signal.aborted || epoch !== this.epoch) throw new WechatError('CANCELLED')
      this.ready = true
      this.task = this.poll(handler, epoch, own.signal)
    } catch (error) {
      if (epoch === this.epoch) await this.stop()
      throw error
    }
  }
  private removeAbort: (() => void) | undefined
  private async poll(handler: (raw: unknown) => Promise<void>, epoch: number, signal: AbortSignal) {
    let cursor = '',
      retry = 1000
    while (!signal.aborted && epoch === this.epoch) {
      try {
        const result = await this.request('getupdates', { get_updates_buf: cursor }, 40000)
        if (
          (result.msgs !== undefined && (!Array.isArray(result.msgs) || result.msgs.length > 100))
        )
          throw new WechatError('POLL_RESPONSE')
        const next = result.get_updates_buf
        if (next !== undefined && (typeof next !== 'string' || next.length > 262144))
          throw new WechatError('CURSOR')
        this.ready = true
        for (const message of (result.msgs ?? []) as unknown[]) {
          if (signal.aborted || epoch !== this.epoch) return
          await handler(message)
        }
        if (signal.aborted || epoch !== this.epoch) return
        if (typeof next === 'string' && next) cursor = next
        retry = 1000
        // Also bound immediately empty responses; no tight-loop requests on a misbehaving endpoint.
        await this.wait(250, undefined, { signal })
      } catch (error) {
        if (signal.aborted || epoch !== this.epoch) return
        if (error instanceof WechatError && error.code === 'TIMEOUT') continue
        this.ready = false
        const code = error instanceof WechatError ? error.code : 'PROCESSING'
        this.warn(`WeChat long poll unavailable (${code}); retrying with backoff`)
        await this.wait(retry, undefined, { signal }).catch(() => {})
        retry = Math.min(30000, retry * 2)
      }
    }
  }
  async stop() {
    this.epoch++
    this.ready = false
    this.abort.abort()
    this.current = undefined
    this.removeAbort?.()
    this.removeAbort = undefined
    const task = this.task
    this.task = undefined
    await task
  }
  download(media: Media, max: number, signal: AbortSignal) {
    return download(media, max, signal)
  }
  async send(user: string, context: string, value: string, id: string) {
    if (!this.ready || user !== this.current?.userId) throw new WechatError('TARGET_UNCONFIRMED')
    await this.request('sendmessage', {
      msg: {
        from_user_id: '',
        to_user_id: user,
        client_id: id,
        message_type: 2,
        message_state: 2,
        context_token: context,
        item_list: [{ type: 1, text_item: { text: value } }],
      },
    })
  }
}
