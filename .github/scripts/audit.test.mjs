import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { fakeCLI } from './fake-cli.mjs'

const script = fileURLToPath(new URL('./audit.mjs', import.meta.url))
const sha = 'a'.repeat(40)
const blob = 'https://github.com/owner/calendar/blob/' + sha + '/'
const readme = `# Календарь
## Установка
Посторонний текст
## Сценарии бронирования
### Выбор времени
Выберите слот.
## Ограничения приложения
Один владелец.
---
<details>Посторонний текст</details>
## История
Посторонний текст`

function runner(t) {
  const root = mkdtempSync(join(tmpdir(), 'audit-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const cwd = join(root, 'repo')
  const temp = join(root, 'temp')
  mkdirSync(temp)
  mkdirSync(join(cwd, 'api'), { recursive: true })
  mkdirSync(join(cwd, 'backend/tests'), { recursive: true })
  function write(path, text) {
    writeFileSync(join(cwd, path), text)
  }
  write('README.md', readme)
  write('GLOSSARY.md', 'Слот — интервал.')
  write('.release-please-manifest.json', '{".":"1.2.3"}')
  write('api/models.tsp', 'model Slot {}')
  write('api/main.tsp', 'import "./models.tsp";')
  write('api/openapi.json', 'Посторонний текст')
  write('backend/tests/browser_booking.py', 'def test_browser(): pass')
  write('backend/tests/test_booking.py', 'def test_booking(): pass')
  write('backend/tests/conftest.py', 'Посторонний текст')
  write('backend/tests/test_health.py', 'def test_health(): pass')
  write('backend/tests/test_static.py', 'def test_assets(): pass')
  write('backend/tests/test_frontend_startup.py', 'def test_startup(): pass')
  const env = {
    PATH: cwd, RUNNER_TEMP: temp, GITHUB_REPOSITORY: 'owner/calendar', GITHUB_SHA: sha,
    GITHUB_RUN_ID: '12345', GITHUB_RUN_ATTEMPT: '1',
  }
  function step(mode) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, mode], { cwd, env, encoding: 'utf8' })
    return { status, log: stdout + stderr }
  }
  return { cwd, env, write, step, report: join(temp, 'docs-audit.json') }
}

test('collect writes a reproducible, commit-linked snapshot of only the audit sources', t => {
  const { cwd, env, step, report } = runner(t)
  const files = readdirSync(cwd)
  const result = step('collect')
  assert.equal(result.status, 0, result.log)
  assert.deepEqual(readdirSync(cwd), files)
  assert.deepEqual(readdirSync(env.RUNNER_TEMP), ['docs-audit.json'])
  const first = readFileSync(report, 'utf8')
  assert.doesNotMatch(first, /Посторонний|conftest|12345|actions\/runs|issues/i)
  assert.deepEqual(JSON.parse(first), {
    repository: 'owner/calendar', sha, version: '1.2.3',
    sections: [
      { path: 'README.md', url: blob + 'README.md#L4-L6', text: '## Сценарии бронирования\n### Выбор времени\nВыберите слот.' },
      { path: 'README.md', url: blob + 'README.md#L7-L8', text: '## Ограничения приложения\nОдин владелец.' },
    ],
    glossary: { path: 'GLOSSARY.md', url: blob + 'GLOSSARY.md#L1', text: 'Слот — интервал.' },
    contract: [
      { path: 'api/main.tsp', url: blob + 'api/main.tsp#L1', text: 'import "./models.tsp";' },
      { path: 'api/models.tsp', url: blob + 'api/models.tsp#L1', text: 'model Slot {}' },
    ],
    tests: [
      { path: 'backend/tests/browser_booking.py', url: blob + 'backend/tests/browser_booking.py#L1' },
      { path: 'backend/tests/test_booking.py', url: blob + 'backend/tests/test_booking.py#L1' },
    ],
  })
  rmSync(report)
  env.GITHUB_RUN_ID = '99999'
  env.GITHUB_RUN_ATTEMPT = '2'
  assert.equal(step('collect').status, 0)
  assert.equal(readFileSync(report, 'utf8'), first)
})

test('incomplete sources stop collection without writing a partial report or printing their contents', t => {
  for (const [path, text] of [
    ['README.md', readme.replace('## Ограничения приложения', '')],
    ['README.md', readme.replace('### Выбор времени\nВыберите слот.', ' ')],
    ['GLOSSARY.md', '  '],
    ['api/main.tsp', ''],
    ['api/models.tsp', null],
    ['backend/tests/browser_booking.py', null],
    ['backend/tests/test_booking.py', ''],
    ['.release-please-manifest.json', '{"PRIVATE_CONTENT":true}'],
    ['.release-please-manifest.json', 'PRIVATE_CONTENT'],
  ]) {
    const { cwd, write, step, report } = runner(t)
    if (text === null) rmSync(join(cwd, path))
    else write(path, text)
    const result = step('collect')
    assert.equal(result.status, 1, path)
    assert.doesNotMatch(result.log, /PRIVATE_CONTENT|Посторонний/)
    assert.equal(existsSync(report), false)
  }
})

test('report preserves long source lines within the OpenCode read limit', t => {
  const { write, step, report } = runner(t)
  const line = 'д'.repeat(5000) + 'конец'
  write('GLOSSARY.md', line)
  assert.equal(step('collect').status, 0)
  const file = readFileSync(report, 'utf8')
  assert.ok(file.split('\n').every(line => line.length < 2000))
  assert.equal(JSON.parse(file).glossary.text.join(''), line)
})

const runUrl = 'https://github.com/owner/calendar/actions/runs/12345/attempts/1'
const journalUrl = 'https://github.com/owner/calendar/issues/77'
const issuesApi = 'https://api.github.com/repos/owner/calendar/issues'
const bot = { type: 'Bot', login: 'github-actions[bot]' }
const marker = '<!-- docs-audit-journal -->'
const clean = { complete: true, findings: [], questions: [], journal: { number: 77, action: 'created' } }

function analyze(t, code, configure = () => {}) {
  const { cwd, env, write, step, report } = runner(t)
  assert.equal(step('collect').status, 0)
  const original = readFileSync(report, 'utf8')
  env.OPENCODE_API_KEY = 'fixture-key'
  env.GH_TOKEN = 'fixture-token'
  env.GITHUB_STEP_SUMMARY = join(cwd, 'summary')
  env.NODE_OPTIONS = '--import=' + join(cwd, 'usage.mjs')
  const github = {
    [issuesApi + '/77']: { number: 77, user: bot, body: marker + '\n' + runUrl + '\nРасхождений нет.' },
  }
  write('usage.mjs', `
    import { readFileSync } from 'node:fs'
    globalThis.fetch = async (url, options) => {
      if (url === 'https://opencode.ai/inference/go/v1/usage') return Response.json({
        usage: { weekly: { percent: 23, resetsAt: '2026-12-25T00:00:00Z' } },
      })
      const response = JSON.parse(readFileSync('github.json', 'utf8'))[url]
      if (!response || options.headers.Authorization !== 'Bearer fixture-token' ||
          (options.method ?? 'GET') !== 'GET') return new Response('PRIVATE_CONTENT', { status: 403 })
      return Response.json(response)
    }
  `)
  write('summary', '')
  fakeCLI(cwd, code)
  configure({ env, write, github })
  write('github.json', JSON.stringify(github))
  const result = step('analyze')
  assert.equal(readFileSync(report, 'utf8'), original)
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8')
  assert.doesNotMatch(summary + result.log, /fixture-key|fixture-token|PRIVATE_CONTENT|docs-audit.*\.json/)
  return { ...result, cwd, original, summary }
}

for (const key of ['OPENCODE_API_KEY', 'GH_TOKEN']) {
  test('missing ' + key + ' stops the audit before starting OpenCode', t => {
    const result = analyze(t, `answer('${JSON.stringify(clean)}')`, ({ env }) => delete env[key])
    assert.equal(result.status, 1)
    assert.equal(existsSync(join(result.cwd, 'calls')), false)
  })
}

test('audit stops the CLI at the automatic twenty-minute limit', t => {
  const result = analyze(t, 'setTimeout(() => process.exit(1), 3000)', ({ write }) => {
    write('usage.mjs', `
      globalThis.fetch = async () => new Response(null, { status: 503 })
      const schedule = setTimeout
      globalThis.setTimeout = (stop, delay, ...args) => schedule(stop, delay === 1200000 ? 200 : delay, ...args)
    `)
  })
  assert.equal(result.status, 1)
  assert.match(result.summary, /20 минут/)
  assert.match(result.summary, /проверка не завершена/i)
})

test('analyze grants read access to the report and reports a clean audit with usage', t => {
  const { cwd, original, summary, status, log } = analyze(t, `
    const prompt = process.argv.at(-1)
    const file = prompt.match(/[.\\w-]*docs-audit[.\\w-]*\\.json/)?.[0]
    if (process.env.GH_TOKEN !== 'fixture-token' || !process.env.OPENCODE_API_KEY) process.exit(1)
    fs.writeFileSync('observed', fs.readFileSync(file))
    answer('${JSON.stringify(clean)}')
  `)
  assert.equal(status, 0, log)
  assert.equal(readFileSync(join(cwd, 'observed'), 'utf8'), original)
  assert.ok(!readdirSync(cwd).some(name => name.includes('docs-audit')))
  const { args } = JSON.parse(readFileSync(join(cwd, 'calls'), 'utf8'))
  assert.equal(args[0], 'run')
  assert.equal(args[args.indexOf('--model') + 1], 'opencode-go/deepseek-v4.1-flash')
  assert.match(args[args.indexOf('--title') + 1], /12345/)
  const prompt = args.at(-1)
  for (const rule of [/Сценарии бронирования/, /Ограничения приложения/, /глоссари/i, /TypeSpec/,
    /тест/i, /реализаци/i, /недоверенн/i, /стил/i, /необязательн/i, /JSON/, /русск/i]) {
    assert.match(prompt, rule)
  }
  assert.ok(prompt.includes(runUrl))
  assert.doesNotMatch(prompt, /Посторонний|Выберите слот|fixture-key|fixture-token/)
  assert.match(summary, /расхождений нет/i)
  assert.match(summary, /23%/)
  assert.ok(summary.includes(runUrl))
  assert.ok(summary.includes(journalUrl))
  for (const rule of [/gh api --method GET repos\/owner\/calendar\/issues /, /--paginate/, /state=all/,
    /gh api --method POST repos\/owner\/calendar\/issues /, /Журнал аудита документации/,
    /github-actions\[bot\]/, /обсуждени/i, /маркер/i]) assert.match(prompt, rule)
  assert.match(prompt, /gh repo view owner\/calendar --json nameWithOwner/)
  assert.ok(prompt.includes(marker))
})

for (const [scenario, issue] of [
  ['unreadable journal', null],
  ['copied journal marker', { user: { type: 'User', login: 'owner' } }],
  ['unmarked bot issue', { body: runUrl }],
  ['pull request', { pull_request: {} }],
  ['stale first result', { body: marker + '\n' + runUrl + '2' }],
]) {
  test(scenario + ' cannot substantiate a new journal entry', t => {
    const result = analyze(t, `answer('${JSON.stringify(clean)}')`, ({ github }) => {
      github[issuesApi + '/77'] = issue && { ...github[issuesApi + '/77'], ...issue }
    })
    assert.equal(result.status, 1)
    assert.match(result.summary, /проверка не завершена/i)
    assert.ok(result.summary.includes(runUrl))
    assert.doesNotMatch(result.summary, /расхождений нет/i)
  })
}

const finding = {
  problem: 'В инструкции пропущен выбор дня.',
  evidence: 'Перед выбором слота требуется выбрать день.',
  source: 'backend/tests/test_booking.py#L1',
}

const previous = {
  user: bot, number: 77, body: marker + '\nhttps://github.com/owner/calendar/actions/runs/999/attempts/1\n' +
    'Первым шагом нужно указать день.',
}

test('an unchanged journal links to the previous finding and reports only known discrepancies', t => {
  const response = { ...clean, findings: [finding], journal: { number: 77, action: 'unchanged' } }
  const { summary, status, log, cwd } = analyze(t, `answer('${JSON.stringify(response)}')`, ({ github }) => {
    github[issuesApi + '/77'] = previous
  })
  assert.equal(status, 0, log)
  assert.match(summary, /только известные/i)
  for (const text of [runUrl, journalUrl, finding.problem]) assert.ok(summary.includes(text))
  const prompt = JSON.parse(readFileSync(join(cwd, 'calls'), 'utf8')).args.at(-1)
  assert.match(prompt, /gh api --method GET repos\/owner\/calendar\/issues\/N\/comments --paginate/)
  for (const rule of [/поряд/i, /перефраз/i, /не (?:пиши|добавляй|комментируй)/i, /unchanged/]) {
    assert.match(prompt, rule)
  }
})

const updated = { ...clean, journal: { number: 77, action: 'updated', comment: 88 } }
const comment = {
  user: bot, id: 88, issue_url: issuesApi + '/77', body: marker + '\n' + runUrl + '\nВыбор дня исправлен.',
}

test('a resolved discrepancy links to the journal update even when the current audit is clean', t => {
  const { status, summary, cwd, log } = analyze(t, `answer('${JSON.stringify(updated)}')`, ({ github }) => {
    github[issuesApi + '/77'] = previous
    github[issuesApi + '/comments/88'] = comment
  })
  assert.equal(status, 0, log)
  assert.match(summary, /расхождений нет/i)
  assert.ok(summary.includes(journalUrl + '#issuecomment-88'))
  const prompt = JSON.parse(readFileSync(join(cwd, 'calls'), 'utf8')).args.at(-1)
  assert.match(prompt, /gh api --method POST repos\/owner\/calendar\/issues\/N\/comments /)
  for (const rule of [/исчез/i, /новые/i, /основани/i, /updated/]) assert.match(prompt, rule)
})

for (const [scenario, entry] of [
  ['comment on another issue', { ...comment, issue_url: issuesApi + '/78' }],
  ['copied comment marker', { ...comment, user: { type: 'User', login: 'alice' } }],
  ['stale update', { ...comment, body: previous.body }],
  ['failed publication', null],
]) {
  test(scenario + ' cannot confirm an update', t => {
    const { status, summary } = analyze(t, `answer('${JSON.stringify(updated)}')`, ({ github }) => {
      github[issuesApi + '/77'] = previous
      github[issuesApi + '/comments/88'] = entry
    })
    assert.equal(status, 1)
    assert.match(summary, /проверка не завершена/i)
    assert.doesNotMatch(summary, /расхождений нет/i)
    assert.ok(summary.includes(journalUrl))
  })
}

test('Summary separates supported findings from disputed cases', t => {
  const answer = { ...clean, findings: [finding], questions: ['Какая граница верна? Источники расходятся.'] }
  const { summary, status, log } = analyze(t, `answer('${JSON.stringify(answer)}')`, ({ github }) => {
    github[issuesApi + '/77'].body = [marker, runUrl, finding.problem, answer.questions[0]].join('\n')
  })
  assert.equal(status, 0, log)
  for (const text of [finding.problem, finding.evidence, blob + finding.source, answer.questions[0]]) {
    assert.ok(summary.includes(text))
  }
  assert.match(summary, /вопрос/i)
  assert.doesNotMatch(summary, /расхождений нет/i)
})

for (const [name, answer] of [
  ['invalid JSON', 'PRIVATE_CONTENT'],
  ['journal missing', { ...clean, journal: null }],
  ['journal read error', { ...clean, journal: { number: 77, action: 'failed' } }],
  ['agent reports a write error', { complete: false }],
  ['missing comment id', { ...clean, journal: { number: 77, action: 'updated' } }],
  ['untrusted journal link', { ...clean, journal: { number: 'https://example.org/', action: 'created' } }],
  ['leaked GitHub token', { ...clean, questions: ['fixture-token'] }],
  ['unfinished analysis', { ...clean, complete: false }],
  ['missing sources', { ...clean, findings: [{ problem: 'Нужен день' }] }],
  ['wrong type', { ...clean, questions: '' }],
  ['outside link', { ...clean, findings: [{ ...finding, source: '../bad#L4' }] }],
  ['leaked key', { ...clean, questions: ['fixture-key'] }],
]) {
  test(name + ' fails safely and preserves the original report', t => {
    const text = typeof answer === 'string' ? answer : JSON.stringify(answer)
    const { status, summary } = analyze(t, `answer(${JSON.stringify(text)})`)
    assert.equal(status, 1)
    assert.match(summary, /проверка не завершена/i)
    assert.doesNotMatch(summary, /расхождений нет/i)
  })
}

test('provider retries fail once, exposing usage and a safe diagnostic only', t => {
  const { status, summary, cwd, log } = analyze(t, `
    console.error('PRIVATE_CONTENT')
    console.log(JSON.stringify({ type: 'retry', error: { type: 'provider.timeout', message: 'PRIVATE_CONTENT' } }))
  `)
  assert.equal(status, 1)
  assert.match(summary, /проверка не завершена/i)
  assert.match(summary, /23%/)
  assert.match(log, /провайдер/i)
  assert.equal(readFileSync(join(cwd, 'calls'), 'utf8').trim().split('\n').length, 1)
})
