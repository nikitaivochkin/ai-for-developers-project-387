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
const page = issuesApi + '?state=all&per_page=100&page='
const comments = issuesApi + '/77/comments?per_page=100&page='

function journalBody(keys, ...lines) {
  return [marker, '<!-- docs-audit-keys: ' + JSON.stringify(keys) + ' -->', ...lines].join('\n')
}

const clean = { complete: true, searchComplete: true, findings: [], questions: [], journal: { number: 77, action: 'created' } }

function reply(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return `answer(${JSON.stringify(text)})`
}

function analyze(t, code, configure = () => {}) {
  const { cwd, env, write, step, report } = runner(t)
  assert.equal(step('collect').status, 0)
  const original = readFileSync(report, 'utf8')
  env.OPENCODE_API_KEY = 'fixture-key'
  env.GH_TOKEN = 'fixture-token'
  env.GITHUB_STEP_SUMMARY = join(cwd, 'summary')
  env.NODE_OPTIONS = '--import=' + join(cwd, 'usage.mjs')
  const github = {
    [page + 1]: [],
    [comments + 1]: [],
    journal: { number: 77, user: bot, body: journalBody([], runUrl, 'Расхождений нет.') },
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
  let lastPage = 1
  while (github[page + lastPage]?.length === 100) lastPage++
  if (github.journal && github[page + lastPage]) {
    github[page + lastPage] = [...github[page + lastPage], github.journal]
  }
  write('github.json', JSON.stringify(github))
  const result = step('analyze')
  assert.equal(readFileSync(report, 'utf8'), original)
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8')
  assert.doesNotMatch(summary + result.log, /fixture-key|fixture-token|PRIVATE_CONTENT|docs-audit.*\.json/)
  return { ...result, cwd, original, summary }
}

for (const key of ['OPENCODE_API_KEY', 'GH_TOKEN']) {
  test('missing ' + key + ' stops the audit before starting OpenCode', t => {
    const result = analyze(t, reply(clean), ({ env }) => delete env[key])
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
    ${reply(clean)}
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
  ['empty journal result', { body: journalBody([], runUrl) }],
  ['stale first result', { body: journalBody([], runUrl + '2') }],
]) {
  test(scenario + ' cannot substantiate a new journal entry', t => {
    const result = analyze(t, reply(clean), ({ github }) => {
      github.journal = issue && { ...github.journal, ...issue }
    })
    assert.equal(result.status, 1)
    assert.match(result.summary, /проверка не завершена/i)
    assert.ok(result.summary.includes(runUrl))
    assert.doesNotMatch(result.summary, /расхождений нет/i)
  })
}

test('a second journal by the Actions bot makes the result ambiguous', t => {
  const { status, summary } = analyze(t, reply(clean), ({ github }) => {
    github[page + 1] = [{ ...previous, number: 42 }]
  })
  assert.equal(status, 1)
  assert.match(summary, /проверка не завершена/i)
})

const finding = {
  problem: 'В инструкции пропущен выбор дня.',
  evidence: 'Перед выбором слота требуется выбрать день.',
  source: 'backend/tests/test_booking.py#L1',
}

const known = { ...finding, key: 'booking.select-day', action: 'known', number: 81 }
const issueUrl = 'https://github.com/owner/calendar/issues/81'
const created = { ...finding, key: 'booking.select-day', action: 'created', number: 81 }
const publication = {
  number: 81, user: bot, state: 'open', labels: [{ name: 'needs-triage' }],
  body: [
    '<!-- docs-audit-finding:booking.select-day -->',
    'Календарь звонков 1.2.3. README «Выберите слот.»',
    'Нельзя выбрать слот без дня. Добавьте шаг выбора дня.',
    blob + finding.source, runUrl, 'docs-audit-1',
  ].join('\n'),
}

const previousRun = runUrl.replace('12345', '999')
const olderPublication = { ...publication, body: publication.body.replace(runUrl, previousRun) }

const previous = {
  user: bot, number: 77, body: journalBody(['f:booking.select-day'], previousRun, 'Первым шагом нужно указать день.'),
}

for (const [action, task] of [
  ['created', created], ['updated', known], ['unchanged', created], ['unchanged', known],
]) {
  test(action + ' journal missing a ' + task.action + ' finding makes publication incomplete', t => {
    const journal = { number: 77, action, comment: action === 'updated' ? 88 : undefined }
    const response = { ...clean, findings: [task], journal }
    const { status, summary } = analyze(t, reply(response), ({ github }) => {
      github[page + 1] = [task === created ? publication : olderPublication]
      if (action === 'updated') github[issuesApi + '/comments/88'] = comment
      if (action === 'unchanged') github.journal.body = journalBody([], previousRun, 'Расхождений нет.')
    })
    assert.equal(status, 1)
    assert.match(summary, /проверка не завершена/i)
    assert.ok(summary.includes(issueUrl))
    assert.ok(summary.includes(journalUrl))
  })
}

test('an unchanged journal links to the previous finding and reports only known discrepancies', t => {
  const response = { ...clean, findings: [known], journal: { number: 77, action: 'unchanged' } }
  const { summary, status, log, cwd } = analyze(t, reply(response), ({ github }) => {
    github.journal = previous
    github[page + 1] = [olderPublication]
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
  user: bot, id: 88, issue_url: issuesApi + '/77', body: journalBody([], runUrl, 'Выбор дня исправлен.'),
}

for (const resolved of [true, false]) {
  test('unchanged must match the last marked bot comment across pages, resolved=' + resolved, t => {
    const response = { ...clean, findings: resolved ? [] : [known], journal: { number: 77, action: 'unchanged' } }
    const { status, summary } = analyze(t, reply(response), ({ github }) => {
      github[page + 1] = [olderPublication]
      github.journal = previous
      github[comments + 1] = Array.from({ length: 100 }, (_, i) => ({ ...comment, id: i + 1, body: previous.body }))
      github[comments + 2] = [
        { ...comment, id: 101, body: journalBody([], previousRun, 'Исправлено.') },
        { ...comment, id: 102, body: previous.body, user: human.user },
        { ...comment, id: 103, body: 'Обсуждение' },
      ]
    })
    assert.equal(status, resolved ? 0 : 1)
    assert.ok(summary.includes(journalUrl))
  })
}

test('a resolved discrepancy links to the journal update even when the current audit is clean', t => {
  const { status, summary, cwd, log } = analyze(t, reply(updated), ({ github }) => {
    github.journal = previous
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
  ['comment without a result', { ...comment, body: journalBody([], runUrl) }],
  ['comment on another issue', { ...comment, issue_url: issuesApi + '/78' }],
  ['copied comment marker', { ...comment, user: { type: 'User', login: 'alice' } }],
  ['stale update', { ...comment, body: previous.body }],
  ['failed publication', null],
]) {
  test(scenario + ' cannot confirm an update', t => {
    const { status, summary } = analyze(t, reply(updated), ({ github }) => {
      github.journal = previous
      github[issuesApi + '/comments/88'] = entry
    })
    assert.equal(status, 1)
    assert.match(summary, /проверка не завершена/i)
    assert.doesNotMatch(summary, /расхождений нет/i)
    assert.ok(summary.includes(journalUrl))
  })
}

const question = { key: 'slot.window', text: "Какая граница верна для 'слота'? Источники расходятся." }

test('an unchanged journal cannot omit a disputed question', t => {
  const response = { ...clean, questions: [question], journal: { number: 77, action: 'unchanged' } }
  const { status, summary } = analyze(t, reply(response))
  assert.equal(status, 1)
  assert.ok(summary.includes(journalUrl))
})

test('Summary separates supported findings from disputed cases', t => {
  const answer = { ...clean, findings: [known], questions: [question] }
  const { summary, status, log } = analyze(t, reply(answer), ({ github }) => {
    github[page + 1] = [olderPublication]
    github.journal.body = journalBody(['q:slot.window', 'f:booking.select-day'], runUrl, finding.problem, question.text)
  })
  assert.equal(status, 0, log)
  for (const text of [finding.problem, finding.evidence, blob + finding.source, question.text]) {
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
  ['leaked GitHub token', { ...clean, questions: [{ ...question, text: 'fixture-token' }] }],
  ['unfinished analysis', { ...clean, complete: false }],
  ['wrong type', { ...clean, questions: '' }],
  ['leaked key', { ...clean, questions: [{ ...question, text: 'fixture-key' }] }],
]) {
  test(name + ' fails safely and preserves the original report', t => {
    const { status, summary } = analyze(t, reply(answer))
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

test('a new finding links the published incoming issue and journal in Summary', t => {
  const response = { ...clean, findings: [created] }
  const { status, summary, cwd, log } = analyze(t, reply(response), ({ github }) => {
    github[page + 1] = [publication]
    github.journal.body = journalBody(['f:booking.select-day'], runUrl, finding.problem, issueUrl)
  })
  assert.equal(status, 0, log)
  assert.ok(summary.includes(issueUrl))
  assert.ok(summary.includes(journalUrl))
  assert.doesNotMatch(summary, /только известные/i)
  const prompt = JSON.parse(readFileSync(join(cwd, 'calls'), 'utf8')).args.at(-1)
  for (const rule of [/needs-triage/, /docs-audit-1\b/, /docs-audit-finding:/, /цитат/i, /последств/i,
    /правк/i, /верси/i, /SHA/, /объедин/i, /ключ/i]) assert.match(prompt, rule)
  assert.doesNotMatch(prompt, /Не открывай отдельных задач|Не изменяй GitHub вне журнала/i)
})

for (const [scenario, issue] of [
  ['missing issue', null],
  ['copied finding marker', { user: { login: 'alice', type: 'User' } }],
  ['wrong key', { body: publication.body.replace('select-day', 'select-slot') }],
  ['PR', { pull_request: {} }],
  ['missing label', { labels: [] }],
  ['stale run', { body: publication.body.replace(runUrl, runUrl + '2') }],
  ['wrong artifact', { body: publication.body.replace('docs-audit-1', 'docs-audit-2') }],
  ['wrong commit', { body: publication.body.replace(sha, 'b'.repeat(40)) }],
]) {
  test(scenario + ' cannot confirm a newly created finding', t => {
    const response = { ...clean, findings: [created] }
    const { status, summary } = analyze(t, reply(response), ({ github }) => {
      github[page + 1] = issue ? [{ ...publication, ...issue }] : []
      github.journal.body = journalBody(['f:booking.select-day'], runUrl, finding.problem, issueUrl)
    })
    assert.equal(status, 1)
    assert.match(summary, /проверка не завершена/i)
  })
}

const human = {
  number: 81, state: 'open', user: { type: 'User', login: 'alice' }, labels: [],
  title: 'Описание выбора времени', body: 'В README забыли сказать, что сначала нужно выбрать день.',
}
const firstPage = Array.from({ length: 100 }, (_, i) => ({ number: 200 - i, pull_request: {} }))

function verifyUpdate(t, delays) {
  return analyze(t, reply(updated), ({ github, env, write }) => {
    github.journal = previous
    github[issuesApi + '/comments/88'] = comment
    // The last request reads the journal comment. All preceding requests read issue pages.
    for (let i = 1; i < delays.length - 1; i++) github[page + i] = firstPage
    github[page + (delays.length - 1)] = []
    env.NODE_OPTIONS += ' --import=./latency.mjs'
    write('latency.mjs', `
      const delays = ${JSON.stringify(delays)}
      const timers = []
      let now = 0
      AbortSignal.timeout = ms => {
        const controller = new AbortController()
        timers.push({ at: now + ms, controller })
        return controller.signal
      }
      const fetch = globalThis.fetch
      globalThis.fetch = async (url, options) => {
        if (url.startsWith('https://api.github.com/')) {
          now += delays.shift() ?? 0
          for (const { at, controller } of timers) {
            if (now >= at) controller.abort()
          }
          options.signal?.throwIfAborted()
        }
        return fetch(url, options)
      }
    `)
  })
}

test('GitHub verification gives the journal request its own ten seconds after reading issues', t => {
  const { status, summary, log } = verifyUpdate(t, [6_000, 9_999])
  assert.equal(status, 0, log)
  assert.ok(summary.includes(journalUrl + '#issuecomment-88'))
})

test('GitHub verification stops a single slow request even with time left for the audit', t => {
  const { status, summary } = verifyUpdate(t, [6_000, 10_001])
  assert.equal(status, 1)
  assert.match(summary, /проверка не завершена/i)
  assert.ok(summary.includes(journalUrl))
})

test('GitHub verification shares a thirty-second limit across issue pages and the journal', t => {
  const within = verifyUpdate(t, [8_000, 8_000, 8_000, 5_999])
  assert.equal(within.status, 0, within.log)
  const over = verifyUpdate(t, [8_000, 8_000, 8_000, 6_001])
  assert.equal(over.status, 1)
  assert.match(over.summary, /проверка не завершена/i)
  assert.ok(over.summary.includes(journalUrl))
})

for (const [scenario, source] of [['missing source', undefined], ['outside link', '../bad#L4']]) {
  test(scenario + ' invalidates an otherwise verified finding', t => {
    const response = { ...clean, findings: [{ ...known, source }] }
    const { status, summary } = analyze(t, reply(response), ({ github }) => {
      github[page + 1] = [human]
      github.journal.body = journalBody(['f:booking.select-day'], runUrl, finding.problem, issueUrl)
    })
    assert.equal(status, 1)
    assert.match(summary, /проверка не завершена/i)
  })
}

test('a human report on the second page is known even when the journal is new', t => {
  const response = { ...clean, findings: [known] }
  const { status, summary, cwd, log } = analyze(t, reply(response), ({ github }) => {
    github[page + 1] = firstPage
    github[page + 2] = [human]
    github.journal.body = journalBody(['f:booking.select-day'], runUrl, finding.problem, issueUrl)
  })
  assert.equal(status, 0, log)
  assert.ok(summary.includes(issueUrl))
  assert.match(summary, /только известные/i)
  const prompt = JSON.parse(readFileSync(join(cwd, 'calls'), 'utf8')).args.at(-1)
  for (const rule of [/pull_request/, /state=all/, /--paginate/, /\.title/, /\.state/, /\.labels/,
    /смысл/i, /без маркера/i, /реализаци/i, /searchComplete/]) assert.match(prompt, rule)
})

for (const [scenario, change] of [
  ['incomplete search', { searchComplete: false }],
  ['missing search status', { searchComplete: undefined }],
  ['missing action and key', { findings: [finding] }],
  ['unexpected action', { findings: [{ ...known, action: 'reopened' }] }],
  ['repeated key', { findings: [known, { ...known, number: 82 }] }],
  ['missing key', { findings: [{ ...known, key: '' }] }],
  ['malformed number', { findings: [{ ...known, number: '81' }] }],
  ['journal as finding', { findings: [{ ...known, number: 77 }] }],
  ['mismatched bot key', { findings: [{ ...known, key: 'another' }] }],
]) {
  test(scenario + ' prevents a successful Summary', t => {
    const response = { ...clean, findings: [known], ...change }
    const { status, summary } = analyze(t, reply(response), ({ github }) => {
      github[page + 1] = [olderPublication, { ...human, number: 82 }]
      github.journal.body = journalBody(['f:booking.select-day'], runUrl, finding.problem, issueUrl)
    })
    assert.equal(status, 1)
    assert.match(summary, /проверка не завершена/i)
  })
}

test('an unreadable next page cannot substantiate a claimed match', t => {
  const response = { ...clean, findings: [known] }
  const { status, summary } = analyze(t, reply(response), ({ github }) => {
    github[page + 1] = firstPage
  })
  assert.equal(status, 1)
  assert.match(summary, /проверка не завершена/i)
})

const declined = { ...human, state: 'closed', labels: [{ name: 'wontfix' }] }
const completed = { ...human, number: 82, state: 'closed', state_reason: 'completed' }

for (const [issue, action, key] of [
  [declined, 'regression', 'r:booking.select-day'], [completed, 'wontfix', 'f:booking.select-day'],
]) {
  test('closed issue cannot be reported as ' + action + ' against the owner decision', t => {
    const response = { ...clean, findings: [{ ...known, number: issue.number, action }] }
    const { status, summary } = analyze(t, reply(response), ({ github }) => {
      github[page + 1] = [issue]
      github.journal.body = journalBody([key], runUrl, finding.problem, issueUrl)
    })
    assert.equal(status, 1)
    assert.match(summary, /проверка не завершена/i)
  })
}

test('a known issue returning after completion needs one journal update for the regression', t => {
  const findings = [{ ...known, action: 'regression' }]
  const unchanged = { ...clean, findings, journal: { number: 77, action: 'unchanged' } }
  const entry = { ...comment, body: journalBody(['r:booking.select-day'], runUrl, 'Возможная регрессия.', issueUrl) }
  function setup({ github }) {
    github[page + 1] = [{ ...completed, number: 81 }]
    github.journal = previous
  }
  const missed = analyze(t, reply(unchanged), setup)
  assert.equal(missed.status, 1)
  assert.match(missed.summary, /проверка не завершена/i)

  const recorded = analyze(t, reply({ ...updated, findings }), context => {
    setup(context)
    context.github[issuesApi + '/comments/88'] = entry
  })
  assert.equal(recorded.status, 0, recorded.log)
  assert.ok(recorded.summary.includes(journalUrl + '#issuecomment-88'))

  const repeat = analyze(t, reply(unchanged), context => {
    setup(context)
    context.env.GITHUB_RUN_ATTEMPT = '2'
    context.github[comments + 1] = [entry]
  })
  assert.equal(repeat.status, 0, repeat.log)
  assert.match(repeat.summary, /регресси/i)
})

test('closed findings distinguish a declined change from a possible regression', t => {
  const response = { ...clean, findings: [
    { ...known, action: 'wontfix' },
    { ...known, key: 'slot.duration', problem: 'Неверная длительность.', number: 82, action: 'regression' },
  ] }
  const { status, summary, cwd, log } = analyze(t, reply(response), ({ github }) => {
    github[page + 1] = [declined, completed]
    github.journal.body = journalBody(['f:booking.select-day', 'r:slot.duration'], runUrl, finding.problem, issueUrl)
  })
  assert.equal(status, 0, log)
  assert.ok(summary.includes(issueUrl))
  assert.ok(summary.includes('https://github.com/owner/calendar/issues/82'))
  assert.match(summary, /wontfix/i)
  assert.match(summary, /регресси/i)
  const prompt = JSON.parse(readFileSync(join(cwd, 'calls'), 'utf8')).args.at(-1)
  for (const rule of [/wontfix/, /регресси/i, /не переоткрывай/i]) assert.match(prompt, rule)
})

test('new evidence links to the comment on an existing human issue', t => {
  const response = { ...clean, findings: [{ ...known, action: 'commented', comment: 99 }] }
  const { status, summary, cwd, log } = analyze(t, reply(response), ({ github }) => {
    github[page + 1] = [human]
    github.journal.body = journalBody(['f:booking.select-day'], runUrl, finding.problem, issueUrl)
    github[issuesApi + '/comments/99'] = {
      user: bot, id: 99, issue_url: issuesApi + '/81', body: 'Новое доказательство\n' + runUrl,
    }
  })
  assert.equal(status, 0, log)
  assert.ok(summary.includes(issueUrl + '#issuecomment-99'))
  const prompt = JSON.parse(readFileSync(join(cwd, 'calls'), 'utf8')).args.at(-1)
  for (const rule of [/существен/i, /обсуждени/i, /commented/]) assert.match(prompt, rule)
})

test('a journal comment cannot substantiate publication of evidence on a finding', t => {
  const response = { ...clean, findings: [{ ...known, action: 'commented', comment: 88 }] }
  const { status, summary } = analyze(t, reply(response), ({ github }) => {
    github[page + 1] = [human]
    github.journal.body = journalBody(['f:booking.select-day'], runUrl, finding.problem, issueUrl)
    github[issuesApi + '/comments/88'] = comment
  })
  assert.equal(status, 1)
  assert.match(summary, /проверка не завершена/i)
})

const batch = ['day', 'time', 'owner', 'window'].map((key, i) => ({ ...created, key, number: 81 + i }))
const publications = batch.map(({ key, number }) => ({
  ...publication, number, body: publication.body.replace('booking.select-day', key),
}))

for (const [scenario, findings] of [
  ['all publications omitted', []],
  ['fourth omitted', batch.slice(0, 3)],
  ['fourth called known', [...batch.slice(0, 3), { ...batch[3], action: 'known' }]],
]) {
  test(scenario + ' cannot hide new issues published during this attempt', t => {
    const { status, summary } = analyze(t, reply({ ...clean, findings }), ({ github }) => {
      github[page + 1] = publications
      github.journal.body = journalBody(findings.map(item => 'f:' + item.key), runUrl, 'Итог проверки.')
    })
    assert.equal(status, 1)
    assert.match(summary, /проверка не завершена/i)
  })
}

test('the limit excludes the journal but rejects a fourth new issue', t => {
  const response = { ...clean, findings: batch }
  const { status, summary } = analyze(t, reply(response), ({ github }) => {
    github[page + 1] = publications
    github.journal.body = journalBody(['f:owner', 'f:day', 'f:time', 'f:window'], runUrl, 'Найдены четыре проблемы.')
  })
  assert.equal(status, 1)
  assert.match(summary, /проверка не завершена/i)
})

test('three issues and a new journal leave overflow visible without a fabricated issue link', t => {
  const deferred = { ...finding, key: 'window', action: 'deferred', problem: 'Нет границы окна.' }
  const response = { ...clean, findings: [...batch.slice(0, 3), deferred] }
  const { status, summary, log } = analyze(t, reply(response), ({ github }) => {
    github[page + 1] = publications.slice(0, 3)
    github.journal.body = journalBody(['f:owner', 'f:day', 'f:time', 'f:window'], runUrl, deferred.problem)
  })
  assert.equal(status, 0, log)
  assert.match(summary, /лимит/i)
  assert.ok(summary.includes(deferred.problem))
  assert.ok(summary.includes(journalUrl))
  assert.ok(summary.includes('https://github.com/owner/calendar/issues/83'))
  assert.doesNotMatch(summary, /undefined|issues\/84/)
})

test('a reported gh failure keeps verified links after creation without trusting model text', t => {
  const { status, summary } = analyze(t, reply({ complete: false }), ({ github }) => {
    github[page + 1] = [publication, { ...publication, number: 82, user: human.user }, ...firstPage.slice(2)]
    github[page + 2] = [{ ...olderPublication, number: 83 }]
    github.journal = previous
  })
  assert.equal(status, 1)
  assert.match(summary, /проверка не завершена/i)
  assert.doesNotMatch(summary, /корректн|issues\/8[23]|расхождений нет/i)
  for (const url of [runUrl, journalUrl, issueUrl]) assert.ok(summary.includes(url))
})

test('a failed journal update keeps the verified issue link and a retry can record the same issue', t => {
  const existing = { ...previous, body: journalBody([], previousRun, 'Расхождений нет.') }
  const published = [publication]
  const first = { ...updated, findings: [created] }
  const failure = analyze(t, reply(first), ({ github }) => {
    github[page + 1] = published
    github.journal = existing
  })
  assert.equal(failure.status, 1)
  assert.match(failure.summary, /проверка не завершена/i)
  assert.ok(failure.summary.includes(issueUrl))

  const second = { ...updated, findings: [known] }
  const retry = analyze(t, reply(second), ({ github, env }) => {
    env.GITHUB_RUN_ATTEMPT = '2'
    github[page + 1] = published
    github.journal = existing
    github[issuesApi + '/comments/88'] = {
      ...comment, body: journalBody(['f:booking.select-day'], runUrl.replace('attempts/1', 'attempts/2'), issueUrl, finding.problem),
    }
  })
  assert.equal(retry.status, 0, retry.log)
  assert.match(retry.summary, /только известные/i)
  assert.ok(retry.summary.includes(issueUrl))
  assert.ok(retry.summary.includes(journalUrl + '#issuecomment-88'))
})

test('an older bot finding with the same key invalidates a claimed new publication', t => {
  const response = { ...clean, findings: [created] }
  const { status, summary } = analyze(t, reply(response), ({ github }) => {
    github[page + 1] = [publication, ...firstPage.slice(1)]
    github[page + 2] = [{ ...publication, number: 44, body: publication.body.replace(runUrl, 'old') }]
    github.journal.body = journalBody(['f:booking.select-day'], runUrl, finding.problem, issueUrl)
  })
  assert.equal(status, 1)
  assert.match(summary, /проверка не завершена/i)
})
