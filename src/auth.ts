import type { ChannelAuthFlow, ChannelAuthStep } from '@agnes/plugin-runtime/channel-contract'
import { Pairing } from './pairing.js'
import { WechatError } from './wire.js'

// Keep each iLink long poll within the Host's 30-second auth-step deadline.
const POLL_TIMEOUT_MS = 24_000

export function wechatAuth(signal: AbortSignal, pairing = new Pairing()): ChannelAuthFlow {
  const cancelled = new AbortController()

  function step(): ChannelAuthStep {
    const { status, expiresAt } = pairing.snapshot()
    switch (status) {
      case 'wait':
        if (pairing.qrPayload.length > 2048) return { state: 'failed', code: 'wechat-qr-unavailable' }
        return { state: 'qr', qrPayload: pairing.qrPayload, expiresAt: new Date(expiresAt).toISOString() }
      case 'scaned':
        return { state: 'scanned' }
      case 'need_verifycode':
        return {
          state: 'verify-code',
          minLength: 4,
          maxLength: 12,
          expiresAt: new Date(expiresAt).toISOString(),
        }
      case 'confirmed': {
        const account = pairing.confirmedAccount
        if (!account) return { state: 'expired' }
        return {
          state: 'completed',
          credentials: { account: JSON.stringify(account) },
          accountMeta: { accountId: account.botId },
        }
      }
      case 'expired':
        return { state: 'expired' }
      case 'binded_redirect':
        return { state: 'failed', code: 'wechat-already-bound' }
      case 'verify_code_blocked':
        return { state: 'failed', code: 'wechat-verification-blocked' }
      default:
        return { state: 'failed', code: 'wechat-qr-unavailable' }
    }
  }

  async function next(stepSignal: AbortSignal, code?: string): Promise<ChannelAuthStep> {
    const active = AbortSignal.any([signal, stepSignal, cancelled.signal])
    active.throwIfAborted()
    const { status } = pairing.snapshot()
    try {
      if (status === 'idle' && code === undefined) {
        await pairing.begin({ signal: active, renderImage: false })
      } else if (
        code === undefined
          ? status === 'wait' || status === 'scaned'
          : status === 'need_verifycode' && /^\d{4,12}$/.test(code)
      ) {
        await pairing.poll(code, { signal: active, timeoutMs: POLL_TIMEOUT_MS })
      }
    } catch (error) {
      active.throwIfAborted()
      if (!(error instanceof WechatError && error.code === 'TIMEOUT' && status !== 'idle'))
        return { state: 'failed', code: 'wechat-qr-unavailable' }
    }
    active.throwIfAborted()
    return step()
  }

  return {
    next,
    submitCode(code, signal) {
      return next(signal, code)
    },
    async cancel() {
      cancelled.abort()
      pairing.cancel()
    },
  }
}
