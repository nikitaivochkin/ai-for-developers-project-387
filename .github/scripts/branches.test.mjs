import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fakeCLI } from './fake-cli.mjs'
import { fileURLToPath } from 'node:url'

const repository = 'octocat/calendar'
const head = { repo: { full_name: repository }, ref: 'feat/update', sha: 'a'.repeat(40) }
const comment = { id: 83, created_at: '2026-12-20T12:30:00Z', user: { login: 'octocat', type: 'User' }, body: '/oc update' }
const issue = { action: 'created', issue: { number: 12 }, comment }
const general = { ...issue, issue: { number: 12, pull_request: {} } }
const review = {
  action: 'created', pull_request: { number: 12, head }, comment: { ...comment, in_reply_to_id: 81 },
}

function runner(t, event) {
  const cwd = mkdtempSync(join(tmpdir(), 'branches-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const env = {
    HOME: cwd, PATH: cwd + ':' + process.env.PATH, RUNNER_TEMP: cwd,
    GIT_AUTHOR_NAME: 'Owner', GIT_AUTHOR_EMAIL: 'owner@example.invalid',
    GIT_COMMITTER_NAME: 'Owner', GIT_COMMITTER_EMAIL: 'owner@example.invalid',
    GITHUB_REPOSITORY: repository, GITHUB_REPOSITORY_OWNER: 'octocat',
    GITHUB_TRIGGERING_ACTOR: 'octocat', GITHUB_RUN_ID: '481',
    GITHUB_EVENT_NAME: event.pull_request ? 'pull_request_review_comment' : 'issue_comment',
    GITHUB_EVENT_PATH: join(cwd, 'event'), GITHUB_OUTPUT: join(cwd, 'output'),
    OPENCODE_API_KEY: 'fixture-key', GITHUB_RUN_ATTEMPT: '1',
    GH_TOKEN: 'actions-token', NODE_OPTIONS: '--import=' + join(cwd, 'mock.mjs'),
  }
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify(event))
  writeFileSync(join(cwd, 'mock.mjs'), `
    import { readFileSync, appendFileSync } from 'node:fs'
    globalThis.fetch = async (url, options) => {
      const data = JSON.parse(readFileSync('github'))
      if (options.headers.Authorization !== 'Bearer actions-token') throw new Error('wrong token')
      if (options.method === 'POST') {
        appendFileSync('replies', JSON.stringify({ url, ...JSON.parse(options.body) }))
        return new Response('', { status: 201 })
      }
      if (url.includes('/actions/workflows/opencode.yml/runs?')) {
        return Response.json({ total_count: data.runs.length, workflow_runs: data.runs })
      }
      const attempt = url.match(/actions\\/runs\\/(\\d+)\\/attempts\\/(\\d+)\\/jobs/)
      if (attempt) {
        if (data.runs.find(run => run.id === Number(attempt[1])).status === 'queued')
          return Response.json({ total_count: 0, jobs: [] })
        const job = { id: 1, run_id: Number(attempt[1]), run_attempt: Number(attempt[2]),
          name: 'session / agent', conclusion: 'cancelled',
          steps: [{ name: 'OpenCode admission', conclusion: 'success' }] }
        return Response.json({ total_count: 1, jobs: [job] })
      }
      if (url.includes('/comments?')) return Response.json([])
      if (url === 'https://api.github.com/repos/octocat/calendar/git/ref/heads/master')
        return Response.json({ ref: 'refs/heads/master', object: { sha: data.sha } })
      if (url === 'https://api.github.com/repos/octocat/calendar/pulls/12') return Response.json(data.pull)
      if (url === 'https://api.github.com/repos/octocat/calendar/git/ref/heads/' + data.pull?.head?.ref && data.sha)
        return Response.json({ ref: 'refs/heads/' + data.pull.head.ref, object: { sha: data.sha } })
      return new Response('', { status: 404 })
    }
  `)
  function github(pull, sha, runs) {
    writeFileSync(join(cwd, 'github'), JSON.stringify({ pull, sha, runs }))
  }
  github({ state: 'open', head }, head.sha)
  function step(mode, ...args) {
    writeFileSync(env.GITHUB_OUTPUT, '')
    const script = fileURLToPath(new URL('./opencode.mjs', import.meta.url))
    const result = spawnSync(process.execPath, [script, mode, ...args], { env, cwd, encoding: 'utf8' })
    return { ...result, output: readFileSync(env.GITHUB_OUTPUT, 'utf8') }
  }
  return { cwd, env, github, step }
}

test('both kinds of PR comments enter the same queue only with a live same-repository branch', t => {
  for (const event of [general, review]) {
    const { step, github } = runner(t, event)
    assert.equal(step('authorize').output, 'number=12\n')
    for (const source of [
      { ...head, repo: null }, { ...head, repo: { full_name: 'fork/calendar' } },
      { ...head, ref: 'master' }, null,
    ]) {
      github({ state: 'open', head: source }, head.sha)
      assert.equal(step('authorize').output, '')
    }
    github({ state: 'closed', head }, head.sha)
    assert.equal(step('authorize').output, '')
    github({ state: 'open', head }, null)
    assert.equal(step('authorize').output, '')
    github({ state: 'open', head }, 'b'.repeat(40))
    assert.equal(step('authorize').output, '')
    github(null, null)
    assert.equal(step('authorize').output, '')
  }
})

test('review payload itself must prove a same-repository source even if the API looks safe', t => {
  for (const source of [null, { ...head, repo: { full_name: 'fork/calendar' } }, { ...head, ref: 'master' }]) {
    const event = { ...review, pull_request: { number: 12, head: source } }
    assert.equal(runner(t, event).step('authorize').output, '')
  }
})

test('queue uses the latest head then rejects changes or deletion before granting secrets', t => {
  for (const event of [general, review]) {
    const { github, env, step } = runner(t, event)
    const sha = 'b'.repeat(40)
    github({ state: 'open', head: { ...head, sha } }, sha)
    assert.equal(step('target').output, `branch=feat/update\nsha=${sha}\n`)
    env.BRANCH = 'feat/update'
    env.BASE_SHA = sha
    assert.equal(step('verify').status, 0)
    github({ state: 'open', head }, head.sha)
    assert.equal(step('verify').status, 1)
    github({ state: 'open', head }, null)
    assert.equal(step('verify').status, 1)
  }
})

test('issue changes always target a new branch from master', t => {
  const { step, env } = runner(t, issue)
  assert.equal(step('target').output, `branch=opencode/issue-12-481\nsha=${head.sha}\n`)
  env.BASE_SHA = head.sha
  env.BRANCH = 'master'
  assert.equal(step('verify').status, 1)
})

function checkout(t, event, ref = head.ref) {
  const fixture = runner(t, event)
  const { cwd, env, github } = fixture
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim()
  git('init', '-b', 'master', 'work')
  writeFileSync(join(cwd, 'work', 'README.md'), 'original\n')
  git('-C', 'work', 'add', 'README.md')
  git('-C', 'work', 'commit', '-m', 'initial commit')
  env.BASE_SHA = git('-C', 'work', 'rev-parse', 'HEAD')
  env.BRANCH = event === issue ? 'opencode/issue-12-481' : ref
  if (event !== issue) git('-C', 'work', 'branch', ref)
  git('clone', '--bare', 'work', 'origin')
  git('clone', 'origin', 'send')
  github({ state: 'open', head: { ...head, ref, sha: env.BASE_SHA } }, env.BASE_SHA)
  return { ...fixture, git }
}

function finalAnswer(text) {
  const messageID = 'final'
  const events = [
    { type: 'step_start', part: { messageID } },
    { type: 'text', part: { messageID, text } },
    { type: 'step_finish', part: { messageID, reason: 'stop' } },
  ]
  return `for (const event of ${JSON.stringify(events)}) console.log(JSON.stringify(event))`
}

test('only staged edits cross runners, with trusted config and no PAT in OpenCode', t => {
  const { cwd, env, step, git } = checkout(t, issue)
  env.OPENCODE_CONFIG = '/trusted/opencode.json'
  env.AGENT_GITHUB_TOKEN = 'unused-token'
  writeFileSync(join(cwd, 'opencode'), `#!${process.execPath}
    const fs = require('node:fs')
    if (process.env.AGENT_GITHUB_TOKEN ||
        process.env.OPENCODE_CONFIG !== '/trusted/opencode.json' ||
        process.env.OPENCODE_CONFIG_PROJECT_DISABLE !== '1') process.exit(1)
    fs.writeFileSync('notes', 'private')
    ${finalAnswer('Ready\nOPENCODE_PUBLISH')}
  `, { mode: 0o700 })
  writeFileSync(join(cwd, 'work', 'README.md'), 'updated\n')
  git('-C', 'work', 'add', 'README.md')
  const result = step('run', 'work')
  assert.equal(result.status, 0)
  assert.equal(result.output, 'changed=true\nanswer=UmVhZHk=\n')
  assert.equal(readFileSync(join(cwd, 'opencode-answer'), 'utf8'), 'Ready')
  const patch = readFileSync(join(cwd, 'changes.patch'), 'utf8')
  assert.match(patch, /\+updated/)
  assert.doesNotMatch(patch, /private|notes/)
})

function patchFor(fixture) {
  const { cwd, git } = fixture
  writeFileSync(join(cwd, 'work', 'README.md'), 'updated\n')
  mkdirSync(join(cwd, 'edits'))
  writeFileSync(join(cwd, 'edits', 'changes.patch'), git('-C', 'work', 'diff') + '\n')
}

test('without a successful check SHA no staged changes can reach the remote', t => {
  const fixture = checkout(t, general)
  const { env, git, step } = fixture
  patchFor(fixture)
  assert.equal(step('push', 'send').status, 1)
  assert.equal(git('-C', 'origin', 'rev-parse', env.BRANCH), env.BASE_SHA)
})

function checkedPatch(fixture) {
  const { env, git, step } = fixture
  patchFor(fixture)
  git('clone', 'origin', 'candidate')
  const result = step('prepare', 'candidate')
  assert.equal(result.status, 0)
  env.CHECKED_SHA = git('-C', 'candidate', 'rev-parse', 'HEAD')
  assert.equal(result.output, `sha=${env.CHECKED_SHA}\n`)
  assert.equal(git('-C', 'candidate', 'status', '--short'), '')
  assert.equal(readFileSync(join(fixture.cwd, 'candidate', 'README.md'), 'utf8'), 'updated\n')
}

test('a modified patch between checks and publication cannot reach the remote', t => {
  const fixture = checkout(t, general)
  const { cwd, env, git, step } = fixture
  checkedPatch(fixture)
  const patch = join(cwd, 'edits', 'changes.patch')
  writeFileSync(patch, readFileSync(patch, 'utf8').replace('+updated', '+changed'))
  assert.equal(step('push', 'send').status, 1)
  assert.equal(git('-C', 'origin', 'rev-parse', env.BRANCH), env.BASE_SHA)
})

test('publication pushes a new agent commit to the issue branch or only the verified PR head', t => {
  for (const event of [issue, general, review]) {
    const fixture = checkout(t, event)
    const { env, git, step } = fixture
    checkedPatch(fixture)
    env.GIT_AUTHOR_DATE = env.GIT_COMMITTER_DATE = '2026-12-21T00:00:00Z'
    const pushed = step('push', 'send')
    assert.equal(pushed.status, 0)
    assert.equal(git('-C', 'origin', 'rev-parse', env.BRANCH), env.CHECKED_SHA)
    assert.equal(git('-C', 'origin', 'log', '-1', '--format=%at %ct', env.BRANCH),
      '1797769800 1797769800')
    assert.equal(git('-C', 'origin', 'rev-parse', 'master'), env.BASE_SHA)
    assert.equal(git('-C', 'origin', 'show', env.BRANCH + ':README.md'), 'updated')
    assert.equal(git('-C', 'origin', 'log', '-1', '--format=%an', env.BRANCH), 'opencode-agent')
    assert.equal(git('-C', 'origin', 'rev-parse', env.BRANCH + '^'), env.BASE_SHA)
    assert.match(git('-C', 'origin', 'log', '-1', '--format=%s', env.BRANCH), /\(#12\)$/)
  }
})

test('updating a generated PR retains the source issue number in the commit', t => {
  const fixture = checkout(t, general, 'opencode/issue-7-361')
  const { env, git, step } = fixture
  checkedPatch(fixture)
  assert.equal(step('push', 'send').status, 0)
  assert.match(git('-C', 'origin', 'log', '-1', '--format=%s', env.BRANCH), /\(#7\)$/)
})

test('a racing deletion or issue branch collision cannot be overwritten by the push', t => {
  for (const event of [issue, general]) {
    const fixture = checkout(t, event)
    const { env, git, step } = fixture
    checkedPatch(fixture)
    if (event === issue) git('-C', 'origin', 'branch', env.BRANCH)
    else git('-C', 'origin', 'branch', '-D', env.BRANCH)
    assert.equal(step('push', 'send').status, 1)
    assert.equal(git('-C', 'origin', 'branch', '--list', env.BRANCH), event === issue ? env.BRANCH : '')
  }
})

test('only issue changes open one PR with an explicit branch, base and the dedicated token', t => {
  for (const event of [issue, general, review]) {
    const { cwd, env, step } = runner(t, event)
    const log = join(cwd, 'gh-call')
    const url = 'https://github.com/octocat/calendar/pull/15'
    writeFileSync(join(cwd, 'gh'), `#!${process.execPath}
      require('node:fs').appendFileSync('gh-call', JSON.stringify([process.env.GH_TOKEN, ...process.argv.slice(2)]))
      console.log('${url}')
    `, { mode: 0o700 })
    env.GH_TOKEN = 'pr-token'
    env.BRANCH = 'master'
    assert.equal(step('create').status, 1)
    assert.equal(existsSync(log), false)
    env.BRANCH = 'opencode/issue-12-481'
    const created = step('create')
    if (event !== issue) {
      assert.equal(existsSync(log), false)
      continue
    }
    assert.equal(created.output, `url=${url}\n`)
    const args = JSON.parse(readFileSync(log, 'utf8'))
    assert.deepEqual(args.slice(0, 3), ['pr-token', 'pr', 'create'])
    assert.equal(args[args.indexOf('--base') + 1], 'master')
    assert.equal(args[args.indexOf('--head') + 1], 'opencode/issue-12-481')
    assert.equal(args[args.indexOf('--repo') + 1], repository)
  }
})

test('a single final answer with the PR link or an error goes to the original discussion', t => {
  for (const [event, path] of [
    [issue, 'issues/12/comments'], [general, 'issues/12/comments'],
    [review, 'pulls/12/comments/81/replies'],
    [{ ...review, comment }, 'pulls/12/comments/83/replies'],
  ]) {
    const { cwd, env, step } = runner(t, event)
    env.AGENT_OUTCOME = event === review ? 'failure' : 'success'
    env.ANSWER = Buffer.from('Ready').toString('base64')
    if (event === issue) env.PR_URL = 'https://github.com/octocat/calendar/pull/15'
    assert.equal(step('reply').status, 0)
    const { url, body } = JSON.parse(readFileSync(join(cwd, 'replies'), 'utf8'))
    assert.equal(url, 'https://api.github.com/repos/octocat/calendar/' + path)
    if (event === review) {
      assert.match(body, /actions\/runs\/481/)
      assert.doesNotMatch(body, /Ready/)
    } else assert.match(body, /Ready/)
    if (event === issue) assert.ok(body.includes(env.PR_URL))
  }
})

test('a failed candidate check reports only the failure and run link', t => {
  const { cwd, env, step } = runner(t, issue)
  env.AGENT_OUTCOME = 'failure'
  env.CHECK_OUTCOME = 'failure'
  env.ANSWER = Buffer.from('Ready').toString('base64')
  assert.equal(step('reply').status, 0)
  const { body } = JSON.parse(readFileSync(join(cwd, 'replies'), 'utf8'))
  assert.match(body, /проверк.*actions\/runs\/481/i)
  assert.doesNotMatch(body, /Ready/)
})

test('an explanation or request for approval creates no artifact, even after a broad git add of the prompt', t => {
  const event = { ...issue, issue: { ...issue.issue, body: 'discussion'.repeat(16000) } }
  const { cwd, step } = checkout(t, event)
  writeFileSync(join(cwd, 'opencode'), `#!${process.execPath}
    if (!process.argv.includes('--file')) process.exit(1)
    require('node:fs').writeFileSync('README.md', 'waiting for approval')
    require('node:child_process').execFileSync('git', ['add', '-A'])
    ${finalAnswer('Уточните задачу')}
  `, { mode: 0o700 })
  const result = step('run', 'work')
  assert.equal(result.status, 0)
  assert.equal(result.output, '')
  assert.equal(existsSync(join(cwd, 'changes.patch')), false)
})

test('a broad git add excludes only the actual attachment and preserves similar staged files', t => {
  const event = { ...issue, issue: { ...issue.issue, body: 'discussion'.repeat(16000) } }
  const { cwd, step } = checkout(t, event)
  writeFileSync(join(cwd, 'opencode'), `#!${process.execPath}
    if (!process.argv.includes('--file')) process.exit(1)
    require('node:fs').writeFileSync('.opencode-example.txt', 'example')
    require('node:child_process').execFileSync('git', ['add', '-A'])
    ${finalAnswer('Ready\nOPENCODE_PUBLISH')}
  `, { mode: 0o700 })
  const result = step('run', 'work')
  assert.equal(result.status, 0)
  assert.match(result.output, /changed=true/)
  const patch = readFileSync(join(cwd, 'changes.patch'), 'utf8')
  assert.match(patch, /\.opencode-example\.txt/)
  assert.doesNotMatch(patch, /discussion/)
})

test('a marker in the middle of an answer cannot publish staged files', t => {
  const { cwd, step, git } = checkout(t, issue)
  writeFileSync(join(cwd, 'work', 'README.md'), 'waiting')
  git('-C', 'work', 'add', 'README.md')
  writeFileSync(join(cwd, 'opencode'), `#!${process.execPath}
    ${finalAnswer('Draft\nOPENCODE_PUBLISH\nPlease confirm')}
  `, { mode: 0o700 })
  const result = step('run', 'work')
  assert.equal(result.status, 0)
  assert.equal(result.output, '')
  assert.equal(existsSync(join(cwd, 'changes.patch')), false)
})

for (const credential of ['OPENCODE_API_KEY', 'GH_TOKEN']) {
  for (const location of ['answer', 'patch']) {
    test(credential + ' in the ' + location + ' stops publication without disclosing it', t => {
      const { cwd, env, step, git } = checkout(t, issue)
      env.OPENCODE_API_KEY = 'fake-model-key'
      const answer = location === 'answer' ? env[credential] : 'Ready'
      const contents = location === 'patch' ? env[credential] : 'updated'
      writeFileSync(join(cwd, 'work', 'README.md'), contents)
      git('-C', 'work', 'add', 'README.md')
      writeFileSync(join(cwd, 'opencode'), `#!${process.execPath}
        ${finalAnswer(answer + '\nOPENCODE_PUBLISH')}
      `, { mode: 0o700 })

      const result = step('run', 'work')
      assert.equal(result.status, 1)
      assert.equal(result.output, 'failure=unsafe\n')
      assert.doesNotMatch(result.stdout + result.stderr, /fake-model-key|actions-token/)
      for (const file of ['changes.patch', 'opencode-answer', 'replies']) {
        assert.equal(existsSync(join(cwd, file)), false)
      }

      env.AGENT_OUTCOME = 'failure'
      env.RUN_FAILURE = result.output.trim().split('=')[1]
      const reply = step('reply')
      assert.equal(reply.status, 0)
      assert.equal(reply.output, '')
      const comment = readFileSync(join(cwd, 'replies'), 'utf8')
      assert.match(comment, /actions\/runs\/481/)
      assert.match(comment, /agent_failed/)
      assert.doesNotMatch(reply.stdout + reply.stderr + comment, /fake-model-key|actions-token/)
    })
  }
}

test('two commands waiting for the last slot start only one CLI and report the latest head on refusal', t => {
  const earlier = Array.from({ length: 4 }, (_, i) => ({
    id: i + 1, run_attempt: 1, display_title: 'OpenCode manual #12 issue_comment-' + i,
  }))
  const first = { id: 481, run_attempt: 1, display_title: 'OpenCode manual #12 issue_comment-83' }
  const second = { status: 'queued', id: 482, run_attempt: 1, display_title: 'OpenCode manual #12 pull_request_review_comment-83' }
  const queued = [runner(t, general), runner(t, review)]
  const runs = [...earlier, first, second]
  // The caller holds the PR queue through publication. The waiting run has no agent job yet.
  const [a, b] = queued
  b.env.GITHUB_RUN_ID = '482'
  for (const { cwd } of queued) fakeCLI(cwd, "answer('Done')")
  a.github({ state: 'open', head }, head.sha, runs)
  const admit = a.step('admit')
  assert.equal(admit.status, 0)
  assert.equal(admit.output, 'admission=481/1\n')
  a.env.ADMISSION = admit.output.trim().split('=')[1]
  assert.equal(a.step('run').status, 0)
  assert.equal(readFileSync(join(a.cwd, 'calls'), 'utf8').trim().split('\n').length, 1)

  const sha = 'c'.repeat(40)
  first.status = 'completed'
  second.status = 'in_progress'
  b.github({ state: 'open', head: { ...head, sha } }, sha, runs)
  const denied = b.step('admit')
  assert.equal(denied.status, 1)
  assert.equal(denied.output, 'failure=limit_exhausted\n')
  // Even direct invocation with a stale admission must fail closed.
  b.env.ADMISSION = '482/1'
  b.env.GITHUB_RUN_ATTEMPT = '2'
  assert.equal(b.step('run').status, 1)
  b.env.GITHUB_RUN_ATTEMPT = '1'
  b.env.AGENT_OUTCOME = 'failure'
  b.env.ADMISSION_FAILURE = denied.output.trim().split('=')[1]
  assert.equal(b.step('reply').status, 0)
  const { body, url } = JSON.parse(readFileSync(join(b.cwd, 'replies')))
  assert.match(url, /comments\/81\/replies$/)
  assert.match(body, /limit_exhausted/)
  assert.match(body, /нужен человек/)
  assert.ok(body.includes(sha))
  assert.match(body, /actions\/runs\/482\/attempts\/1/)
  assert.doesNotMatch(body, /actions-token|fixture-key/)
  assert.equal(existsSync(join(b.cwd, 'calls')), false)
})

test('an exhausted PR still reports its last head after the branch was deleted', t => {
  const { env, cwd, step, github } = runner(t, general)
  github({ state: 'closed', head }, null)
  env.AGENT_OUTCOME = 'failure'
  env.ADMISSION_FAILURE = 'limit_exhausted'
  assert.equal(step('reply').status, 0)
  const { body } = JSON.parse(readFileSync(join(cwd, 'replies')))
  assert.ok(body.includes(head.sha))
  assert.match(body, /limit_exhausted/)
})
