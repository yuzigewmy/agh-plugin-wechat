import { type ConnectOptions, type MessageEvent, sessionKeyFor } from '@agnes/plugin-runtime/channel-contract'
import { expect, it, vi } from 'vitest'
import { WechatAdapter } from '../src/adapter.js'
import { wechatProvider } from '../src/index.js'
import { account, FakeGateway, payload, png } from './helpers.js'

const options = (events: MessageEvent[]) =>
  ({
    credentials: { account: JSON.stringify(account) },
    signal: new AbortController().signal,
    onEvent: (event) => events.push(event as MessageEvent),
    log: { info() {}, warn() {}, error() {} },
  }) satisfies ConnectOptions
it('imports original bytes and lossless identity without exposing reply context or token', async () => {
  const gateway = new FakeGateway(),
    adapter = new WechatAdapter(wechatProvider.manifest, gateway),
    events: MessageEvent[] = []
  await adapter.connect(options(events))
  try {
    await gateway.emit(payload([{ type: 2, image_item: { media: { encrypt_query_param: 'private-key' } } }]))
    const event = events[0]!,
      intent = adapter.toSession(event, { tenant: 'tenant', agent: 'default' })!
    expect(event.messageId).toBe('9007199254740993')
    expect(event.attachments[0]?.bytes).toEqual(png)
    expect(intent.content[0]).toMatchObject({ type: 'image', data: png.toString('base64') })
    expect(intent.credential).toMatchObject({ channel: 'wechat', userId: account.userId, raw: {} })
    expect(JSON.stringify(intent)).not.toMatch(/private-context|synthetic-token|private-key|attachment:\/\//)
  } finally {
    await adapter.disconnect()
  }
})
it('routes assistant control commands as commands and keeps attached messages as input', async () => {
  const gateway = new FakeGateway()
  const adapter = new WechatAdapter(wechatProvider.manifest, gateway)
  const events: MessageEvent[] = []
  await adapter.connect(options(events))
  try {
    const command = { type: 1, text_item: { text: '/preset code' } }
    await gateway.emit(payload([command]))
    await gateway.emit({
      ...payload([command, { type: 2, image_item: { media: { encrypt_query_param: 'test' } } }]),
      message_id: '2',
    })
    const context = { tenant: 'tenant', agent: 'default' }
    expect(adapter.toSession(events[0]!, context)).toMatchObject({
      kind: 'command',
      command: { name: 'preset', args: ['code'] },
    })
    expect(adapter.toSession(events[1]!, context)).toMatchObject({ kind: 'message' })
  } finally {
    await adapter.disconnect()
  }
})
it('discovers the verified owner before receiving messages, and sends only with a valid reply context', async () => {
  const gateway = new FakeGateway(),
    adapter = new WechatAdapter(wechatProvider.manifest, gateway),
    events: MessageEvent[] = []
  const onStateChange = vi.fn()
  expect(await adapter.listChats({})).toEqual({ chats: [] })
  await adapter.connect({ ...options(events), onStateChange })
  const target = { chatId: account.userId, deliveryKey: 'stable' }
  const message = { blocks: [{ kind: 'text' as const, markdown: '好😀'.repeat(1100) }] }
  try {
    const { chats } = await adapter.listChats({})
    expect(chats).toEqual([
      { id: account.userId, chatType: 'dm', routeId: expect.stringMatching(/^[a-f0-9]{64}$/) },
    ])
    expect(adapter.accountId).toBe(account.botId)
    expect(onStateChange).toHaveBeenCalledWith({ status: 'connected', accountId: account.botId })
    await expect(adapter.send(target, message)).rejects.toThrow('TARGET_UNCONFIRMED')
    await gateway.emit(payload())
    const routing = { tenant: 'tenant', agent: 'default', channel: 'wechat' }
    expect(adapter.toSession(events[0]!, routing)?.sessionKey).toBe(sessionKeyFor({
      ...routing, chat: { id: chats[0]!.routeId, type: chats[0]!.chatType },
    }))
    await gateway.emit({ ...payload(), message_id: '2', context_token: 'new-context' })
    await adapter.send(target, message)
    expect(gateway.sent.map((item) => item.value).join('')).toBe(message.blocks[0]!.markdown)
    expect(
      gateway.sent.every((item) => item.context === 'new-context' && [...item.value].length <= 2000),
    ).toBe(true)
    const ids = gateway.sent.map((item) => item.id)
    await adapter.send(target, message)
    expect(gateway.sent.slice(2).map((item) => item.id)).toEqual(ids)
    await expect(adapter.send({ ...target, chatId: 'other' }, message)).rejects.toThrow('TARGET_UNCONFIRMED')
    await expect(adapter.update({ chatId: account.userId, messageId: 'id' }, message)).rejects.toThrow(
      'EDIT_UNSUPPORTED',
    )
  } finally {
    await adapter.disconnect()
  }
  expect(adapter.accountId).toBeUndefined()
  expect(await adapter.listChats({})).toEqual({ chats: [] })
  await expect(adapter.send(target, message)).rejects.toThrow('TARGET_UNCONFIRMED')
})
it('keeps successful attachments when another resource fails and reports no secret details', async () => {
  const gateway = new FakeGateway(),
    adapter = new WechatAdapter(wechatProvider.manifest, gateway),
    events: MessageEvent[] = []
  const original = gateway.download.bind(gateway)
  vi.spyOn(gateway, 'download').mockImplementation((media, max, signal) =>
    media.type === 4 ? Promise.reject(new Error('private-url-token')) : original(media, max, signal),
  )
  await adapter.connect(options(events))
  try {
    await gateway.emit(
      payload([
        { type: 2, image_item: { media: {} } },
        { type: 4, file_item: { media: {} } },
      ]),
    )
    expect(events[0]?.attachments).toHaveLength(1)
    expect(events[0]?.text).toContain('MEDIA_DOWNLOAD')
    expect(events[0]?.text).not.toContain('private')
  } finally {
    await adapter.disconnect()
  }
})
it('fences retired callbacks and isolates two independent accounts', async () => {
  const a = new FakeGateway(),
    b = new FakeGateway(),
    one = new WechatAdapter(wechatProvider.manifest, a),
    two = new WechatAdapter(wechatProvider.manifest, b)
  const ea: MessageEvent[] = [],
    eb: MessageEvent[] = []
  await one.connect(options(ea))
  const old = a.handler!
  await two.connect({
    ...options(eb),
    credentials: { account: JSON.stringify({ ...account, botId: 'bot-b', userId: 'owner-b' }) },
  })
  await one.connect(options(ea))
  try {
    await old(payload())
    expect(ea).toHaveLength(0)
    await b.emit(payload())
    expect(eb).toHaveLength(0)
    await a.emit(payload())
    expect(ea).toHaveLength(1)
    await b.emit({ ...payload(), from_user_id: 'owner-b', to_user_id: 'bot-b' })
    expect(eb).toHaveLength(1)
  } finally {
    await one.disconnect()
    await two.disconnect()
  }
})
it('cancels pending media before disconnect completes', async () => {
  const gateway = new FakeGateway(),
    adapter = new WechatAdapter(wechatProvider.manifest, gateway),
    events: MessageEvent[] = []
  let begun!: () => void
  const started = new Promise<void>((resolve) => (begun = resolve))
  vi.spyOn(gateway, 'download').mockImplementation(
    (_media, _max, signal) =>
      new Promise((_resolve, reject) => {
        begun()
        signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
      }),
  )
  await adapter.connect(options(events))
  const incoming = gateway.emit(payload([{ type: 2, image_item: { media: {} } }]))
  await started
  await adapter.disconnect()
  await incoming
  expect(events).toHaveLength(0)
})
it('rejects plain secrets in config and exposes multilingual provider identity', () => {
  expect(() => wechatProvider.create({ config: { botToken: 'bad' } })).toThrow()
  expect(wechatProvider.manifest.displayNames).toEqual({ en: 'WeChat', 'zh-CN': '微信' })
  expect(wechatProvider.manifest.credentials.required).toEqual(['account'])
  const keyOf = (value: unknown) => wechatProvider.credentialAccountKey!({ account: JSON.stringify(value) })
  const key = keyOf(account)
  expect(key).toMatch(/^[a-f0-9]{64}$/)
  expect(keyOf({ ...account, botToken: 'rotated' })).toBe(key)
  expect(keyOf({ ...account, userId: 'another-owner' })).not.toBe(key)
  expect(keyOf({ ...account, botId: 'another-bot' })).not.toBe(key)
  expect(keyOf({ botToken: 'invalid' })).toBeUndefined()
})
