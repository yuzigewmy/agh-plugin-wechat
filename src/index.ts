import type { PluginContextFacets } from '@agnes/plugin-runtime'
import type { ChannelConfiguration, ChannelProvider } from '@agnes/plugin-runtime/channel-contract'
import { WechatAdapter } from './adapter.js'
import { wechatAuth } from './auth.js'
import manifestJson from './channel.json' with { type: 'json' }
import { segment } from './events.js'
import { registerLogin } from './login-runtime.js'
import { RealGateway } from './gateway.js'
import { credential } from './wire.js'

function validateConfig(config: unknown) {
  if (!config || typeof config !== 'object' || Array.isArray(config) || Object.keys(config).length)
    throw new Error('Invalid WeChat configuration')
}

export const wechatProvider: ChannelProvider = {
  id: 'wechat',
  version: '0.1.7',
  manifest: manifestJson as ChannelProvider['manifest'],
  configSchema: { type: 'object', additionalProperties: false, properties: {} },
  create({ config }) {
    validateConfig(config)
    return new WechatAdapter(this.manifest, new RealGateway())
  },
  async startAuth({ mode, config, signal }) {
    validateConfig(config)
    if (mode !== 'qr') throw new Error('Invalid WeChat authorization mode')
    signal.throwIfAborted()
    return wechatAuth(signal)
  },
  credentialAccountKey(credentials) {
    try {
      const { botId, userId } = credential(credentials.account)
      return segment(JSON.stringify([botId, userId]))
    } catch {
      return undefined
    }
  },
}
export const main = {
  inject: ['profileRuntime', 'services', 'providers'],
  apply(ctx: Pick<PluginContextFacets, 'profileRuntime' | 'services'>, config: Partial<ChannelConfiguration> = {}) {
    if (!ctx.profileRuntime.registerChannel) throw new Error('WeChat requires AGH channel bridge API 5.26.0')
    ctx.profileRuntime.registerChannel(wechatProvider, { instances: config.instances ?? [] })
    registerLogin(ctx)
  },
}
