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
const approval = 'https://github.com/octocat/calendar/issues/12#issuecomment-100'
const issue = {
  action: 'created', issue: { number: 12 },
  comment: { ...comment, body: '/oc implement-spec #13 по согласованию ' + approval + '. Выполни #14 и #15' },
}
const general = { ...issue, comment, issue: { number: 12, pull_request: {} } }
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
    let approvalRead = false
    let pullRead = false
    globalThis.fetch = async (url, options) => {
      const data = JSON.parse(readFileSync('github'))
      if (options.headers.Authorization === 'Bearer pr-token' && url.endsWith('/git/ref/heads/opencode/issue-12-481'))
        return Response.json({ ref: 'refs/heads/opencode/issue-12-481', object: { sha: data.sha } })
      if (url.endsWith('/git/ref/heads/master')) {
        const sha = approvalRead && data.pull?.afterApproval || data.master
        return Response.json({ ref: 'refs/heads/master', object: { sha } })
      }
      if (url.endsWith('/issues/comments/100')) {
        approvalRead = true
        if (data.pull?.unavailable) return new Response('fixture-key', { status: data.pull.unavailable })
        return Response.json({
          id: 100, html_url: '${approval}', body: 'Согласовано',
          created_at: '2026-12-20T12:00:00Z', updated_at: '2026-12-20T12:10:00Z',
          user: { login: 'octocat', type: 'User' }, ...data.pull?.approval,
        })
      }
      if (options.headers.Authorization !== 'Bearer actions-token') throw new Error('wrong token')
      const pullUrl = 'https://api.github.com/repos/octocat/calendar/pulls/' + (data.pull?.number ?? 12)
      if (options.method === 'PATCH' && url === pullUrl) {
        appendFileSync('updates', options.body)
        return Response.json({ ...data.pull, ...JSON.parse(options.body) })
      }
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
      if (url === pullUrl) {
        if (pullRead && data.pull?.changedBody) return Response.json({ ...data.pull, body: data.pull.changedBody })
        pullRead = true
        return Response.json(data.pull)
      }
      if (url === 'https://api.github.com/repos/octocat/calendar/git/ref/heads/' + data.pull?.head?.ref && data.sha)
        return Response.json({ ref: 'refs/heads/' + data.pull.head.ref, object: { sha: data.sha } })
      return new Response('', { status: 404 })
    }
  `)
  function github(pull, sha, runs, master = sha) {
    writeFileSync(join(cwd, 'github'), JSON.stringify({ pull, sha, runs, master }))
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

const details = {
  message: 'docs(calendar): уточнить правила записи',
  review: 'Проверены ссылки и примеры',
  risk: 'Ошибка в расписании', affected: 'Гости', coverage: 'Примеры проверяют смежные интервалы',
  revert: 'git revert коммита', recovery: 'Сверить прежний пример', data: 'Данные не меняются',
  comparison: null, reason: 'Меняется только документация',
}
const revision = { ...details, sourceIssue: 7 }
const publication = {
  ...details,
  specification: 13, approval,
  tickets: [{ number: 14, result: 'Уточнены правила записи' }, { number: 15, result: 'Осталось проверить миграцию' }],
  closes: [14],
}
const ready = 'Ready\n' + JSON.stringify(publication) + '\nOPENCODE_PUBLISH'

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
    ${finalAnswer(ready)}
  `, { mode: 0o700 })
  writeFileSync(join(cwd, 'work', 'README.md'), 'updated\n')
  git('-C', 'work', 'add', 'README.md')
  const result = step('run', 'work')
  assert.equal(result.status, 0)
  assert.equal(result.output, 'changed=true\nanswer=UmVhZHk=\n')
  assert.equal(readFileSync(join(cwd, 'opencode-answer'), 'utf8'), 'Ready')
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, 'publication.json'))), publication)
  const patch = readFileSync(join(cwd, 'changes.patch'), 'utf8')
  assert.match(patch, /\+updated/)
  assert.doesNotMatch(patch, /private|notes/)
})

function patchFor(fixture, info = fixture.env.BRANCH === 'opencode/issue-12-481' ? publication : revision) {
  const { cwd, git } = fixture
  writeFileSync(join(cwd, 'work', 'README.md'), 'updated\n')
  mkdirSync(join(cwd, 'edits'))
  writeFileSync(join(cwd, 'edits', 'publication.json'), JSON.stringify(info))
  writeFileSync(join(cwd, 'edits', 'changes.patch'), git('-C', 'work', 'diff') + '\n')
}

test('without a successful check SHA no staged changes can reach the remote', t => {
  const fixture = checkout(t, general)
  const { env, git, step } = fixture
  patchFor(fixture)
  assert.equal(step('push', 'send').status, 1)
  assert.equal(git('-C', 'origin', 'rev-parse', env.BRANCH), env.BASE_SHA)
})

function preparePatch(fixture, info) {
  const { env, git, step } = fixture
  patchFor(fixture, info)
  git('clone', 'origin', 'candidate')
  const result = step('prepare', 'candidate')
  if (result.status !== 0) return result
  env.CHECK_ATTEMPT = '2'
  env.CHECKED_SHA = git('-C', 'candidate', 'rev-parse', 'HEAD')
  env.CHECKED_EDITS = result.output.match(/^edits=(.+)$/m)[1]
  assert.ok(result.output.includes('sha=' + env.CHECKED_SHA + '\n'))
  assert.equal(git('-C', 'candidate', 'status', '--short'), '')
  assert.equal(readFileSync(join(fixture.cwd, 'candidate', 'README.md'), 'utf8'), 'updated\n')
  return result
}

function checkedPatch(fixture, info) {
  assert.equal(preparePatch(fixture, info).status, 0)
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

test('changing only the message after verification prevents publication', t => {
  const fixture = checkout(t, general)
  const { cwd, env, git, step } = fixture
  checkedPatch(fixture)
  writeFileSync(join(cwd, 'edits', 'publication.json'), JSON.stringify({
    ...revision, message: 'docs(calendar): уточнить правила отмены',
  }))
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
    assert.equal(git('-C', 'origin', 'log', '-1', '--format=%s', env.BRANCH),
      event === issue ? 'docs(calendar): уточнить правила записи (#12)' : 'docs(calendar): уточнить правила записи (#7)')
  }
})

test('updating a generated PR retains the source issue number in the commit', t => {
  const fixture = checkout(t, general, 'opencode/issue-9-361')
  const { env, git, step } = fixture
  checkedPatch(fixture)
  assert.equal(step('push', 'send').status, 0)
  assert.match(git('-C', 'origin', 'log', '-1', '--format=%s', env.BRANCH), /\(#9\)$/)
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
    const fixture = checkout(t, event)
    const { cwd, env, step } = fixture
    checkedPatch(fixture)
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
    assert.equal(step('create').status, 1)
    assert.equal(existsSync(log), false)
    fixture.github(null, env.CHECKED_SHA, undefined, env.BASE_SHA)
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
    assert.equal(args[args.indexOf('--title') + 1], 'docs(calendar): уточнить правила записи (#12)')
    const body = args[args.indexOf('--body') + 1]
    for (const evidence of [
      '#12', '#13', publication.approval, '#14', '#15', ...publication.tickets.map(t => t.result),
      publication.review, publication.risk, publication.affected, publication.coverage, publication.revert,
      publication.recovery, publication.data, publication.reason, 'mise run check', env.CHECKED_SHA,
      'https://github.com/octocat/calendar/actions/runs/481/attempts/2', 'browser-' + env.CHECKED_SHA,
    ]) assert.ok(body.includes(evidence), evidence)
    assert.deepEqual(body.match(/^Closes #\d+$/gm), ['Closes #14'])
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
    ${finalAnswer(ready)}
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

function approvalReply({ env, step, cwd }, result, { afterPush, revision } = {}) {
  assert.equal(result.status, 1)
  env.AGENT_OUTCOME = 'failure'
  env.GH_TOKEN = 'actions-token'
  env.ANSWER = Buffer.from('Ready').toString('base64')
  env.RUN_FAILURE = result.output.match(/^failure=(\w+)$/m)?.[1]
  const reply = step('reply')
  assert.equal(reply.status, 0)
  const { body } = JSON.parse(readFileSync(join(cwd, 'replies')))
  assert.match(body, revision ? /вручную.*согласование.*блок/i : /подтвердите.*согласование.*новой командой/i)
  if (!revision) assert.match(body, /исходном обращении или спецификации/i)
  assert.match(body, afterPush ? /ветка уже отправлена/i : /ветка не отправлена/i)
  assert.match(body, /actions\/runs\/481/)
  assert.doesNotMatch(body + result.stderr + result.stdout, /Ready|fixture-key|actions-token|pr-token/)
}

test('an ordinary issue command without a specification still publishes without an approval link', t => {
  const fixture = checkout(t, issue)
  const { env, step, git, cwd, github } = fixture
  writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ ...issue, comment }))
  checkedPatch(fixture, { ...details, closes: [12] })
  github({ unavailable: 404 }, env.BASE_SHA)
  assert.equal(step('push', 'send').status, 0)
  assert.equal(git('-C', 'origin', 'rev-parse', env.BRANCH), env.CHECKED_SHA)
  github({ unavailable: 404 }, env.CHECKED_SHA, undefined, env.BASE_SHA)
  env.GH_TOKEN = 'pr-token'
  writeFileSync(join(cwd, 'gh'), '#!/bin/sh\necho "$@" > gh-call\n', { mode: 0o700 })
  assert.equal(step('create').status, 0)
  assert.match(readFileSync(join(cwd, 'gh-call'), 'utf8'), /issues\/12#issuecomment-83/)
})

function issueWithApproval(t, link, command = 'implement-spec #13') {
  const fixture = checkout(t, issue)
  writeFileSync(fixture.env.GITHUB_EVENT_PATH, JSON.stringify({
    ...issue, comment: { ...comment, body: '/oc ' + command + ' ' + link },
  }))
  fixture.github({ approval: { html_url: link } }, fixture.env.BASE_SHA)
  return fixture
}

for (const [scenario, specification] of [
  ['an exact owner link from unrelated issue #999 cannot authorize publication for #12 and #13', 13],
  ['the agent cannot make an unrelated approval valid by replacing the requested specification', 999],
]) {
  test(scenario, t => {
    const link = 'https://github.com/octocat/calendar/issues/999#issuecomment-100'
    const fixture = issueWithApproval(t, link)
    const { env, git, step } = fixture
    const result = preparePatch(fixture, { ...publication, approval: link, specification })
    if (result.status === 0) step('push', 'send')
    assert.equal(git('-C', 'origin', 'branch', '--list', env.BRANCH), '')
    approvalReply(fixture, result)
  })
}

test('missing or ambiguous specification requests need clarification, even with a valid approval', t => {
  for (const command of [
    'implement-spec #13 или #999', 'implement-spec #13, #999', 'implement-spec #13 и implement-spec #999',
    'implement-spec', 'implement-spec к', 'implement-spec https://github.com/other/calendar/issues/13',
  ]) {
    const link = 'https://github.com/octocat/calendar/issues/13#issuecomment-100'
    const fixture = issueWithApproval(t, link, command)
    const result = preparePatch(fixture, { ...publication, approval: link })
    assert.equal(result.status, 1, command)
    approvalReply(fixture, result)
    assert.match(JSON.parse(readFileSync(join(fixture.cwd, 'replies'))).body, /implement-spec #N/)
  }
})

test('approval on either the source issue #12 or specification #13 allows publication', t => {
  for (const [command, link] of [
    ['$mattpocock-skills:implement-spec #13, тикеты #14 и #15', approval],
    ['Примени implement-spec к #13 по согласованию', approval],
    ['implement-spec #13', 'https://github.com/octocat/calendar/issues/13#issuecomment-100'],
    ['implement-spec https://github.com/octocat/calendar/issues/13', approval],
  ]) {
    const fixture = issueWithApproval(t, link, command)
    const { env, git, step } = fixture
    checkedPatch(fixture, { ...publication, approval: link })
    assert.equal(step('push', 'send').status, 0, link)
    assert.equal(git('-C', 'origin', 'rev-parse', env.BRANCH), env.CHECKED_SHA)
  }
})

test('a ticket revision cannot use the PR number instead of the source issue for approval', t => {
  const fixture = checkout(t, general, 'opencode/issue-9-361')
  approvalReply(fixture, preparePatch(fixture, publication), { revision: true })
})

test('an issue publication requires the one exact approval URL in the owner command', t => {
  const fixture = checkout(t, issue)
  const { env, git, step } = fixture
  patchFor(fixture)
  const other = approval.replace('/12#', '/99#')
  for (const [i, link] of [
    other, '', approval + '0', 'https://example.org/?url=' + approval, approval + '/other',
    approval + ' ' + other, approval + ' ' + approval, approval.replace('octocat', 'other'),
    'https://example.org/?url=(' + approval + ')', approval + ', ' + other + '?extra',
  ].entries()) {
    const candidate = 'candidate-' + i
    git('clone', 'origin', candidate)
    writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({
      ...issue, comment: { ...comment, body: '/oc implement-spec #13 ' + link },
    }))
    const result = step('prepare', candidate)
    assert.equal(result.status, 1, link)
    if (i === 0) {
      env.CHECK_OUTCOME = 'failure'
      approvalReply(fixture, result)
    }
    assert.equal(git('-C', candidate, 'rev-parse', 'HEAD'), env.BASE_SHA)
  }
  assert.equal(git('-C', 'origin', 'branch', '--list', env.BRANCH), '')
})

test('preparation rejects incomplete results, arbitrary closing links and missing comparisons', t => {
  const fixture = checkout(t, issue)
  const { cwd, env, git, step } = fixture
  patchFor(fixture)
  const path = join(cwd, 'edits', 'publication.json')
  let index = 0
  for (const invalid of [
    { message: 'обновления' }, { message: 'docs: change\nCloses #18' },
    { message: 'docs: test (#999)' }, { message: 'feat(ui)!: новое поведение' },
    { message: 'refactor(api)!: удалить старые поля' }, { message: 'fix: исправить ошибку' }, { comparison: undefined }, { reason: '' },
    { affected: '' }, { coverage: ' ' }, { review: null }, { recovery: undefined }, { data: '' },
    { approval: 'https://github.com/other/calendar/issues/12#issuecomment-100' },
    { specification: null }, { tickets: [] }, { closes: [14, 16] },
    { risk: 'Resolves: octocat/calendar#999' }, { revert: 'fixes https://github.com/octocat/calendar/issues/20' },
    { tickets: [{ number: 14, result: 'Closes #999' }] },
  ]) {
    writeFileSync(path, JSON.stringify({ ...publication, ...invalid }))
    const target = 'candidate-' + index++
    git('clone', 'origin', target)
    assert.equal(step('prepare', target).status, 1, JSON.stringify(invalid))
    assert.equal(git('-C', target, 'rev-parse', 'HEAD'), env.BASE_SHA)
  }
})

test('a runtime edit needs comparison even under a docs commit type', t => {
  const fixture = checkout(t, issue)
  const { cwd, git, step } = fixture
  patchFor(fixture)
  git('clone', 'origin', 'candidate')
  mkdirSync(join(cwd, 'work', 'backend'))
  writeFileSync(join(cwd, 'work', 'backend', 'main.py'), 'print(1)\n')
  git('-C', 'work', 'add', 'README.md', 'backend')
  writeFileSync(join(cwd, 'edits', 'changes.patch'), git('-C', 'work', 'diff', '--cached') + '\n')
  assert.equal(step('prepare', 'candidate').status, 1)
  const comparison = { kind: 'feature', file: 'backend/tests/test_new.py', test: 'test_new', expected: 'added' }
  writeFileSync(join(cwd, 'edits', 'publication.json'), JSON.stringify({ ...publication, comparison }))
  git('clone', 'origin', 'fresh')
  const result = step('prepare', 'fresh')
  assert.equal(result.status, 0)
  assert.match(result.output, /^comparison=true$/m)
})

test('substituting the PR evidence without changing the commit stops the push', t => {
  const fixture = checkout(t, general)
  const { cwd, git, step, env } = fixture
  checkedPatch(fixture)
  writeFileSync(join(cwd, 'edits', 'publication.json'), JSON.stringify({
    ...revision, reason: 'Заменено после проверки',
  }))
  assert.equal(step('push', 'send').status, 1)
  assert.equal(git('-C', 'origin', 'rev-parse', env.BRANCH), env.BASE_SHA)
})


test('an edited, ambiguous, missing or invalid approval stops the push', t => {
  const fixture = checkout(t, issue)
  const { github, env, step, git } = fixture
  checkedPatch(fixture)
  for (const [i, response] of [
    { approval: { updated_at: '2026-12-20T12:30:01Z', body: 'Отзываю согласование' } },
    { approval: { updated_at: comment.created_at } },
    { approval: { updated_at: null } },
    { approval: { updated_at: '2026-02-30T12:00:00Z' } },
    { approval: { html_url: approval.replace('/12#', '/99#') } },
    { approval: { id: 101 } },
    { approval: { user: { login: 'foreign', type: 'User' } } },
    { approval: { body: '  ' } }, { approval: { body: null } },
    { unavailable: 404 }, { unavailable: 503 },
  ].entries()) {
    github(response, env.BASE_SHA)
    const target = 'send-' + i
    git('clone', 'origin', target)
    const result = step('push', target)
    assert.equal(result.status, 1, JSON.stringify(response))
    if (response.unavailable === 503) approvalReply(fixture, result)
    assert.equal(git('-C', 'origin', 'branch', '--list', env.BRANCH), '')
    assert.doesNotMatch(result.stdout + result.stderr, /fixture-key|actions-token/)
  }
})

test('both PR command types append evidence to the latest owner text for the checked head only', t => {
  for (const event of [general, review]) {
    const fixture = checkout(t, event)
    const { cwd, env, step, github } = fixture
    checkedPatch(fixture, {
      ...revision, message: 'fix(api): сохранить выбранное время',
      comparison: {
        kind: 'fix', file: 'backend/tests/test_retry.py', test: 'test_retry',
        expected: 'wrong time', neighbor: 'test_success',
      },
    })
    env.GITHUB_RUN_ATTEMPT = '3'
    assert.equal(step('push', 'send').status, 1, 'missing artifact URL')
    env.COMPARISON_URL = 'https://github.com/octocat/calendar/actions/runs/481/artifacts/903'
    assert.equal(step('push', 'send').status, 0)
    const path = join(cwd, 'updates')
    assert.equal(step('update').status, 1, 'stale head')
    assert.equal(existsSync(path), false)
    const body = 'Введение владельца\n\n## Проверки\nСтарые результаты\n\nCloses #12\n\nДополнение владельца'
    github({ state: 'open', head: { ...head, sha: env.CHECKED_SHA }, body }, env.CHECKED_SHA)
    assert.equal(step('update').status, 0)
    const patch = JSON.parse(readFileSync(path))
    assert.deepEqual(Object.keys(patch), ['body'])
    assert.ok(patch.body.startsWith(body + '\n\n'))
    assert.deepEqual(patch.body.match(/^Closes #\d+$/gm), ['Closes #12'])
    assert.match(patch.body, /сохранить выбранное время/)
    assert.ok(patch.body.includes(env.COMPARISON_URL))
    assert.ok(patch.body.includes('comparison-' + env.CHECKED_SHA + '-2'))
    assert.ok(patch.body.includes(env.BASE_SHA))
    assert.ok(patch.body.includes('/actions/runs/481/attempts/2'))
  }
})

test('a publication marker without staged edits cannot post private metadata to the discussion', t => {
  const { cwd, step } = checkout(t, issue)
  fakeCLI(cwd, 'answer(' + JSON.stringify(ready) + ')')
  const result = step('run', 'work')
  assert.equal(result.output, 'failure=invalid\n')
  for (const file of ['changes.patch', 'publication.json', 'opencode-answer']) {
    assert.equal(existsSync(join(cwd, file)), false)
  }
})

test('changing the live source after a successful check stops publication', t => {
  for (const event of [issue, general, review]) {
    const fixture = checkout(t, event)
    const { github, git, step, env } = fixture
    checkedPatch(fixture)
    github({ state: 'open', head }, head.sha)
    assert.equal(step('push', 'send').status, 1)
    assert.equal(git('-C', 'origin', 'branch', '--list', env.BRANCH), event === issue ? '' : env.BRANCH)
    if (event !== issue) assert.equal(git('-C', 'origin', 'rev-parse', env.BRANCH), env.BASE_SHA)
  }
})

test('master advancing during approval verification stops the issue branch push', t => {
  const fixture = checkout(t, issue)
  const { env, git, github, step } = fixture
  checkedPatch(fixture)
  github({ afterApproval: head.sha }, env.BASE_SHA)
  assert.equal(step('push', 'send').status, 1)
  assert.equal(git('-C', 'origin', 'branch', '--list', env.BRANCH), '')
})

test('revocation after the push stops PR creation and leaves the branch for inspection', t => {
  const fixture = checkout(t, issue)
  const { cwd, env, git, github, step } = fixture
  checkedPatch(fixture)
  assert.equal(step('push', 'send').status, 0)
  github({ approval: { updated_at: '2026-12-20T12:30:01Z' } }, env.CHECKED_SHA, undefined, env.BASE_SHA)
  env.GH_TOKEN = 'pr-token'
  writeFileSync(join(cwd, 'gh'), '#!/bin/sh\ntouch gh-call\n', { mode: 0o700 })
  const result = step('create')
  approvalReply(fixture, result, { afterPush: true })
  assert.equal(existsSync(join(cwd, 'gh-call')), false)
  assert.equal(git('-C', 'origin', 'rev-parse', env.BRANCH), env.CHECKED_SHA)
})

test('master advancing after the issue push stops PR creation', t => {
  const fixture = checkout(t, issue)
  const { cwd, env, github, step } = fixture
  checkedPatch(fixture)
  assert.equal(step('push', 'send').status, 0)
  github(null, env.CHECKED_SHA, undefined, head.sha)
  env.GH_TOKEN = 'pr-token'
  writeFileSync(join(cwd, 'gh'), '#!/bin/sh\ntouch gh-call\n', { mode: 0o700 })
  assert.equal(step('create').status, 1)
  assert.equal(existsSync(join(cwd, 'gh-call')), false)
})

test('a concurrent owner edit stops the update before PATCH', t => {
  const fixture = checkout(t, general)
  const { cwd, env, github, step } = fixture
  checkedPatch(fixture)
  github({ state: 'open', head: { ...head, sha: env.CHECKED_SHA },
    body: 'Старый текст', changedBody: 'Дополнение владельца' }, env.CHECKED_SHA)
  assert.equal(step('update').status, 1)
  assert.equal(existsSync(join(cwd, 'updates')), false)
})

test('a custom PR branch requires a positive issue number distinct from the PR', t => {
  for (const sourceIssue of [undefined, 0, -3, 12]) {
    const fixture = checkout(t, general)
    patchFor(fixture, { ...details, sourceIssue })
    fixture.git('clone', 'origin', 'candidate')
    assert.equal(fixture.step('prepare', 'candidate').status, 1)
  }
})

test('a final publication record without a marker cannot reach the discussion', t => {
  const { cwd, step } = checkout(t, issue)
  fakeCLI(cwd, 'answer(' + JSON.stringify('Draft\n' + JSON.stringify(publication)) + ')')
  assert.equal(step('run', 'work').output, 'failure=invalid\n')
  for (const file of ['changes.patch', 'publication.json', 'opencode-answer']) {
    assert.equal(existsSync(join(cwd, file)), false)
  }
})

test('an ordinary JSON example remains in the reply', t => {
  const { cwd, step } = checkout(t, issue)
  const answer = 'Пример\n{"message":"hello","data":true}'
  fakeCLI(cwd, 'answer(' + JSON.stringify(answer) + ')')
  assert.equal(step('run', 'work').status, 0)
  assert.equal(readFileSync(join(cwd, 'opencode-answer'), 'utf8'), answer)
})

test('a credential encoded in publication JSON is rejected after decoding', t => {
  const { cwd, step, git } = checkout(t, issue)
  writeFileSync(join(cwd, 'work', 'README.md'), 'updated\n')
  git('-C', 'work', 'add', 'README.md')
  const answer = ready.replace(publication.risk, 'fixture-\\u006bey')
  fakeCLI(cwd, 'answer(' + JSON.stringify(answer) + ')')
  assert.equal(step('run', 'work').output, 'failure=unsafe\n')
  assert.equal(existsSync(join(cwd, 'publication.json')), false)
})

function initialDescription(t) {
  const fixture = checkout(t, issue)
  const { cwd, env, github, step } = fixture
  checkedPatch(fixture)
  github(null, env.CHECKED_SHA, undefined, env.BASE_SHA)
  env.GH_TOKEN = 'pr-token'
  writeFileSync(join(cwd, 'gh'), '#!' + process.execPath + '\n' +
    "require('node:fs').writeFileSync('body', process.argv[process.argv.indexOf('--body') + 1])",
  { mode: 0o700 })
  assert.equal(step('create').status, 0)
  return readFileSync(join(cwd, 'body'), 'utf8')
}

function ticketRevision(t, body, changes = {}) {
  const fixture = checkout(t, {
    ...general, issue: { number: 18, pull_request: {} }, comment: { ...comment, created_at: '2026-12-20T13:00:00Z' },
  }, 'opencode/issue-12-481')
  const { env, github } = fixture
  checkedPatch(fixture, {
    ...publication, closes: [13, 15],
    tickets: [publication.tickets[0], { number: 15, result: 'Миграция проверена' }], ...changes,
  })
  const refresh = (sha, approval) => github({
    number: 18, state: 'open', head: { ...head, ref: env.BRANCH, sha }, body, approval,
  }, sha)
  refresh(env.BASE_SHA)
  return { ...fixture, refresh }
}

test('a completed ticket updates only generated results and selective closing links', t => {
  const original = initialDescription(t)
  const body = 'Текст владельца\n' + original + '\nДополнение владельца'
  const { cwd, env, step, refresh } = ticketRevision(t, body)
  assert.equal(step('push', 'send').status, 0)
  refresh(env.CHECKED_SHA)
  assert.equal(step('update').status, 0)
  const updated = JSON.parse(readFileSync(join(cwd, 'updates'))).body
  assert.match(updated, /#15 — Миграция проверена/)
  assert.doesNotMatch(updated, /Осталось проверить миграцию/)
  assert.deepEqual(updated.match(/^Closes #\d+$/gm), ['Closes #13', 'Closes #15'])
  for (const text of ['Текст владельца', 'Дополнение владельца', publication.approval, publication.tickets[0].result,
    original.slice(original.indexOf('## Риск')), env.CHECKED_SHA]) assert.ok(updated.includes(text))
})

test('a ticket revision requires the original approval version before push and before PATCH', t => {
  const original = initialDescription(t)
  // This edit predates the new PR command. Checking only against that command would accept it.
  const revoked = { updated_at: '2026-12-20T12:45:00Z' }
  const before = ticketRevision(t, original)
  before.refresh(before.env.BASE_SHA, revoked)
  approvalReply(before, before.step('push', 'send'), { revision: true })
  assert.equal(before.git('-C', 'origin', 'rev-parse', before.env.BRANCH), before.env.BASE_SHA)

  const after = ticketRevision(t, original)
  assert.equal(after.step('push', 'send').status, 0)
  after.refresh(after.env.CHECKED_SHA, revoked)
  approvalReply(after, after.step('update'), { afterPush: true, revision: true })
  assert.equal(existsSync(join(after.cwd, 'updates')), false)
})

test('ambiguous or owner-edited results and different ticket sets stop publication', t => {
  const original = initialDescription(t)
  for (const [body, changes] of [
    ['Описание владельца'], [original + '\n' + original],
    [original, { approval: approval.replace('/12#', '/13#') }],
    [original.replace('Осталось проверить миграцию', 'Уточнение владельца')],
    [original, { tickets: [{ number: 18, result: 'Другой тикет' }], closes: [18] }],
  ]) {
    const { cwd, env, step, git, refresh } = ticketRevision(t, body, changes)
    const comment = changes?.approval && { html_url: changes.approval }
    refresh(env.BASE_SHA, comment)
    assert.equal(step('push', 'send').status, 1)
    assert.equal(git('-C', 'origin', 'rev-parse', env.BRANCH), env.BASE_SHA)
    refresh(env.CHECKED_SHA, comment)
    assert.equal(step('update').status, 1)
    assert.equal(existsSync(join(cwd, 'updates')), false)
  }
})

test('documented non-behavioral edits can skip comparison within application directories', t => {
  const fixture = checkout(t, issue)
  const { cwd, git, step } = fixture
  patchFor(fixture)
  for (const [type, file, reason] of [
    ['docs', 'backend/README.md', 'Только инструкция по запуску'],
    ['docs', 'api/contract.rst', 'Только описание контракта'],
    ['test', 'frontend/App.test.tsx', 'Только тест компонента'],
    ['refactor', 'frontend/App.tsx', 'Переименована локальная переменная'],
    ['style', 'backend/main.py', 'Изменены только отступы'],
  ]) {
    mkdirSync(join(cwd, 'work', file.split('/')[0]), { recursive: true })
    writeFileSync(join(cwd, 'work', file), 'updated\n')
    git('-C', 'work', 'add', file)
    const patch = git('-C', 'work', 'diff', '--cached', '--', file)
    writeFileSync(join(cwd, 'edits', 'changes.patch'), patch + '\n')
    const info = { ...publication, message: type + ': ' + reason, reason }
    writeFileSync(join(cwd, 'edits', 'publication.json'), JSON.stringify(info))
    const candidate = type + '-' + file.split('/')[0]
    git('clone', 'origin', candidate)
    const prepared = step('prepare', candidate)
    assert.equal(prepared.status, 0, file)
    assert.doesNotMatch(prepared.output, /comparison=true/)
  }
})
