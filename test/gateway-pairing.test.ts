import { createDecipheriv, createHash } from 'node:crypto'
import { request as httpRequest } from 'node:http'
import { WechatAdapter } from '../src/adapter.js'
import { wechatProvider } from '../src/index.js'
import { Script } from 'node:vm'
import { expect, it, vi } from 'vitest'
import { RealGateway } from '../src/gateway.js'
import { serveLogin } from '../src/login-server.js'
import { Pairing } from '../src/pairing.js'
import { Api } from '../src/wire.js'
import { account, payload, png } from './helpers.js'

function pending(signal: AbortSignal | undefined | null): Promise<Response> {
  return new Promise((_resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('cancelled'))
      return
    }
    signal?.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
  })
}
function responseGate() {
  let resolve!: (response: Response) => void
  let reject!: (error: Error) => void
  const promise = new Promise<Response>((resolveResponse, rejectResponse) => {
    resolve = resolveResponse
    reject = rejectResponse
  })
  return { promise, resolve, reject }
}
it.each([{ ret: 0 }, {}, { errcode: 0 }])('polls and sends with optional success code %j, committing the cursor and stopping on disconnect', async (status) => {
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
    base_info: { bot_agent: 'AgnesHarness/0.1.8' },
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
it.each([
  { name: 'image.png', mime: 'image/png', bytes: png, mediaType: 1, type: 2, item: 'image_item', fullUrl: '' },
  { name: 'demo.mp4', mime: 'video/mp4', bytes: Buffer.from('test video'), mediaType: 2, type: 5, item: 'video_item', fullUrl: 'https://novac2c.cdn.weixin.qq.com/c2c/upload?signature=opaque' },
  { name: '报告.txt', mime: 'text/plain', bytes: Buffer.from('生成的报告'), mediaType: 3, type: 4, item: 'file_item', fullUrl: undefined },
])('sends $name as a native iLink message through encrypted CDN upload', async (file) => {
  let polled = false
  const uploads: Record<string, unknown>[] = []
  const messages: Record<string, unknown>[] = []
  const uploadCdn = vi.fn<typeof fetch>(async (url, init) => {
    const query = new URL(String(url))
    const upload = uploads.at(-1)!
    expect(query.origin + query.pathname).toBe('https://novac2c.cdn.weixin.qq.com/c2c/upload')
    if (file.fullUrl) {
      expect(query.href).toBe(file.fullUrl)
    } else {
      expect(query.searchParams.get('encrypted_query_param')).toBe('upload-reference')
      expect(query.searchParams.get('filekey')).toBe(upload.filekey)
    }
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual' })
    expect(new Headers(init?.headers).has('authorization')).toBe(false)
    const encrypted = Buffer.from(init?.body as Uint8Array)
    expect(encrypted.length).toBe(upload.filesize)
    const decipher = createDecipheriv('aes-128-ecb', Buffer.from(String(upload.aeskey), 'hex'), null)
    expect(Buffer.concat([decipher.update(encrypted), decipher.final()])).toEqual(file.bytes)
    return new Response(null, { headers: { 'x-encrypted-param': 'download-reference' } })
  })
  const gateway = new RealGateway(new Api(async (url, init) => {
    const path = new URL(String(url)).pathname
    if (path.endsWith('getupdates')) {
      if (polled) return pending(init?.signal)
      polled = true
      return Response.json({ msgs: [payload()] })
    }
    const body = JSON.parse(String(init?.body))
    if (path.endsWith('getuploadurl')) {
      uploads.push(body)
      return Response.json({ upload_param: 'upload-reference', upload_full_url: file.fullUrl })
    }
    expect(path).toBe('/ilink/bot/sendmessage')
    messages.push(body.msg)
    return Response.json({ ret: 0 })
  }), undefined, undefined, uploadCdn)
  const adapter = new WechatAdapter(wechatProvider.manifest, gateway)
  const received = vi.fn()
  await adapter.connect({
    credentials: { account: JSON.stringify(account) },
    signal: new AbortController().signal,
    onEvent: received,
    log: { info() {}, warn() {}, error() {} },
  })
  try {
    await vi.waitFor(() => expect(received).toHaveBeenCalled())
    const target = { chatId: account.userId, deliveryKey: 'stable-artifact' }
    const message = { blocks: [{ kind: 'file' as const, bytes: file.bytes, name: file.name, mime: file.mime }] }
    const first = await adapter.send(target, message)
    const second = await adapter.send(target, message)
    expect(first.messageId).toBe(second.messageId)
    expect(uploadCdn).toHaveBeenCalledTimes(2)
    expect(uploads[0]).toMatchObject({
      to_user_id: account.userId,
      media_type: file.mediaType,
      rawsize: file.bytes.length,
      rawfilemd5: createHash('md5').update(file.bytes).digest('hex'),
      no_need_thumb: true,
    })
    expect(messages[0]).toMatchObject({
      client_id: first.messageId,
      to_user_id: account.userId,
      context_token: 'private-context',
      item_list: [{
        type: file.type,
        [file.item]: {
          media: {
            encrypt_query_param: 'download-reference',
            aes_key: Buffer.from(String(uploads[0]?.aeskey)).toString('base64'),
            encrypt_type: 1,
          },
          ...(file.type === 4 ? { file_name: file.name, len: String(file.bytes.length) } : {}),
        },
      }],
    })
  } finally {
    await adapter.disconnect()
  }
})
it.each(['HTTP failure', 'timeout'])('starts with getupdates and recovers from a first-poll %s', async (failure) => {
  const paths: string[] = []
  const first = responseGate()
  const recovered = responseGate()
  const onStateChange = vi.fn()
  let polls = 0
  const gateway = new RealGateway(
    new Api(async (url, init) => {
      const path = new URL(String(url)).pathname
      paths.push(path)
      if (path.endsWith('getconfig')) return Response.json({ ret: 0 })
      const response = [first, recovered][polls++]?.promise
      return response ? Promise.race([response, pending(init?.signal)]) : pending(init?.signal)
    }),
  )
  const adapter = new WechatAdapter(wechatProvider.manifest, gateway)
  await adapter.connect({
    credentials: { account: JSON.stringify(account) },
    signal: new AbortController().signal,
    onEvent() {},
    log: { info() {}, warn() {}, error() {} },
    onStateChange,
  })
  try {
    expect(paths).toEqual(['/ilink/bot/getupdates'])
    expect(onStateChange).toHaveBeenLastCalledWith({ status: 'connected', accountId: account.botId })
    expect(await adapter.listChats({})).toEqual({
      chats: [{ id: account.userId, routeId: expect.any(String), chatType: 'dm' }],
    })
    await expect(
      adapter.send({ chatId: account.userId }, { blocks: [{ kind: 'text', markdown: 'no reply context yet' }] }),
    ).rejects.toThrow('TARGET_UNCONFIRMED')

    if (failure === 'timeout') first.reject(new DOMException('Synthetic timeout', 'TimeoutError'))
    else first.resolve(new Response(null, { status: 503 }))
    await vi.waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith({ status: 'reconnecting' }))
    expect(await adapter.listChats({})).toEqual({ chats: [] })
    recovered.resolve(Response.json({ ret: 0, msgs: [] }))
    await vi.waitFor(
      () => expect(onStateChange).toHaveBeenLastCalledWith({ status: 'connected', accountId: account.botId }),
      { timeout: 2500 },
    )
  } finally {
    await adapter.disconnect()
  }
})
it.each(['poll', 'send'])(
  'permanently fences an expired account at %s and masks platform text',
  async (stage) => {
    const warn = vi.fn(),
      onStateChange = vi.fn(),
      gateway = new RealGateway(
        new Api(async (url, init) => {
          if (String(url).endsWith('getconfig')) return Response.json({ ret: 0 })
          if (String(url).endsWith('getupdates'))
            return stage === 'poll'
              ? Response.json({ ret: -14, errmsg: 'private-token' })
              : pending(init?.signal)
          return Response.json({ errcode: -14, errmsg: 'private-token' })
        }),
      )
    const adapter = new WechatAdapter(wechatProvider.manifest, gateway)
    await adapter.connect({
      credentials: { account: JSON.stringify(account) },
      signal: new AbortController().signal,
      onEvent() {},
      log: { info() {}, warn, error() {} },
      onStateChange,
    })
    try {
      if (stage === 'send')
        await expect(gateway.send(account.userId, 'c', 'reply', 'id')).rejects.toThrow('AUTH_EXPIRED')
      await vi.waitFor(() =>
        expect(onStateChange).toHaveBeenLastCalledWith({ status: 'auth-expired', code: 'token-revoked' }),
      )
      expect(await adapter.listChats({})).toEqual({ chats: [] })
      expect(warn.mock.calls.flat().join(' ')).not.toContain('private-token')
      await expect(gateway.send(account.userId, 'c', 'no', 'id')).rejects.toThrow('TARGET_UNCONFIRMED')
    } finally {
      await adapter.disconnect()
    }
  },
)
it('ignores an expired response after the active long poll is cancelled', async () => {
  const stop = new AbortController()
  const response = responseGate()
  const gateway = new RealGateway(
    new Api(async (url) => (String(url).endsWith('getconfig') ? Response.json({ ret: 0 }) : response.promise)),
  )
  const adapter = new WechatAdapter(wechatProvider.manifest, gateway)
  const onStateChange = vi.fn(),
    onEvent = vi.fn()
  await adapter.connect({
    credentials: { account: JSON.stringify(account) },
    signal: stop.signal,
    onEvent,
    log: { info() {}, warn() {}, error() {} },
    onStateChange,
  })
  stop.abort()
  response.resolve(Response.json({ ret: -14 }))
  await adapter.disconnect()
  expect(onStateChange).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'auth-expired' }))
  expect(onEvent).not.toHaveBeenCalled()
  expect(await adapter.listChats({})).toEqual({ chats: [] })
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
it('completes native QR authorization through the provider with the existing account format', async () => {
  const qr = 'https://liteapp.weixin.qq.com/q/synthetic'
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ qrcode: 'opaque-code', qrcode_img_content: qr }))
    .mockRejectedValueOnce(new DOMException('poll deadline', 'TimeoutError'))
    .mockResolvedValueOnce(Response.json({ status: 'scaned' }))
    .mockResolvedValueOnce(Response.json({ status: 'need_verifycode' }))
    .mockResolvedValueOnce(Response.json({
      status: 'confirmed',
      bot_token: account.botToken,
      ilink_bot_id: account.botId,
      ilink_user_id: account.userId,
      baseurl: account.baseUrl,
    }))
  vi.stubGlobal('fetch', fetcher)
  const signal = new AbortController().signal
  try {
    const flow = await wechatProvider.startAuth!({
      config: {}, mode: 'qr', signal, log: { info() {}, warn() {}, error() {} },
    })
    const initial = await flow.next(signal)
    expect(initial).toMatchObject({ state: 'qr', qrPayload: qr })
    expect(await flow.next(signal)).toEqual(initial)
    expect(await flow.next(signal)).toEqual({ state: 'scanned' })
    const verify = await flow.next(signal)
    expect(verify).toMatchObject({ state: 'verify-code', minLength: 4, maxLength: 12 })
    expect(await flow.next(signal)).toEqual(verify)
    expect(await flow.submitCode!('abc123', signal)).toEqual(verify)
    expect(await flow.submitCode!('123456', signal)).toEqual({
      state: 'completed',
      credentials: { account: JSON.stringify(account) },
      accountMeta: { accountId: account.botId },
    })
    expect(String(fetcher.mock.lastCall?.[0])).toContain('verify_code=123456')
    await flow.cancel!()
    await expect(flow.next(signal)).rejects.toThrow()
  } finally {
    vi.unstubAllGlobals()
  }
})
it.each([
  ['expired', { state: 'expired' }],
  ['binded_redirect', { state: 'failed', code: 'wechat-already-bound' }],
  ['verify_code_blocked', { state: 'failed', code: 'wechat-verification-blocked' }],
])('returns a terminal native auth step for %s', async (status, expected) => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({
      qrcode: 'opaque-code', qrcode_img_content: 'https://liteapp.weixin.qq.com/q/synthetic',
    }))
    .mockResolvedValueOnce(Response.json({ status }))
  vi.stubGlobal('fetch', fetcher)
  const signal = new AbortController().signal
  try {
    const flow = await wechatProvider.startAuth!({
      config: {}, mode: 'qr', signal, log: { info() {}, warn() {}, error() {} },
    })
    await flow.next(signal)
    expect(await flow.next(signal)).toEqual(expected)
    await flow.cancel!()
  } finally {
    vi.unstubAllGlobals()
  }
})
it('aborts an in-flight native poll when the Host cancels', async () => {
  const fetcher = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({
      qrcode: 'opaque-code', qrcode_img_content: 'https://liteapp.weixin.qq.com/q/synthetic',
    }))
    .mockImplementationOnce((_url, init) => pending(init?.signal))
  vi.stubGlobal('fetch', fetcher)
  const lifetime = new AbortController(),
    signal = new AbortController().signal
  try {
    const flow = await wechatProvider.startAuth!({
      config: {}, mode: 'qr', signal: lifetime.signal, log: { info() {}, warn() {}, error() {} },
    })
    await flow.next(signal)
    const poll = flow.next(signal)
    const rejected = expect(poll).rejects.toThrow()
    lifetime.abort()
    await rejected
    await flow.cancel!()
  } finally {
    vi.unstubAllGlobals()
  }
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
