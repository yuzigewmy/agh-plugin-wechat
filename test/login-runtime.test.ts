import { expect, it } from 'vitest'
import { registerLogin } from '../src/login-runtime.js'
import manifest from '../package.json' with { type: 'json' }

it('declares the profile-only authorization page and owns listener cleanup through the managed lifecycle', async () => {
  let definition: any, query: any, shutdown: any
  let current: unknown
  const ctx: any = { profileRuntime: { register(value: any) { definition = value; return { get: async () => { if (!current) throw Error('NOT_READY'); return current } } } }, services: { register(value: any) { query = value } } }
  registerLogin(ctx)
  expect(query.kind).toBe('query')
  expect(query.scope).toBe('profile')
  await expect(query.handler({}, {})).rejects.toThrow('PROFILE_REQUIRED')
  await expect(query.handler({}, { scope: { kind: 'profile' } })).rejects.toThrow('NOT_READY')
  const declared = manifest.agnes.plugins[0].capabilities
  expect(declared.managedServices.find(row => row.id === definition.id)?.listeners).toEqual([{ name: 'http', host: '127.0.0.1', port: 'auto' }])
  expect(declared.services.find(row => row.name === query.name)).toMatchObject({ scope: 'profile', kind: 'query', inputSchema: query.inputSchema, outputSchema: query.outputSchema })
  let ready = false
  current = await definition.start({ listeners: { http: { host: '127.0.0.1', port: 0 } }, signal: new AbortController().signal, assertCurrent() {}, ready() { ready = true }, onShutdown(fn: any) { shutdown = fn } })
  expect(ready).toBe(true)
  const output = await query.handler({}, { scope: { kind: 'profile' } })
  expect(Object.keys(output)).toEqual(['url'])
  expect(output.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{48}\/$/)
  expect((await fetch(output.url)).status).toBe(200)
  expect(await shutdown()).toEqual({ state: 'settled' })
  await expect(fetch(output.url)).rejects.toThrow()
  expect(await shutdown()).toEqual({ state: 'settled' })
})

it('closes a newly opened authorization page when activation is revoked during startup', async () => {
  let definition: any, shutdown: any, count = 0
  registerLogin({ profileRuntime: { register(value: any) { definition = value; return { get: async () => undefined } } }, services: { register() {} } } as any)
  await expect(definition.start({ listeners: { http: { host: '127.0.0.1', port: 0 } }, signal: new AbortController().signal, assertCurrent() { if (++count > 1) throw Error('REVOKED') }, ready() { throw Error('must not become ready') }, onShutdown(fn: any) { shutdown = fn } })).rejects.toThrow('REVOKED')
  expect(await shutdown()).toEqual({ state: 'settled' })
})
