import { request as httpRequest } from 'node:http'
import { WechatAdapter } from '../src/adapter.js'
import { wechatProvider } from '../src/index.js'
import { Script } from 'node:vm'
import { expect, it, vi } from 'vitest'
import { RealGateway } from '../src/gateway.js'
import { serveLogin } from '../src/login-server.js'
import { Pairing } from '../src/pairing.js'
import { Api } from '../src/wire.js'
import { account, payload } from './helpers.js'

function pending(signal: AbortSignal | undefined | null): Promise<Response> {
  return new Promise((_resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('cancelled'))
      return
    }
    signal?.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
  })
}
it.each([{ ret: 0 }, {}])('polls and sends with optional success code %j, committing the cursor and stopping on disconnect', async status => {
  let polls = 0
  const received: unknown[] = [],
    requests: { url: string; body: Record<string, unknown> }[] = []
  const api = new Api(async (url, init) => {
    const path = String(url),
      body = JSON.parse(String(init?.body))
    requests.push({ url: path, body })
    if (path.endsWith('getupdates')) {
      if (++polls === 1) return Response.json({ ...status, msgs: [{ ...payload(), to_user_id: '' }], get_updates_buf: 'opaque-cursor' })
      return pending(init?.signal)
    }
    return Response.json(path.endsWith('sendmessage') ? status : { ret: 0 })
  })
  const gateway = new RealGateway(api)
  const adapter = new WechatAdapter(wechatProvider.manifest, gateway)
  await adapter.connect({credentials:{account:JSON.stringify(account)}, signal:new AbortController().signal,
    onEvent:event=>{received.push(event)}, log:{info(){},warn(){},error(){}}})
  await vi.waitFor(() => expect(polls).toBe(2))
  expect(received).toHaveLength(1)
  expect(requests.filter((row) => row.url.endsWith('getupdates'))[1]?.body.get_updates_buf).toBe(
    'opaque-cursor',
  )
  const sent = await adapter.send({chatId:account.userId,deliveryKey:'stable-id'}, {blocks:[{kind:'text',markdown:'reply'}]})
  expect(requests.at(-1)?.body).toMatchObject({
    base_info: { bot_agent: 'AgnesHarness/0.1.5' },
    msg: {
      context_token: 'private-context',
      client_id: sent.messageId,
      message_type: 2,
      message_state: 2,
      to_user_id: account.userId,
      item_list: [{ type: 1, text_item: { text: 'reply' } }],
    },
  })
  await adapter.disconnect()
  expect(gateway.ready).toBe(false)
  await expect(gateway.send(account.userId, 'context', 'no', 'id')).rejects.toThrow('TARGET_UNCONFIRMED')
})
it.each(['poll', 'send'])(
  'permanently fences an expired account at %s and masks platform text',
  async (stage) => {
    const warn = vi.fn(),
      gateway = new RealGateway(
        new Api(async (url, init) => {
          if (String(url).endsWith('getconfig')) return Response.json({ ret: 0 })
          if (String(url).endsWith('getupdates'))
            return stage === 'poll'
              ? Response.json({ ret: -14, errmsg: 'private-token' })
              : pending(init?.signal)
          return Response.json({ errcode: -14, errmsg: 'private-token' })
        }),
        warn,
      )
    await gateway.start(account, async () => {}, new AbortController().signal)
    if (stage === 'send')
      await expect(gateway.send(account.userId, 'c', 'reply', 'id')).rejects.toThrow('AUTH_EXPIRED')
    await vi.waitFor(() => expect(gateway.ready).toBe(false))
    expect(warn.mock.calls.flat().join(' ')).not.toContain('private-token')
    await expect(gateway.send(account.userId, 'c', 'no', 'id')).rejects.toThrow('TARGET_UNCONFIRMED')
    await gateway.stop()
  },
)
it('aborts an in-flight validation without starting a retired poller', async () => {
  const stop = new AbortController(),
    gateway = new RealGateway(new Api(async (_url, init) => pending(init?.signal)))
  const starting = gateway.start(
    account,
    async () => {
      throw Error('must not run')
    },
    stop.signal,
  )
  await new Promise((resolve) => setTimeout(resolve, 0))
  stop.abort()
  await expect(starting).rejects.toThrow()
  expect(gateway.ready).toBe(false)
  await gateway.stop()
})
it('supports QR verification and regional redirects while keeping tokens out of public status', async () => {
  let step = 0
  const urls: string[] = []
  const pair = new Pairing(
    new Api(async (url) => {
      urls.push(String(url))
      return Response.json(
        [
          { qrcode: 'opaque-code', qrcode_img_content: 'https://liteapp.weixin.qq.com/q/synthetic' },
          { status: 'need_verifycode' },
          { status: 'scaned_but_redirect', redirect_host: 'ilinkai2.weixin.qq.com' },
          {
            status: 'confirmed',
            bot_token: account.botToken,
            ilink_bot_id: account.botId,
            ilink_user_id: account.userId,
            baseurl: 'https://ilinkai2.weixin.qq.com',
          },
        ][step++],
      )
    }),
  )
  const initial = await pair.begin()
  expect(initial.image).toMatch(/^data:image\/png;base64,/)
  expect(() => pair.exportCredential()).toThrow('NOT_CONFIRMED')
  expect((await pair.poll()).status).toBe('need_verifycode')
  expect((await pair.poll('123456')).status).toBe('scaned')
  expect((await pair.poll()).status).toBe('confirmed')
  expect(urls[2]).toContain('verify_code=123456')
  expect(urls[3]).toContain('https://ilinkai2.weixin.qq.com/')
  expect(JSON.stringify(pair.snapshot())).not.toMatch(/synthetic-token|botToken|owner@/)
  expect(JSON.parse(pair.exportCredential())).toEqual({
    ...account,
    baseUrl: 'https://ilinkai2.weixin.qq.com',
  })
  pair.cancel()
  expect(() => pair.exportCredential()).toThrow('NOT_CONFIRMED')
})
it('refuses QR token exfiltration through a foreign redirect', async () => {
  let calls = 0
  const pair = new Pairing(
    new Api(async () =>
      Response.json(
        ++calls === 1
          ? { qrcode: 'code', qrcode_img_content: 'https://liteapp.weixin.qq.com/q/test' }
          : { status: 'scaned_but_redirect', redirect_host: 'evil.test' },
      ),
    ),
  )
  await pair.begin()
  await expect(pair.poll()).rejects.toThrow()
  pair.cancel()
})
it('serves a private local QR page with syntactically valid JS and explicit credential export only', async () => {
  let calls = 0
  const pair = new Pairing(
    new Api(async () =>
      Response.json(
        ++calls === 1
          ? { qrcode: 'code', qrcode_img_content: 'https://liteapp.weixin.qq.com/q/test' }
          : {
              status: 'confirmed',
              bot_token: account.botToken,
              ilink_bot_id: account.botId,
              ilink_user_id: account.userId,
              baseurl: account.baseUrl,
            },
      ),
    ),
  )
  const login = await serveLogin(pair),
    origin = new URL(login.url).origin
  const call = (name: string) =>
    fetch(login.url + name, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: '{}',
    })
  try {
    const html = await fetch(login.url)
    expect(html.status).toBe(200)
    expect(html.headers.get('cache-control')).toBe('no-store')
    const navigate = (path: string, headers: Record<string, string>) => new Promise<number>((resolve, reject) => {
      const request = httpRequest(path, { headers }, response => { response.resume(); response.once('end', () => resolve(response.statusCode!)) })
      request.once('error', reject); request.end()
    })
    for (const site of ['same-site', 'cross-site']) {
      const navigation = { 'Sec-Fetch-Site': site, 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-User': '?1' }
      expect(await navigate(login.url, navigation)).toBe(200)
      expect(await navigate(login.url + 'credential', navigation)).toBe(403)
      expect(await navigate(origin + '/wrong/', navigation)).toBe(403)
      expect(await navigate(login.url, { ...navigation, 'Sec-Fetch-Dest': 'iframe' })).toBe(403)
      expect(await navigate(login.url, { ...navigation, 'Sec-Fetch-Mode': 'cors' })).toBe(403)
      expect(await navigate(login.url, { ...navigation, 'Sec-Fetch-User': '?0' })).toBe(403)
      expect(await navigate(login.url, { ...navigation, Host: 'evil.test' })).toBe(403)
    }
    const js = await (await fetch(login.url + 'app.js')).text()
    expect(() => new Script(js)).not.toThrow()
    expect((await fetch(login.url + 'credential')).status).toBe(403)
    expect(
      (
        await fetch(login.url + 'begin', {
          method: 'POST',
          headers: { Origin: 'https://evil.test', 'Content-Type': 'application/json' },
          body: '{}',
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await fetch(origin + '/wrong/status', {
          method: 'POST',
          headers: { Origin: origin, 'Content-Type': 'application/json' },
          body: '{}',
        })
      ).status,
    ).toBe(403)
    await call('begin')
    await call('poll')
    expect(await (await call('status')).text()).not.toMatch(/synthetic-token|botToken/)
    expect(await (await call('credential')).json()).toEqual({ value: JSON.stringify(account) })
    expect(await (await fetch(origin + '/health')).json()).toEqual({ ready: true })
    expect(await (await call('cancel')).json()).toMatchObject({ status: 'idle', image: '' })
    expect((await call('credential')).status).toBe(400)
  } finally {
    await Promise.all([login.close(), login.close()])
  }
  expect(() => pair.exportCredential()).toThrow('NOT_CONFIRMED')
})
