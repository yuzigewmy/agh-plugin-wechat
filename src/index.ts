import type { PluginContextFacets } from '@agnes/plugin-runtime'
import type { ChannelConfiguration, ChannelProvider } from '@agnes/plugin-runtime/channel-contract'
import { WechatAdapter } from './adapter.js'
import manifestJson from './channel.json' with { type: 'json' }
import { registerLogin } from './login-runtime.js'
import { RealGateway } from './gateway.js'
export const wechatProvider: ChannelProvider = {
  id: 'wechat',
  version: '0.1.4',
  manifest: manifestJson as ChannelProvider['manifest'],
  configSchema: { type: 'object', additionalProperties: false, properties: {} },
  create({ config }) {
    if (!config || typeof config !== 'object' || Array.isArray(config) || Object.keys(config).length)
      throw new Error('Invalid WeChat configuration')
    return new WechatAdapter(this.manifest, new RealGateway())
  },
}
export const main = {
  inject: ['profileRuntime', 'services', 'providers'],
  apply(ctx: Pick<PluginContextFacets, 'profileRuntime' | 'services'>, config: Partial<ChannelConfiguration> = {}) {
    if (!ctx.profileRuntime.registerChannel) throw new Error('WeChat requires AGH channel bridge API 5.8.0')
    ctx.profileRuntime.registerChannel(wechatProvider, { instances: config.instances ?? [] })
    registerLogin(ctx)
  },
}
