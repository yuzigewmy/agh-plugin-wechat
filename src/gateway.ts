import { setTimeout as delay } from 'node:timers/promises'
import { download, upload, type Media, type OutboundFile } from './media.js'
import { type Account, Api, baseInfo, type Fetch, WechatError } from './wire.js'

export type GatewayState = 'connected' | 'reconnecting' | 'auth-expired'

export interface Gateway {
  readonly ready: boolean
  start(
    account: Account,
    handler: (raw: unknown) => Promise<void>,
    signal: AbortSignal,
    warn?: (message: string) => void,
    reportState?: (state: GatewayState) => void,
  ): Promise<void>
  stop(): Promise<void>
  download(media: Media, max: number, signal: AbortSignal): ReturnType<typeof download>
  send(user: string, context: string, value: string, id: string): Promise<void>
  sendFile(user: string, context: string, file: OutboundFile, id: string): Promise<void>
}
export class RealGateway implements Gateway {
  ready = false
  private epoch = 0
  private abort = new AbortController()
  private task: Promise<void> | undefined
  private current: Account | undefined
  private reportState: ((state: GatewayState) => void) | undefined
  constructor(
    private api = new Api(),
    private warn: (message: string) => void = () => {},
    private wait: typeof delay = delay,
    private fetchCdn: Fetch = globalThis.fetch,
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
      if (
        epoch === this.epoch &&
        !signal.aborted &&
        error instanceof WechatError &&
        error.code === 'AUTH_EXPIRED'
      ) {
        this.ready = false
        this.current = undefined
        this.abort.abort()
        this.reportState?.('auth-expired')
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
    reportState?: (state: GatewayState) => void,
  ) {
    const stopped = this.stop()
    const epoch = this.epoch
    await stopped
    signal.throwIfAborted()
    if (epoch !== this.epoch) throw new WechatError('CANCELLED')
    this.abort = new AbortController()
    const own = this.abort
    const cancel = () => own.abort()
    signal.addEventListener('abort', cancel, { once: true })
    this.removeAbort = () => signal.removeEventListener('abort', cancel)
    this.current = { ...account }
    this.warn = warn
    this.reportState = reportState
    this.ready = true
    this.task = this.poll(handler, epoch, own.signal)
  }
  private removeAbort: (() => void) | undefined
  private async poll(handler: (raw: unknown) => Promise<void>, epoch: number, signal: AbortSignal) {
    let cursor = '',
      retry = 1000,
      hasPolled = false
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
        hasPolled = true
        if (!this.ready) {
          this.ready = true
          this.reportState?.('connected')
        }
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
        if (hasPolled && error instanceof WechatError && error.code === 'TIMEOUT') continue
        if (this.ready) {
          this.ready = false
          this.reportState?.('reconnecting')
        }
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
    this.reportState = undefined
    this.removeAbort?.()
    this.removeAbort = undefined
    const task = this.task
    this.task = undefined
    await task
  }
  download(media: Media, max: number, signal: AbortSignal) {
    return download(media, max, signal)
  }
  send(user: string, context: string, value: string, id: string) {
    return this.sendItem(user, context, { type: 1, text_item: { text: value } }, id)
  }
  async sendFile(user: string, context: string, file: OutboundFile, id: string) {
    if (!this.ready || user !== this.current?.userId) throw new WechatError('TARGET_UNCONFIRMED')
    const signal = this.abort.signal
    const item = await upload(file, user, (body) => this.request('getuploadurl', body), signal, this.fetchCdn)
    signal.throwIfAborted()
    await this.sendItem(user, context, item, id)
  }
  private async sendItem(user: string, context: string, item: Record<string, unknown>, id: string) {
    if (!this.ready || user !== this.current?.userId) throw new WechatError('TARGET_UNCONFIRMED')
    await this.request('sendmessage', {
      msg: {
        from_user_id: '',
        to_user_id: user,
        client_id: id,
        message_type: 2,
        message_state: 2,
        context_token: context,
        item_list: [item],
      },
    })
  }
}
