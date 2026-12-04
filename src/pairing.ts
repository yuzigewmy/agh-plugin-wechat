import QRCode from 'qrcode'
import { type Account, Api, account, apiOrigin, OFFICIAL, text, WechatError } from './wire.js'
export type PairStatus =
  | 'idle'
  | 'wait'
  | 'scaned'
  | 'confirmed'
  | 'expired'
  | 'need_verifycode'
  | 'verify_code_blocked'
  | 'binded_redirect'
export class Pairing {
  private abort = new AbortController()
  private code = ''
  private base = OFFICIAL
  private expires = 0
  private status: PairStatus = 'idle'
  private image = ''
  private payload = ''
  private account: Account | undefined
  private pending = false
  constructor(private api = new Api()) {}
  snapshot() {
    if (this.expires && Date.now() >= this.expires) this.cancel('expired')
    return { status: this.status, image: this.image, expiresAt: this.expires }
  }
  cancel(status: PairStatus = 'idle') {
    this.abort.abort()
    this.abort = new AbortController()
    this.code = ''
    this.image = ''
    this.payload = ''
    this.account = undefined
    this.expires = 0
    this.base = OFFICIAL
    this.status = status
  }
  async begin({ signal, renderImage = true }: { signal?: AbortSignal; renderImage?: boolean } = {}) {
    this.cancel()
    const own = this.abort
    const requestSignal = signal ? AbortSignal.any([own.signal, signal]) : own.signal
    const result = await this.api.request(OFFICIAL, 'ilink/bot/get_bot_qrcode?bot_type=3', requestSignal, {
      local_token_list: [],
    })
    const code = text(result.qrcode, 8192),
      url = new URL(text(result.qrcode_img_content, 8192))
    if (
      url.protocol !== 'https:' ||
      !(url.hostname === 'weixin.qq.com' || url.hostname.endsWith('.weixin.qq.com')) ||
      url.username ||
      url.password ||
      url.port
    )
      throw new WechatError('QR_ORIGIN')
    const image = renderImage
      ? await QRCode.toDataURL(url.href, { width: 280, margin: 2, errorCorrectionLevel: 'M' })
      : ''
    if (own !== this.abort || requestSignal.aborted) throw new WechatError('CANCELLED')
    this.code = code
    this.image = image
    this.payload = url.href
    this.expires = Date.now() + 5 * 60000
    this.status = 'wait'
    return this.snapshot()
  }
  async poll(verify?: string, { signal, timeoutMs = 40000 }: { signal?: AbortSignal; timeoutMs?: number } = {}) {
    const current = this.snapshot()
    if (!['wait', 'scaned', 'need_verifycode'].includes(current.status) || this.pending) return current
    if (verify !== undefined && !/^\d{4,12}$/.test(verify)) throw new WechatError('VERIFY_CODE')
    const own = this.abort
    const requestSignal = signal ? AbortSignal.any([own.signal, signal]) : own.signal
    this.pending = true
    try {
      const result = await this.api.request(
        this.base,
        `ilink/bot/get_qrcode_status?qrcode=${encodeURIComponent(this.code)}${verify ? '&verify_code=' + encodeURIComponent(verify) : ''}`,
        requestSignal,
        undefined,
        undefined,
        timeoutMs,
      )
      if (own !== this.abort || requestSignal.aborted) throw new WechatError('CANCELLED')
      if (result.status === 'scaned_but_redirect') {
        this.base = apiOrigin('https://' + text(result.redirect_host, 256))
        this.status = 'scaned'
      } else if (result.status === 'confirmed') {
        const value = account({
          botToken: result.bot_token,
          botId: result.ilink_bot_id,
          userId: result.ilink_user_id,
          baseUrl: result.baseurl ?? this.base,
        })
        this.account = value
        this.status = 'confirmed'
        this.image = ''
        this.payload = ''
        this.code = ''
      } else if (
        ['wait', 'scaned', 'expired', 'need_verifycode', 'verify_code_blocked', 'binded_redirect'].includes(
          String(result.status),
        )
      ) {
        this.status = result.status as PairStatus
        if (['expired', 'verify_code_blocked', 'binded_redirect'].includes(this.status)) {
          this.code = ''
          this.image = ''
          this.payload = ''
        }
      } else throw new WechatError('QR_RESPONSE')
      return this.snapshot()
    } finally {
      this.pending = false
    }
  }
  get qrPayload() {
    return this.payload
  }
  get confirmedAccount() {
    return this.snapshot().status === 'confirmed' ? this.account : undefined
  }
  exportCredential() {
    const account = this.confirmedAccount
    if (!account) throw new WechatError('NOT_CONFIRMED')
    return JSON.stringify(account)
  }
}
