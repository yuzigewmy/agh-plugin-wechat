import type { PluginContextFacets } from '@agnes/plugin-runtime'
import { serveLogin } from './login-server.js'

const empty = { type: 'object', properties: {}, additionalProperties: false } as const
/** Existing profile-resource contract owns the loopback listener and its cleanup. */
export function registerLogin(ctx: Pick<PluginContextFacets, 'profileRuntime' | 'services'>) {
  const handle = ctx.profileRuntime.register({
    id: 'wechatlogin', configSchema: empty, defaultConfig: {},
    async start(init) {
      let login: Awaited<ReturnType<typeof serveLogin>> | undefined
      let opening: Promise<Awaited<ReturnType<typeof serveLogin>>> | undefined
      init.onShutdown(async () => { await opening?.catch(() => undefined); await login?.close(); return { state: 'settled' } })
      init.assertCurrent()
      const listener = init.listeners.http
      if (!listener || listener.host !== '127.0.0.1') throw new Error('LOGIN_LISTENER')
      opening = serveLogin(undefined, 0, listener.port)
      login = await opening
      try { init.assertCurrent(); init.signal.throwIfAborted(); init.ready() }
      catch (error) { await login.close(); throw error }
      return login
    },
  })
  ctx.services.register({
    name: 'wechat.loginlocation', scope: 'profile', kind: 'query',
    inputSchema: empty,
    outputSchema: { type: 'object', properties: { url: { type: 'string', maxLength: 256 } }, required: ['url'], additionalProperties: false },
    timeoutMs: 5000, maxResultBytes: 1024,
    async handler(_input, context) {
      if (context.scope?.kind !== 'profile') throw new Error('PROFILE_REQUIRED')
      return { url: (await handle.get()).url }
    },
  })
}
