import assert from 'node:assert/strict'
import { test } from 'node:test'
import { promptFor } from './prompt.mjs'

const owner = { type: 'User', login: 'octocat' }
const earlier = { user: owner, created_at: '2026-12-20T11:59:00Z' }
const comment = {
  id: 10, user: owner, body: '/oc продолжи', created_at: '2026-12-20T12:00:00Z',
}
const task = { number: 42, request: 'продолжи' }
const pull = { number: 42, title: 'Calendar PR', body: 'Описание изменений' }

test('a diff reply includes the PR conversation and only its own review thread', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    const path = new URL(url).pathname
    if (path.endsWith('/issues/42/comments')) {
      return Response.json([
        { ...earlier, id: 987, body: 'Общий комментарий' },
        { ...comment, id: 988, body: 'Одновременный ответ из другого обсуждения' },
      ])
    }
    if (path.endsWith('/pulls/42/comments')) {
      return Response.json([
        { ...earlier, id: 1, body: 'Другая ветка' },
        { ...earlier, id: 2, body: 'Начало треда' },
        { ...earlier, id: 3, body: 'Согласованное решение', in_reply_to_id: 2 },
        { ...comment, id: 11, body: 'Следующая команда', in_reply_to_id: 2 },
      ])
    }
    throw new Error('Unexpected endpoint')
  })
  const prompt = await promptFor(task, {
    pull_request: pull,
    comment: { ...comment, in_reply_to_id: 2, path: 'README.md', line: 45, diff_hunk: '+Строка' },
  })
  assert.ok(prompt.includes(pull.body))
  assert.match(prompt, /Общий комментарий/)
  assert.match(prompt, /Начало треда/)
  assert.match(prompt, /Согласованное решение/)
  assert.match(prompt, /"path":"README.md","line":45/)
  assert.match(prompt, /\+Строка/)
  assert.doesNotMatch(prompt, /Другая ветка|Следующая команда|Одновременный ответ/)
})

test('a PR conversation must be available before acting on a request to continue', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('private error', { status: 403 }))
  await assert.rejects(promptFor(task, { issue: { ...pull, pull_request: {} }, comment }), /Discussion unavailable/)
})

test('an outdated line comment supplies its original position and diff to the developer', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json([]))
  const prompt = await promptFor(task, {
    pull_request: pull,
    comment: { ...comment, path: 'backend/main.py', line: null, original_line: 42, diff_hunk: '-removed' },
  })
  assert.match(prompt, /"path":"backend\/main.py","line":42/)
  assert.match(prompt, /-removed/)
})

test('the implement-spec prompt uses the original command as its approval cutoff', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json([]))
  const request = 'implement-spec #13 https://github.com/octocat/calendar/issues/42#issuecomment-8'
  const prompt = await promptFor({ ...task, request }, {
    issue: { number: 42, body: 'Согласовано позже' },
    comment: { ...comment, updated_at: '2026-12-20T13:00:00Z', body: '/oc ' + request },
  })
  assert.ok(prompt.includes(comment.created_at))
  assert.doesNotMatch(prompt, /2026-12-20T13:00:00Z/)
  assert.match(prompt, /updated_at.*строго раньше/)
  assert.match(prompt, /отдельным URL без разметки Markdown/)
  assert.ok(prompt.endsWith(request))
})
