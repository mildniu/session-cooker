import { expect, test } from 'bun:test'

import { parseSession } from './session-parser'

test('parser retains valid records around malformed JSON with byte spans', () => {
  const source = Buffer.from([
    '{"type":"user","sessionId":"session-1","content":"Plan the work","timestamp":"2026-08-06T00:00:00Z"}',
    '{not-json}',
    '{"type":"assistant","model":"gpt-5","content":"Done"}',
    ''
  ].join('\n'))
  const parsed = parseSession('codex', source, 'fallback', 'fixture.jsonl')

  expect(parsed.nativeSessionId).toBe('session-1')
  expect(parsed.title).toBe('Plan the work')
  expect(parsed.model).toBe('gpt-5')
  expect(parsed.events).toHaveLength(3)
  expect(parsed.events[1]).toMatchObject({ role: 'unknown', kind: 'unknown' })
  expect(parsed.events[0]?.startOffset).toBe(0)
  expect(parsed.events[2]?.endOffset).toBe(source.length)
})

test('parser reads nested provider messages and prefers an explicit provider title', () => {
  const source = Buffer.from([
    '{"type":"user","sessionId":"session-2","message":{"role":"user","content":[{"type":"input_text","text":"Prepare a release checklist"}]}}',
    '{"type":"ai-title","sessionId":"session-2","aiTitle":"Release checklist"}',
    '{"type":"assistant","message":{"role":"assistant","model":"gpt-5","content":[{"type":"text","text":"Ready"}]}}',
    ''
  ].join('\n'))
  const parsed = parseSession('codex', source, 'fallback', 'session.jsonl')

  expect(parsed.title).toBe('Release checklist')
  expect(parsed.model).toBe('gpt-5')
  expect(parsed.events[0]).toMatchObject({ role: 'user', content: 'Prepare a release checklist' })
  expect(parsed.events[2]).toMatchObject({ role: 'assistant', content: 'Ready' })
})
