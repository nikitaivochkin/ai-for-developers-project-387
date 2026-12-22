import assert from 'node:assert/strict'
import { test } from 'node:test'
import { budget } from './budget.mjs'

const task = { number: 42, role: 'manual', eventKey: 'issue_comment-900' }
const env = { GH_TOKEN: 'token', GITHUB_REPOSITORY: 'octocat/calendar', GITHUB_RUN_ID: '90', GITHUB_RUN_ATTEMPT: '1' }

function run(id, key = 'issue_comment-' + id, number = 42, role = 'manual') {
  return { id, run_attempt: 1, display_title: `OpenCode ${role} #${number} ${key}`, status: 'completed' }
}

const current = { ...run(90, task.eventKey), status: 'in_progress' }
function job(id, attempt = 1, conclusion = 'success') {
  return {
    id: id * 100 + attempt, run_id: id, run_attempt: attempt, name: 'session / agent',
    conclusion, steps: [{ name: 'OpenCode admission', conclusion: 'success' }],
  }
}

function history(t, runs, jobs = id => [job(id)], workflow = 'opencode.yml') {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer token')
    const { pathname, searchParams } = new URL(url)
    const base = '/repos/octocat/calendar/actions/'
    const page = Number(searchParams.get('page'))
    assert.equal(searchParams.get('per_page'), '100')
    const batch = items => items.slice((page - 1) * 100, page * 100)
    if (pathname === base + 'workflows/' + workflow + '/runs') {
      return Response.json({ total_count: runs.length, workflow_runs: batch(runs) })
    }
    const [, id, attempt] = pathname.slice(base.length).match(/^runs\/(\d+)\/attempts\/(\d+)\/jobs$/)
    const items = jobs(Number(id), Number(attempt))
    return Response.json({ total_count: items.length, jobs: batch(items) })
  })
}

test('the sixth manual request sees both comment types and earlier attempts on page two', async t => {
  const others = Array.from({ length: 98 }, (_, i) => run(i + 100, 'issue_comment-1', 420))
  history(t, [current, ...others, run(4), run(3, 'pull_request_review_comment-900'),
    run(2), { ...run(1), run_attempt: 2 }], (id, attempt) => [job(id, attempt, 'cancelled')])
  assert.equal(await budget(task, env), 'limit_exhausted')
})

test('a new delivery of an admitted comment is ignored even with a new run ID', async t => {
  history(t, [current, run(10, task.eventKey)])
  assert.equal(await budget(task, env), 'duplicate')
})

test('a model re-run spends again, but a check-only re-run and a rejected admission do not', async t => {
  const rerun = { ...current, run_attempt: 4 }
  history(t, [rerun, run(2), run(3), run(4)], (id, attempt) => {
    if (id !== 90) return [job(id)]
    if (attempt === 1) return [job(id, attempt, 'failure')]
    if (attempt === 2) return [{ ...job(id, attempt), name: 'session / check', steps: [] }]
    return [{ ...job(id, attempt, 'failure'), steps: [{ name: 'OpenCode admission', conclusion: 'failure' }] }]
  })
  assert.equal(await budget(task, { ...env, GITHUB_RUN_ATTEMPT: '4' }), 'admitted')
})

test('one-session override applies only to the configured manual PR', async t => {
  history(t, [current, run(10, 'pull_request_review_comment-900'), run(11, task.eventKey, 43)])
  assert.equal(await budget(task, { ...env, OPENCODE_LIMIT_ONE_PR: '42' }), 'limit_exhausted')
  assert.equal(await budget(task, { ...env, OPENCODE_LIMIT_ONE_PR: '43' }), 'admitted')
})

test('review sessions get all five slots independently of manual runs', async t => {
  const review = { ...task, role: 'review', eventKey: 'pull_request-123' }
  const runs = [run(90, review.eventKey, 42, 'review'), run(8), run(9)]
  history(t, runs, id => [{ ...job(id), name: 'analyze' }], 'opencode-review.yml')
  for (let id = 1; id <= 5; id++) {
    runs.push(run(id, 'pull_request-' + id, 42, 'review'))
    assert.equal(await budget(review, { ...env, OPENCODE_LIMIT_ONE_PR: '42' }), id < 5 ? 'admitted' : 'limit_exhausted')
  }
})

for (const [problem, runs, jobs] of [
  ['missing current run', [run(1)]],
  ['stale attempt', [{ ...current, run_attempt: 2 }]],
  ['wrong event key', [run(90)]],
  ['duplicate page item', [current, run(1), run(1)]],
  ['missing attempt count', [current, { ...run(2), run_attempt: null }]],
  ['empty job history', [current, run(1)], () => []],
  ['stale job attempt', [current, run(1)], () => [job(1, 2)]],
  ['unknown admission result', [current, run(1)], () => [{ ...job(1), steps: [{ name: 'OpenCode admission' }] }]],
  ['missing marker', [current, run(1)], () => [{ ...job(1), steps: [] }]],
]) {
  test('no admission on incomplete Actions history: ' + problem, async t => {
    history(t, runs, jobs)
    await assert.rejects(budget(task, env))
  })
}

test('rejects a moving or truncated page count instead of using a shorter history', async t => {
  const runs = [current, ...Array.from({ length: 99 }, (_, i) => run(i + 100, 'issue_comment-1', 43))]
  t.mock.method(globalThis, 'fetch', async url => Response.json(url.endsWith('page=1')
    ? { total_count: 102, workflow_runs: runs }
    : { total_count: 101, workflow_runs: [run(10, 'issue_comment-3', 43)] }))
  await assert.rejects(budget(task, env))
})

test('the last admission of this run counts on re-run, even after preparation failed', async t => {
  const rerun = { ...current, run_attempt: 2 }
  history(t, [rerun], id => [job(id, 1, 'failure')])
  assert.equal(await budget(task, { ...env, GITHUB_RUN_ATTEMPT: '2', OPENCODE_LIMIT_ONE_PR: '42' }), 'limit_exhausted')
})

test('a missing step in a finished agent job cannot be hidden by an in-progress workflow', async t => {
  history(t, [current, { ...run(10), status: 'in_progress' }], id => [{ ...job(id), steps: [] }])
  await assert.rejects(budget(task, env))
})

test('a malformed job cannot pass for a check-only re-run', async t => {
  history(t, [current, run(10)], id => [{ ...job(id), name: undefined, steps: [] }])
  await assert.rejects(budget(task, env))
})

test('conflicting admission records within a single attempt cannot free a slot', async t => {
  const earlier = job(1)
  earlier.steps.unshift({ name: 'OpenCode admission', conclusion: 'failure' })
  history(t, [current, run(1)], () => [earlier])
  await assert.rejects(budget(task, env))
})

for (const name of ['session / check', 'session / publish', 'unknown job']) {
  test('an isolated ' + name + ' cannot explain a completed first attempt', async t => {
    history(t, [current, run(1)], id => [{ ...job(id), name, steps: [] }])
    await assert.rejects(budget(task, env))
  })
}

test('a comment rejected before entering the queue spends nothing', async t => {
  history(t, [current, run(1)], id => ['authorize', 'session'].map((name, index) => ({
    ...job(id), id: index + 1, name, conclusion: 'skipped', steps: [],
  })))
  assert.equal(await budget(task, { ...env, OPENCODE_LIMIT_ONE_PR: '42' }), 'admitted')
})

test('review cannot spend against incomplete history or repeat an admitted release SHA', async t => {
  const eventKey = 'a'.repeat(40)
  const review = { number: 42, role: 'review', eventKey }
  const runs = [90, 1].map(id => run(id, eventKey, 42, 'review'))
  const earlier = { ...job(1), name: 'analyze', steps: [] }
  history(t, runs, () => [earlier], 'opencode-review.yml')
  await assert.rejects(budget(review, env))
  earlier.conclusion = 'cancelled'
  earlier.steps = job(1).steps
  assert.equal(await budget(review, env), 'duplicate')
  earlier.steps[0].conclusion = 'skipped'
  assert.equal(await budget(review, env), 'admitted')
})
