import { afterEach, expect, test } from 'bun:test'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createApp } from './app'
import { hashSecret } from './auth'
import type { AppConfig } from './config'

const directories: string[] = []

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

test('sync is idempotent and publishes raw content before a queryable session', async () => {
  const { instance, config } = testApp()
  const token = 'collector-token-for-tests'
  instance.db.query('INSERT INTO collectors (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)')
    .run('collector-1', 'test-machine', hashSecret(token), Date.now())
  const content = Buffer.from('{"type":"user","sessionId":"s-1","content":"hello"}\n{"type":"assistant","content":"world"}\n')
  const digest = createHash('sha256').update(content).digest('hex')
  const request = {
    requestId: createHash('sha256').update(`codex:fixture:${digest}`).digest('hex'),
    sourceKey: 'codex:fixture.jsonl', provider: 'codex', displayName: 'fixture.jsonl',
    modifiedAt: Date.now(), contentSha256: digest, contentBase64: content.toString('base64')
  }

  const first = await instance.app.request('/api/collector/sync', syncInit(token, request))
  expect(first.status).toBe(201)
  const firstResult = await first.json() as { sessionId: string; duplicate: boolean; eventCount: number }
  expect(firstResult).toMatchObject({ duplicate: false, eventCount: 2 })
  expect(existsSync(join(config.rawDir, `${digest}.jsonl`))).toBe(true)

  const replay = await instance.app.request('/api/collector/sync', syncInit(token, request))
  expect(replay.status).toBe(200)
  expect(await replay.json()).toMatchObject({ sessionId: firstResult.sessionId, duplicate: true, eventCount: 2 })

  const login = await instance.app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: config.password }) })
  const cookie = login.headers.get('set-cookie')?.split(';')[0]
  expect(cookie).toBeTruthy()
  const detail = await instance.app.request(`/api/sessions/${firstResult.sessionId}`, { headers: { cookie: cookie! } })
  expect(detail.status).toBe(200)
  expect(await detail.json()).toMatchObject({ title: 'hello', eventCount: 2 })
})

test('collector rejects an idempotency identity reused for different content', async () => {
  const { instance } = testApp()
  const token = 'another-collector-token'
  instance.db.query('INSERT INTO collectors (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)')
    .run('collector-2', 'second-machine', hashSecret(token), Date.now())
  const first = requestFor('same-request', 'first\n')
  const second = requestFor('same-request', 'second\n')
  expect((await instance.app.request('/api/collector/sync', syncInit(token, first))).status).toBe(201)
  const conflict = await instance.app.request('/api/collector/sync', syncInit(token, second))
  expect(conflict.status).toBe(409)
})

function testApp(): { instance: ReturnType<typeof createApp>; config: AppConfig } {
  const dataDir = mkdtempSync(join(tmpdir(), 'session-cooker-'))
  directories.push(dataDir)
  const config: AppConfig = {
    dataDir,
    rawDir: join(dataDir, 'raw'),
    databasePath: join(dataDir, 'test.sqlite'),
    password: 'a-very-long-test-password',
    host: '127.0.0.1',
    port: 3000,
    secureCookies: false
  }
  return { instance: createApp(config), config }
}

function requestFor(requestId: string, content: string) {
  const bytes = Buffer.from(content)
  return {
    requestId: createHash('sha256').update(requestId).digest('hex'),
    sourceKey: `codex:${randomUUID()}.jsonl`, provider: 'codex' as const, displayName: 'fixture.jsonl',
    modifiedAt: Date.now(), contentSha256: createHash('sha256').update(bytes).digest('hex'), contentBase64: bytes.toString('base64')
  }
}

function syncInit(token: string, body: object): RequestInit {
  return { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }
}
