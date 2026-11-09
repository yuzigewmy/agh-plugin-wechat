import { createCipheriv } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { normalize } from '../src/events.js'
import { download, mediaUrl } from '../src/media.js'
import { Api, apiOrigin, bytes, account as parseAccount, parseJson } from '../src/wire.js'
import { account, payload, png } from './helpers.js'

describe('iLink wire and media', () => {
  it('preserves uint64 IDs and sends documented headers to a validated Tencent origin', async () => {
    expect(parseJson('{"msgs":[{"message_id":9007199254740993,"seq":9007199254740995}]}').msgs).toEqual([
      { message_id: '9007199254740993', seq: '9007199254740995' },
    ])
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ ret: 0 }))
    await new Api(fetcher).request(
      account.baseUrl,
      'ilink/bot/getupdates',
      new AbortController().signal,
      {},
      account.botToken,
    )
    const [url, init] = fetcher.mock.calls[0]!
    expect(url).toBe('https://ilinkai.weixin.qq.com/ilink/bot/getupdates')
    expect(init).toMatchObject({
      redirect: 'manual',
      method: 'POST',
      headers: {
        Authorization: 'Bearer synthetic-token',
        AuthorizationType: 'ilink_bot_token',
        'iLink-App-Id': 'bot',
        'iLink-App-ClientVersion': '258',
      },
    })
  })
  it.each([{ ret: -14 }, { errcode: -14 }, { ret: 0, errcode: -14 }])(
    'recognizes authorization expiry without leaking the response (%j)',
    async (result) => {
      await expect(
        new Api(async () => Response.json({ ...result, errmsg: 'private-secret' })).request(
          account.baseUrl,
          'ilink/bot/getupdates',
          new AbortController().signal,
          {},
          account.botToken,
        ),
      ).rejects.toThrow('AUTH_EXPIRED')
    },
  )
  it.each([
    'http://ilinkai.weixin.qq.com',
    'https://ilinkai.weixin.qq.com.evil.test',
    'https://127.0.0.1',
    'https://evil.test',
    'https://ilinkai.weixin.qq.com:444',
    'https://x:y@ilinkai.weixin.qq.com',
    'https://ilinkai.weixin.qq.com/path',
    'https://ilinkai.weixin.qq.com/?token=secret',
  ])('rejects unsafe API origin %s', (value) => {
    expect(() => apiOrigin(value)).toThrow()
  })
  it('validates the complete account bundle and rejects unknown fields', () => {
    expect(parseAccount(account)).toEqual(account)
    expect(() => parseAccount({ ...account, baseUrl: 'https://evil.test' })).toThrow()
    expect(() => parseAccount({ ...account, other: 'secret' })).toThrow()
  })
  it('refuses redirects and rejects application errors even on HTTP 200', async () => {
    const stop = new AbortController().signal
    await expect(
      new Api(
        async () => new Response(null, { status: 302, headers: { location: 'https://evil.test' } }),
      ).request(account.baseUrl, 'ilink/bot/getupdates', stop, {}),
    ).rejects.toThrow('REDIRECT')
    await expect(
      new Api(async () => Response.json({ ret: 4, errmsg: 'private' })).request(
        account.baseUrl,
        'ilink/bot/getupdates',
        stop,
        {},
      ),
    ).rejects.toThrow('API')
  })
  it('bounds declared and streaming response lengths', async () => {
    await expect(bytes(new Response('small', { headers: { 'content-length': '1000' } }), 10)).rejects.toThrow(
      'LIMIT',
    )
    await expect(bytes(new Response('abcdefghijk'), 10)).rejects.toThrow('LIMIT')
  })
  it.each(['hex', 'base64', 'base64hex'])(
    'downloads and decrypts original PNG bytes with %s key',
    async (kind) => {
      const key = Buffer.alloc(16, 7),
        cipher = createCipheriv('aes-128-ecb', key, null)
      const encrypted = Buffer.concat([cipher.update(png), cipher.final()])
      const media = {
        encrypt_query_param: 'opaque+param',
        ...(kind === 'hex'
          ? {}
          : { aes_key: (kind === 'base64' ? key : Buffer.from(key.toString('hex'))).toString('base64') }),
      }
      const part = { media, ...(kind === 'hex' ? { aeskey: key.toString('hex') } : {}) }
      const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(encrypted))
      const result = await download({ type: 2, part }, png.length, new AbortController().signal, fetcher)
      expect(result.bytes).toEqual(png)
      expect(result.mime).toBe('image/png')
      expect(String(fetcher.mock.calls[0]![0])).toContain('encrypted_query_param=opaque%2Bparam')
      expect(fetcher.mock.calls[0]![1]?.headers).toBeUndefined()
    },
  )
  it('requires keys for non-image media and prevents CDN credentials or redirect forwarding', async () => {
    const signal = new AbortController().signal
    for (const full_url of [
      'http://novac2c.cdn.weixin.qq.com/c2c/download',
      'https://evil.test/file',
      'https://novac2c.cdn.weixin.qq.com.evil.test/c2c/download',
      'https://novac2c.cdn.weixin.qq.com/private',
    ])
      expect(() => mediaUrl({ media: { full_url } })).toThrow()
    await expect(
      download({ type: 4, part: { media: { encrypt_query_param: 'x' } } }, 100, signal),
    ).rejects.toThrow('MEDIA_KEY')
    await expect(
      download(
        { type: 2, part: { media: { encrypt_query_param: 'x' } } },
        100,
        signal,
        async () => new Response(null, { status: 302 }),
      ),
    ).rejects.toThrow('MEDIA_REDIRECT')
  })
  it('imports transcription-only voice and refuses unrelated senders, bot echoes and groups', () => {
    expect(normalize(payload([{ type: 3, voice_item: { text: '转写' } }]), account)).toMatchObject({
      event: { text: '转写' },
      media: [],
    })
    for (const changes of [
      { message_type: 2 },
      { group_id: 'group' },
      { from_user_id: 'other' },
      { to_user_id: 'other-bot' },
    ])
      expect(normalize({ ...payload(), ...changes }, account)).toBeNull()
    for (const to_user_id of [undefined, '', account.botId])
      expect(normalize({ ...payload(), to_user_id }, account)?.event.sender.userId).toBe(account.userId)
    expect(() => normalize({ ...payload(), create_time_ms: -1 }, account)).toThrow()
    expect(() => normalize({ ...payload(), context_token: undefined }, account)).toThrow()
    expect(() => normalize({ ...payload(), message_id: 9007199254740992 }, account)).toThrow()
  })
})
