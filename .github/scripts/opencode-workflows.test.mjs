import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { parse, stringify } from 'yaml'

const directory = new URL('../workflows/', import.meta.url)
const entry = 'opencode.yml'
const session = 'opencode-session.yml'
const triage = 'opencode-triage.yml'
const audit = 'opencode-audit.yml'

function workflow(file) {
  const contents = readFileSync(new URL(file, directory), 'utf8')
  try {
    return parse(contents, { version: '1.2', uniqueKeys: true })
  } catch (error) {
    assert.fail(file + ' invalid YAML ' + error.code + ' at line ' + error.linePos?.[0].line)
  }
}

const config = {
  others: Object.fromEntries(readdirSync(directory)
    .filter(file => /\.ya?ml$/i.test(file) && ![entry, session, triage, audit, 'opencode-review.yml'].includes(file))
    .map(file => [file, workflow(file)])),
  triage: workflow(triage),
  entry: workflow(entry),
  session: workflow(session),
  agent: JSON.parse(readFileSync(new URL('../../opencode.json', import.meta.url), 'utf8')),
}

const writeComments = { contents: 'read', issues: 'write', 'pull-requests': 'write' }
const token = { GH_TOKEN: '${{ github.token }}' }
const source = { BASE_SHA: '${{ needs.agent.outputs.sha }}', BRANCH: '${{ needs.agent.outputs.branch }}' }
const owner = 'github.triggering_actor == github.repository_owner'
const created = { types: ['created'] }

// Compare the complete guard, keeping quoted strings and token boundaries intact.
function condition(value) {
  return value.trim().replace(/^\$\{\{([\s\S]*)\}\}$/, '$1')
    .match(/'(?:''|[^'])*'|[\w.-]+|==|!=|&&|\|\||[^\s]/g)
}

// Only simple context references are used for these inputs, never computed expressions.
function references(values) {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [
    key, typeof value === 'string' ? value.replace(/\$\{\{\s*([\w.-]+)\s*\}\}/g, '${{ $1 }}') : value,
  ]))
}

// Reject extra execution options (including env, defaults and continue-on-error).
// Report the rule only, never print the supplied command or credentials.
function fields(where, actual, expected) {
  for (const key of Object.keys(expected)) {
    let value = actual[key]
    if (['env', 'with', 'secrets', 'outputs', 'concurrency'].includes(key) && value && typeof value === 'object') {
      value = references(value)
    }
    const wanted = expected[key]
    const rule = where + ' ' + key
    if (key === 'env' && value?.OPENCODE_CONFIG_CONTENT) {
      // Actions expands the raw string before JSON parsing can hide duplicate keys.
      const raw = value.OPENCODE_CONFIG_CONTENT
      const repository = '${{ github.repository }}'
      const parts = typeof raw === 'string' ? raw.split(repository) : []
      const allowed = JSON.stringify(wanted.OPENCODE_CONFIG_CONTENT ?? {}).split(repository)
      assert.ok(parts.length === allowed.length && raw.includes('${{ github.workspace }}') &&
        !parts.join('').replace('${{ github.workspace }}', '').includes('${{'), rule + ' config expressions')
      try {
        value = { ...value, OPENCODE_CONFIG_CONTENT: JSON.parse(raw) }
      } catch {
        assert.fail(rule + ' invalid OPENCODE_CONFIG_CONTENT')
      }
    }
    if (key === 'if') {
      assert.ok(typeof value === 'string' && isDeepStrictEqual(condition(value), condition(wanted)), rule)
    } else if (key === 'needs') {
      assert.ok(isDeepStrictEqual([].concat(value).sort(), [].concat(wanted).sort()), rule)
    } else {
      assert.ok(isDeepStrictEqual(value, wanted), rule)
    }
  }
  for (const key of Object.keys(actual)) {
    if (where !== 'opencode.json' && key === 'name' && typeof actual.name === 'string' && !actual.name.includes('${{')) continue
    assert.ok(Object.hasOwn(expected, key), where + ' unexpected ' + key)
  }
}

function jobs(file, { jobs, ...workflow }, on, ids) {
  for (const id of ids) assert.ok(jobs?.[id], file + ' missing job ' + id)
  assert.equal(Object.keys(jobs).length, ids.length, file + ' unexpected job')
  const title = 'OpenCode manual #${{ github.event.issue.number || github.event.pull_request.number }} ${{ github.event_name }}-${{ github.event.comment.id }}'
  fields(file, workflow, { on, permissions: {}, ...(file === entry ? { 'run-name': title } : {}) })
  return jobs
}

function runner(where, { steps, ...job }, minutes, permissions, rules) {
  fields(where, job, { 'runs-on': 'ubuntu-latest', 'timeout-minutes': minutes, permissions, ...rules })
  assert.ok(Array.isArray(steps), where + ' steps')
}

const controller = 'node control/.github/scripts/opencode.mjs '
const attempt = 'edits-${{ github.run_attempt }}'
const version = /^\d+\.\d+\.\d+$/

// Keep command boundaries and whitespace inside quoted arguments.
function shell(script) {
  return script.split('\n').map(line => line.trim())
    .filter(line => line && (!line.startsWith('#') || line.includes('${{')))
    .map(line => line.replace(/'[^']*'|"[^"]*"|[ \t]+/g, part => part.trim() ? part : ' '))
    .join('\n')
}

function steps(where, job) {
  const remaining = new Set(job.steps)
  assert.equal(remaining.size, job.steps.length, where + ' duplicate step')
  function take(label, step, expected) {
    assert.ok(step && remaining.delete(step), where + ' ' + label)
    fields(where + ' ' + label, step, expected)
    return job.steps.indexOf(step)
  }
  function action(name, inputs, options = {}) {
    const sameAction = step => step.uses?.startsWith(name + '@') &&
      (name !== 'actions/checkout' || step.with?.path === inputs.path)
    const step = job.steps.find(sameAction)
    const uses = step?.uses
    assert.ok(uses && /^[a-f0-9]{40}$/i.test(uses.slice(name.length + 1)), where + ' ' + name + ' pinned SHA')
    return take(name, step, { uses, with: inputs, ...options })
  }
  function run(label, command, options = {}) {
    const step = job.steps.find(step => typeof step.run === 'string' && shell(step.run) === command)
    return take(label, step, { run: step?.run, ...options })
  }
  function script(mode, options) {
    return run(mode, controller + mode, options)
  }
  function before(first, second, rule) {
    assert.ok(first < second, where + ' ' + rule)
  }
  const admission = where === entry + ' authorize'
  const sessionJob = where.startsWith(session + ' ')
  const deadline = where === session + ' agent' ? { 'timeout-minutes': 2 } : {}
  const control = action('actions/checkout', {
    'persist-credentials': false,
    ...(admission || sessionJob ? { ref: 'refs/heads/master' } : {}),
    ...(where.startsWith('review ') ? { ref: '${{ github.sha }}' } : {}),
    ...(sessionJob ? { path: 'control' } : {}),
  }, sessionJob ? { id: 'checkout', ...deadline } : {})
  const node = action('actions/setup-node', { 'node-version': 24, 'package-manager-cache': false }, deadline)
  function download() {
    return action('actions/download-artifact', {
      name: 'edits-${{ needs.agent.outputs.attempt }}', path: '${{ runner.temp }}/edits',
    })
  }
  function done() {
    assert.equal(remaining.size, 0, where + ' unexpected step')
  }
  return { control, node, action, run, script, before, download, done }
}

function admissionSteps(job) {
  const { control, node, run, before, done } = steps(entry + ' authorize', job)
  const authorize = run('authorize', 'node .github/scripts/opencode.mjs authorize', { id: 'check', env: token })
  before(Math.max(control, node), authorize, 'trusted controller before admission')
  done()
}

function agentSteps(job) {
  const where = session + ' agent'
  const { control, node, action, run, script, before, done } = steps(where, job)
  const fallback = run('checkout failure', [
    'path="issues/$NUMBER/comments"',
    'if [[ "$GITHUB_EVENT_NAME" == "pull_request_review_comment" ]]; then',
    'path="pulls/$NUMBER/comments/$ROOT/replies"',
    'fi',
    'url="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/attempts/$GITHUB_RUN_ATTEMPT"',
    'gh api --silent "repos/$GITHUB_REPOSITORY/$path" -f "body=infra — Не удалось загрузить контроллер. [Запуск Actions]($url)"',
  ].join('\n'), {
    if: "!cancelled() && steps.checkout.outcome == 'failure' && " + owner,
    'timeout-minutes': 1,
    env: {
      ...token, NUMBER: '${{ github.event.issue.number || github.event.pull_request.number }}',
      ROOT: '${{ github.event.comment.in_reply_to_id || github.event.comment.id }}',
    },
  })
  before(control, fallback, 'checkout before fallback')
  const admit = script('admit', {
    name: 'OpenCode admission', id: 'budget', 'timeout-minutes': 3,
    env: { ...token, OPENCODE_LIMIT_ONE_PR: '${{ vars.OPENCODE_LIMIT_ONE_PR }}' },
  })
  const target = script('target', { id: 'target', env: token, 'timeout-minutes': 1 })
  const work = action('actions/checkout', {
    path: 'work', ref: '${{ steps.target.outputs.sha }}', 'persist-credentials': false,
  }, { 'timeout-minutes': 2 })
  const commands = job.steps.filter(step => typeof step.run === 'string').map(step => shell(step.run))
  const cli = commands.find(line => line.startsWith('npm install --global @opencode/cli@'))
  const cliVersion = cli?.match(/@opencode\/cli@([\d.]+)/)?.[1]
  assert.ok(version.test(cliVersion), where + ' pinned CLI')
  const install = run('install CLI', 'npm install --global @opencode/cli@' + cliVersion, { 'timeout-minutes': 2 })
  const skills = commands.find(line => line.startsWith('npx --yes skills@'))
  const installer = skills?.match(/skills@([\d.]+)/)?.[1]
  const sha = skills?.match(/mattpocock\/skills#([a-f0-9]{40})/i)?.[1]
  assert.ok(version.test(installer) && sha, where + ' pinned skills')
  const add = run('install skills', [
    "npx --yes skills@" + installer + " add 'mattpocock/skills#" + sha + "' --skill '*' --agent opencode --global --yes",
    'for id in to-spec to-tickets implement-spec; do',
    'test -s "$HOME/.agents/skills/$id/SKILL.md"',
    'done',
  ].join('\n'), { 'timeout-minutes': 2 })
  const verify = script('verify', {
    'timeout-minutes': 1,
    env: { ...token, BASE_SHA: '${{ steps.target.outputs.sha }}', BRANCH: '${{ steps.target.outputs.branch }}' },
  })
  const model = script('run work', {
    id: 'run', 'timeout-minutes': 92,
    env: {
      ...token,
      ADMISSION: '${{ steps.budget.outputs.admission }}',
      OPENCODE_API_KEY: '${{ secrets.OPENCODE_API_KEY }}',
      OPENCODE_CONFIG: '${{ github.workspace }}/control/opencode.json',
      OPENCODE_CONFIG_CONTENT: {
        permissions: [{ action: 'question', resource: '*', effect: 'deny' }],
        plugins: ['file://${{ github.workspace }}/control/.github/scripts/no-retry'],
      },
    },
  })
  const upload = action('actions/upload-artifact', {
    name: attempt, path: '${{ runner.temp }}/changes.patch\n${{ runner.temp }}/publication.json', 'if-no-files-found': 'error', 'retention-days': 1,
  }, { if: "steps.run.outputs.changed == 'true'", 'timeout-minutes': 2 })
  const reply = script('reply', {
    if: "!cancelled() && steps.checkout.outcome == 'success' && (failure() || steps.run.outputs.changed != 'true')",
    'timeout-minutes': 2,
    env: {
      ...token, AGENT_OUTCOME: '${{ job.status }}', RUN_FAILURE: '${{ steps.run.outputs.failure }}',
      ADMISSION_FAILURE: '${{ steps.budget.outputs.failure }}',
    },
  })
  before(Math.max(control, node), admit, 'trusted controller before budget')
  before(admit, Math.min(target, work, install, add), 'budget before preparation')
  assert.ok(job.steps.reduce((sum, step) => sum + step['timeout-minutes'], 0) < job['timeout-minutes'],
    'allow time for all preparation, the model and the independent reply')
  before(target, work, 'target before work')
  before(node, Math.min(install, add), 'Node before installs')
  before(Math.max(work, install, add), verify, 'verify after setup')
  before(verify, model, 'verify before model key')
  before(model, upload, 'model before upload')
  before(upload, reply, 'upload before reply')
  done()
}

function checkSteps(job) {
  const where = session + ' check'
  const { control, node, action, script, run, download, before, done } = steps(where, job)
  const candidate = action('actions/checkout', {
    path: 'candidate', ref: source.BASE_SHA, 'persist-credentials': false,
  })
  const prepare = script('prepare candidate', { id: 'prepare', env: source })
  const miseVersion = job.steps.find(step => step.uses?.startsWith('jdx/mise-action@'))?.with?.version
  assert.ok(version.test(miseVersion), where + ' pinned mise')
  const mise = action('jdx/mise-action', { version: miseVersion, working_directory: 'candidate', cache: false })
  const cwd = { 'working-directory': 'candidate' }
  const setup = run('setup', 'mise run setup', cwd)
  const chromium = run('Chromium', 'mise exec -- uv run --directory backend --locked playwright install-deps chromium', cwd)
  const compare = run('compare', 'mise exec -- node ../control/.github/scripts/compare.mjs .', {
    id: 'compare', ...cwd, if: "steps.prepare.outputs.comparison == 'true'",
    env: { BASE_SHA: source.BASE_SHA, EXPECTED_SHA: '${{ steps.prepare.outputs.sha }}' },
  })
  const report = action('actions/upload-artifact', {
    name: 'comparison-${{ steps.prepare.outputs.sha }}-${{ github.run_attempt }}',
    path: '${{ runner.temp }}/comparison', 'if-no-files-found': 'error',
  }, { id: 'report', if: "!cancelled() && (steps.compare.outcome == 'success' || steps.compare.outcome == 'failure')" })
  const clean = 'test "$(git rev-parse HEAD)" = "$EXPECTED_SHA"\ntest -z "$(git status --short)"'
  const check = run('mise run check', [clean, 'mise run check', clean].join('\n'), {
    ...cwd, env: { EXPECTED_SHA: '${{ steps.prepare.outputs.sha }}' },
  })
  before(Math.max(control, node, candidate, download()), prepare, 'prepare checked-out candidate with patch')
  before(prepare, mise, 'commit before mise')
  before(mise, setup, 'mise before setup')
  before(setup, chromium, 'setup before Chromium')
  before(chromium, compare, 'setup before comparison')
  before(compare, report, 'comparison before report')
  before(report, check, 'report before full check')
  done()
}

function publishSteps(job) {
  const { control, node, action, run, script, download, before, done } = steps(session + ' publish', job)
  const guard = run('require check', 'exit 1', { if: "needs.check.result != 'success' || needs.check.outputs.sha == ''" })
  const verify = script('verify', { env: token })
  const send = action('actions/checkout', {
    path: 'send', ref: source.BASE_SHA, token: '${{ secrets.AGENT_GITHUB_TOKEN }}', 'persist-credentials': true,
  })
  const push = script('push send', { id: 'push', env: token })
  const create = script('create', {
    id: 'create', if: "github.event_name == 'issue_comment' && !github.event.issue.pull_request",
    env: { GH_TOKEN: '${{ secrets.AGENT_GITHUB_TOKEN }}' },
  })
  const update = script('update', {
    id: 'update', if: "github.event_name == 'pull_request_review_comment' || github.event.issue.pull_request", env: token,
  })
  const reply = script('reply', {
    if: "!cancelled() && steps.checkout.outcome == 'success'",
    env: {
      ...token, AGENT_OUTCOME: '${{ job.status }}', CHECK_OUTCOME: '${{ needs.check.result }}',
      RUN_FAILURE: '${{ needs.check.outputs.failure || steps.push.outputs.failure || steps.create.outputs.failure || steps.update.outputs.failure }}',
      ANSWER: '${{ needs.agent.outputs.answer }}', PR_URL: '${{ steps.create.outputs.url }}',
    },
  })
  before(guard, send, 'require check before send')
  before(Math.max(control, node), guard, 'controller available to report failure')
  before(Math.max(guard, download()), verify, 'check and patch before verify')
  before(verify, send, 'verify before PAT')
  before(send, push, 'checkout before push')
  before(push, Math.min(create, update), 'push before PR')
  before(Math.max(create, update), reply, 'PR before reply')
  done()
}

function checkOtherWorkflow(file, workflow) {
  for (const job of Object.values(workflow?.jobs ?? {})) {
    assert.ok(!/\/opencode-session\.yml(?:@|$)/i.test(job?.uses?.trim()), file + ' session call')
    if (typeof job?.secrets === 'string') {
      assert.ok(job.secrets.trim().toLowerCase() !== 'inherit', file + ' inherited secrets')
    }
  }

  function inspect(value, key) {
    if (value && typeof value === 'object') {
      for (const [child, item] of Object.entries(value)) inspect(item, child)
    }
    if (typeof value !== 'string') return
    // Only guards can reference contexts without an expression wrapper.
    const expressions = key === 'if' ? [value] : value.match(/\$\{\{(?:'[^']*'|[^'}]|\}(?!\}))*\}\}/g) ?? []
    for (const expression of expressions) {
      for (const match of expression.matchAll(/\bsecrets\s*(?:\.\s*|\[\s*['"])(\w+)/gi)) {
        const name = match[1].toUpperCase()
        assert.ok(name !== 'OPENCODE_API_KEY', file + ' model key')
        assert.ok(name !== 'AGENT_GITHUB_TOKEN', file + ' publish token')
      }
    }
  }
  inspect(workflow)
}

function validate({ entry: caller, session: called, agent: settings, others }) {
  for (const [file, workflow] of Object.entries(others)) checkOtherWorkflow(file, workflow)
  const { authorize, session: call } = jobs(entry, caller,
    { issue_comment: created, pull_request_review_comment: created }, ['authorize', 'session'])
  const { agent, check, publish } = jobs(session, called, {
    workflow_call: { secrets: { OPENCODE_API_KEY: { required: true }, AGENT_GITHUB_TOKEN: { required: true } } },
  }, ['agent', 'check', 'publish'])

  runner(entry + ' authorize', authorize, 3, { contents: 'read', 'pull-requests': 'read' }, {
    if: "github.event.comment.user.type == 'User' && github.event.comment.user.login == github.repository_owner && " +
      owner + " && (github.event_name == 'issue_comment' || github.event.pull_request.head.repo.full_name == github.repository) && " +
      "(startsWith(github.event.comment.body, '/oc') || startsWith(github.event.comment.body, '/opencode'))",
    outputs: { number: '${{ steps.check.outputs.number }}' },
  })
  fields(entry + ' session', call, {
    needs: 'authorize',
    if: "needs.authorize.outputs.number != '' && " + owner,
    permissions: { ...writeComments, actions: 'read' },
    concurrency: { group: 'opencode-${{ needs.authorize.outputs.number }}', queue: 'max', 'cancel-in-progress': false },
    uses: './.github/workflows/opencode-session.yml',
    secrets: { OPENCODE_API_KEY: '${{ secrets.OPENCODE_API_KEY }}', AGENT_GITHUB_TOKEN: '${{ secrets.AGENT_GITHUB_TOKEN }}' },
  })
  runner(session + ' agent', agent, 115, { ...writeComments, actions: 'read' }, {
    outputs: {
      attempt: '${{ github.run_attempt }}',
      branch: '${{ steps.target.outputs.branch }}', sha: '${{ steps.target.outputs.sha }}',
      changed: '${{ steps.run.outputs.changed }}', answer: '${{ steps.run.outputs.answer }}',
    },
  })
  runner(session + ' check', check, 30, { contents: 'read' }, {
    needs: 'agent', if: "needs.agent.outputs.changed == 'true' && " + owner,
    outputs: {
      failure: '${{ steps.prepare.outputs.failure }}',
      sha: '${{ steps.prepare.outputs.sha }}', edits: '${{ steps.prepare.outputs.edits }}',
      comparison: '${{ steps.report.outputs.artifact-url }}', attempt: '${{ github.run_attempt }}',
    },
  })
  runner(session + ' publish', publish, 3, writeComments, {
    needs: ['agent', 'check'],
    if: "!cancelled() && needs.agent.result == 'success' && needs.agent.outputs.changed == 'true' && " + owner,
    env: {
      ...source, CHECKED_SHA: '${{ needs.check.outputs.sha }}', CHECKED_EDITS: '${{ needs.check.outputs.edits }}',
      CHECK_ATTEMPT: '${{ needs.check.outputs.attempt }}', COMPARISON_URL: '${{ needs.check.outputs.comparison }}',
    },
  })
  admissionSteps(authorize)
  agentSteps(agent)
  checkSteps(check)
  publishSteps(publish)
  fields('opencode.json', settings, {
    permissions: [
      { action: 'external_directory', resource: '*', effect: 'deny' },
      { action: 'external_directory', resource: '~/.agents/skills/*', effect: 'allow' },
    ],
  })
}

test('OpenCode only publishes a checked candidate from an authorized session', () => validate(config))

test('controller checkout failure reports infra to the original discussion without the CLI', () => {
  const fallback = config.session.jobs.agent.steps.find(step => step.if?.includes("steps.checkout.outcome == 'failure'"))
  assert.ok(fallback)
  for (const [event, path] of [
    ['issue_comment', 'issues/12/comments'],
    ['pull_request_review_comment', 'pulls/12/comments/81/replies'],
  ]) {
    const args = execFileSync('bash', ['-ec', 'gh() { printf "%s\\n" "$@"; }\n' + fallback.run], {
      encoding: 'utf8',
      env: {
        GH_TOKEN: 'private', GITHUB_EVENT_NAME: event, NUMBER: '12', ROOT: '81',
        GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'octocat/calendar',
        GITHUB_RUN_ID: '481', GITHUB_RUN_ATTEMPT: '2',
      },
    }).trim().split('\n')
    assert.deepEqual(args.slice(0, 4), ['api', '--silent', 'repos/octocat/calendar/' + path, '-f'])
    assert.match(args[4], /^body=infra .*actions\/runs\/481\/attempts\/2/)
    assert.doesNotMatch(args.join(' '), /private/)
  }
})

function rejects(rule, mutate) {
  test('OpenCode rejects changes to ' + rule, () => {
    const copy = structuredClone(config)
    mutate(copy)
    assert.throws(() => validate(copy), error => error.message.includes(rule))
  })
}

rejects(session + ' publish needs', ({ session }) => { session.jobs.publish.needs = ['agent'] })
rejects(entry + ' on', ({ entry }) => entry.on.issue_comment.types.push('edited'))
rejects(entry + ' authorize if', ({ entry }) => { entry.jobs.authorize.if += ' || true' })
rejects(entry + ' session concurrency', ({ entry }) => { entry.jobs.session.concurrency.queue = 'single' })
rejects(session + ' check permissions', ({ session }) => { session.jobs.check.permissions.contents = 'write' })
rejects(session + ' agent permissions', ({ session }) => { session.jobs.agent.permissions.actions = 'write' })
rejects(entry + ' session permissions', ({ entry }) => { delete entry.jobs.session.permissions.actions })
rejects(entry + ' run-name', ({ entry }) => { entry['run-name'] = 'OpenCode' })
rejects(session + ' agent admit name', ({ session }) => { command(session.jobs.agent, ' admit').name = 'Other' })
rejects(session + ' agent budget before preparation', ({ session }) => {
  const job = session.jobs.agent
  job.steps.push(...job.steps.splice(job.steps.indexOf(command(job, ' admit')), 1))
})
rejects(session + ' agent timeout-minutes', ({ session }) => { session.jobs.agent['timeout-minutes']++ })
rejects(session + ' publish env', ({ session }) => { session.jobs.publish.env.BRANCH = 'master' })
rejects('opencode.json permissions', ({ agent }) => { agent.permissions[0].effect = 'allow' })

const fullCheck = session => session.jobs.check.steps.find(step => step.run && shell(step.run).includes('mise run check'))
const byPath = (job, path) => job.steps.find(step => step.with?.path === path)
const command = (job, suffix) => job.steps.find(step => step.run && shell(step.run).endsWith(suffix))

rejects(entry + ' authorize actions/checkout with', ({ entry }) => {
  entry.jobs.authorize.steps.find(step => step.uses?.startsWith('actions/checkout@')).with.ref = 'HEAD'
})
rejects(session + ' agent actions/setup-node', ({ session }) => {
  session.jobs.agent.steps.find(step => step.uses?.startsWith('actions/setup-node@')).uses = 'actions/setup-node@v6'
})
rejects(session + ' agent target env', ({ session }) => {
  command(session.jobs.agent, ' target').env.GH_TOKEN = '${{ secrets.AGENT_GITHUB_TOKEN }}'
})
rejects(session + ' agent actions/upload-artifact with', ({ session }) => {
  session.jobs.agent.steps.find(step => step.uses?.startsWith('actions/upload-artifact@')).with.path = '**'
})
rejects(session + ' check compare unexpected continue-on-error', ({ session }) => {
  command(session.jobs.check, 'compare.mjs .')['continue-on-error'] = true
})
rejects(session + ' check actions/upload-artifact if', ({ session }) => {
  session.jobs.check.steps.find(step => step.id === 'report').if = 'success()'
})
rejects(session + ' publish update env', ({ session }) => {
  command(session.jobs.publish, ' update').env.GH_TOKEN = '${{ secrets.AGENT_GITHUB_TOKEN }}'
})
rejects(session + ' check mise run check unexpected continue-on-error', ({ session }) => {
  fullCheck(session)['continue-on-error'] = true
})
rejects(session + ' check mise run check', ({ session }) => {
  const step = fullCheck(session)
  step.run = shell(step.run).replace(/^mise run check$/m, 'mise run check || true')
})
rejects(session + ' publish require check', ({ session }) => {
  const guard = command(session.jobs.publish, 'exit 1')
  guard.if = guard.if.replace('||', '&&')
})
rejects(session + ' publish require check before send', ({ session }) => {
  const job = session.jobs.publish
  job.steps.unshift(...job.steps.splice(job.steps.indexOf(byPath(job, 'send')), 1))
})
rejects(session + ' publish push send env', ({ session }) => {
  command(session.jobs.publish, 'push send').env.CHECKED_SHA = '${{ needs.agent.outputs.sha }}'
})
rejects(session + ' publish unexpected step', ({ session }) => {
  session.jobs.publish.steps.push({ run: 'gh pr merge' })
})

test('OpenCode accepts formatting, independent step order and pinned upgrades', () => {
  const copy = structuredClone(config)
  copy.entry = parse('# workflow comment\n' + stringify(copy.entry, { indent: 4, sortMapEntries: true }))
  const { authorize } = copy.entry.jobs
  authorize.steps = authorize.steps.map(step => ({ ...step, name: 'Renamed' }))
  authorize.if = '${{ ' + authorize.if.trim().replace(/^\$\{\{([\s\S]*)\}\}$/, '$1').replaceAll(' && ', '&&\n') + ' }}'
  const { agent, publish } = copy.session.jobs
  const cli = agent.steps.find(step => step.run && shell(step.run).includes('@opencode/cli@'))
  cli.run = '# old @opencode/cli@2.4.1\nnpm install --global @opencode/cli@3.0.0'
  const skills = agent.steps.find(step => step.run && shell(step.run).includes('mattpocock/skills#'))
  skills.run = '# previous skills@1.0.0\n' + skills.run
  publish.needs.reverse()
  const work = byPath(agent, 'work')
  work.uses = 'actions/checkout@' + 'b'.repeat(40)
  const setup = agent.steps.find(step => step.uses?.startsWith('actions/setup-node@'))
  const control = byPath(agent, 'control')
  const a = agent.steps.indexOf(setup)
  const b = agent.steps.indexOf(control)
  agent.steps[a] = control
  agent.steps[b] = setup
  const run = command(agent, 'run work')
  run.run = '# updated\n  node   control/.github/scripts/opencode.mjs run work\n'
  run.env.GH_TOKEN = '${{github.token}}'
  run.env.OPENCODE_CONFIG_CONTENT = JSON.stringify(JSON.parse(run.env.OPENCODE_CONFIG_CONTENT))
  validate(copy)
})

rejects(session + ' check duplicate step', ({ session }) => {
  const steps = session.jobs.check.steps
  steps.push(steps.at(-1))
})

for (const [rule, change] of [
  ['model key', { env: { KEY: '${{ secrets.OPENCODE_API_KEY }}' } }],
  ['publish token', { run: "echo ${{ secrets['agent_github_token'] }}" }],
  ['inherited secrets', { secrets: 'inherit' }],
  ['session call', { uses: './.github/workflows/opencode-session.yml' }],
]) {
  rejects('extra.yaml ' + rule, copy => {
    copy.others = { 'extra.yaml': { jobs: { other: change } } }
  })
}

rejects(session + ' agent run work timeout-minutes', ({ session }) => {
  command(session.jobs.agent, 'run work')['timeout-minutes'] = 90
})
rejects(session + ' agent reply env', ({ session }) => {
  delete command(session.jobs.agent, ' reply').env.RUN_FAILURE
})

rejects(session + ' agent run work env', ({ session }) => {
  const { env } = command(session.jobs.agent, 'run work')
  env.OPENCODE_CONFIG_CONTENT = env.OPENCODE_CONFIG_CONTENT.replace('{',
    '{"plugins":["${{ secrets.AGENT_GITHUB_TOKEN }}"],')
})

test('other workflows may describe OpenCode credentials without reading them', () => {
  const copy = structuredClone(config)
  copy.others = { 'docs.yml': { jobs: { docs: {
    env: { secrets: 'inherit' },
    steps: [{ name: 'Do not use secrets.AGENT_GITHUB_TOKEN', run: '# secrets.OPENCODE_API_KEY\necho ok' }],
  } } } }
  validate(copy)
})

test('triage only queues newly opened issues and holds the repository slot through publication', () => {
  const { jobs, ...settings } = config.triage
  fields(triage, settings, {
    on: { issues: { types: ['opened'] } }, permissions: {},
    concurrency: { group: 'opencode-triage', queue: 'max', 'cancel-in-progress': false },
  })
  assert.deepEqual(Object.keys(jobs).sort(), ['analyze', 'publish'])
})

const triageScript = 'node .github/scripts/triage.mjs '

test('triage publishes on a separate runner using only the event and the successful analysis', () => {
  const { publish } = config.triage.jobs
  const where = triage + ' publish'
  runner(where, publish, 3, { contents: 'read', issues: 'write' }, {
    needs: 'analyze', if: "needs.analyze.outputs.result != ''",
  })
  const { control, node, run, before, done } = steps(where, publish)
  const post = run('publish', triageScript + 'publish', {
    env: { ...token, TRIAGE_RESULT: '${{ needs.analyze.outputs.result }}' },
  })
  before(Math.max(control, node), post, 'trusted checkout before publication')
  done()
})

test('triage grants the model key only after admission, with read-only tools and no retries', () => {
  const { analyze } = config.triage.jobs
  const where = triage + ' analyze'
  runner(where, analyze, 25, { contents: 'read', issues: 'read' }, {
    outputs: { result: '${{ steps.run.outputs.result }}' },
  })
  const { control, node, run, before, done } = steps(where, analyze)
  const prepare = run('prepare', triageScript + 'prepare', { id: 'prepare', env: token })
  const eligible = { if: "steps.prepare.outputs.eligible == 'true'" }
  const install = { ...eligible, 'timeout-minutes': 2 }
  const cli = run('CLI', 'npm install --global @opencode/cli@2.5.1', install)
  const skill = run('skill', [
    "npx --yes skills@1.11.0 add 'mattpocock/skills#d1478fcb140db0b93c0c8df17bcfd311844749d0' --skill triage --agent opencode --global --yes",
    'test -s "$HOME/.agents/skills/triage/SKILL.md"',
  ].join('\n'), install)
  const model = run('analyze', triageScript + 'analyze', {
    ...eligible, id: 'run', 'timeout-minutes': 21,
    env: {
      OPENCODE_API_KEY: '${{ secrets.OPENCODE_API_KEY }}',
      OPENCODE_CONFIG_CONTENT: {
        permissions: [
          { action: '*', resource: '*', effect: 'deny' },
          ...['read', 'glob', 'grep'].map(action => ({ action, resource: '*', effect: 'allow' })),
          { action: 'external_directory', resource: '~/.agents/skills/triage/*', effect: 'allow' },
          { action: 'skill', resource: 'triage', effect: 'allow' },
        ],
        plugins: ['file://${{ github.workspace }}/.github/scripts/no-retry'],
      },
    },
  })
  before(Math.max(control, node), prepare, 'trusted checkout before admission')
  before(prepare, Math.min(cli, skill), 'admit before installing')
  before(Math.max(cli, skill), model, 'install before credential')
  done()
})

function checkAudit({ jobs, ...settings }) {
  fields(audit, settings, {
    name: 'OpenCode audit',
    on: { workflow_dispatch: null, schedule: [{ cron: '17 6 * * 1', timezone: 'Europe/Moscow' }] },
    permissions: {},
    concurrency: { group: 'opencode-audit', queue: 'max', 'cancel-in-progress': false },
  })
  assert.deepEqual(Object.keys(jobs), ['audit'])
  runner(audit, jobs.audit, 25, { contents: 'read', issues: 'write' }, { if: "github.ref == 'refs/heads/master'" })
  const { control, node, run, action, before, done } = steps(audit, jobs.audit)
  const guard = run('ref', 'test "$GITHUB_REF" = refs/heads/master')
  before(guard, Math.min(control, node), 'ref before checkout')
  const collect = run('collect', 'node .github/scripts/audit.mjs collect')
  const upload = action('actions/upload-artifact', {
    name: 'docs-audit-${{ github.run_attempt }}', path: '${{ runner.temp }}/docs-audit.json',
    'if-no-files-found': 'error', 'retention-days': 30,
  })
  const install = run('CLI', 'npm install --global @opencode/cli@2.5.1', { 'timeout-minutes': 2 })
  const repository = '${{ github.repository }}'
  const issues = `repos/${repository}/issues`
  const model = run('analyze', 'node .github/scripts/audit.mjs analyze', {
    'timeout-minutes': 21,
    env: {
      ...token,
      OPENCODE_API_KEY: '${{ secrets.OPENCODE_API_KEY }}',
      OPENCODE_CONFIG_CONTENT: {
        permissions: [
          { action: '*', resource: '*', effect: 'deny' },
          ...['read', 'glob', 'grep'].map(action => ({ action, resource: '*', effect: 'allow' })),
          ...[
            `gh repo view ${repository} --json nameWithOwner`,
            `gh api --method GET ${issues} *`,
            `gh api --method GET ${issues}/*/comments *`,
            `gh api --method POST ${issues} -f title=*`,
            `gh api --method POST ${issues}/*/comments -f body=*`,
          ].map(resource => ({ action: 'shell', resource, effect: 'allow' })),
        ],
        plugins: ['file://${{ github.workspace }}/.github/scripts/no-retry'],
      },
    },
  })
  before(Math.max(control, node), collect, 'trusted checkout before collection')
  before(collect, upload, 'collect before upload')
  before(upload, install, 'artifact required before installing CLI')
  const failure = run('failure summary',
    'echo "### Проверка не завершена · [Запуск](https://github.com/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID/attempts/$GITHUB_RUN_ATTEMPT)" >> "$GITHUB_STEP_SUMMARY"',
    { if: 'failure()' })
  before(install, failure, 'report setup failures')
  before(failure, model, 'failure summary before key')
  done()
}

test('audit rejects the branch Master before checkout despite case-insensitive Actions conditions', () => {
  const config = workflow(audit)
  checkAudit(config)
  const guard = config.jobs.audit.steps[0]
  const check = ref => spawnSync('bash', ['-e', '-c', guard.run], { env: { GITHUB_REF: ref } }).status
  assert.equal(check('refs/heads/master'), 0)
  assert.equal(check('refs/heads/Master'), 1)
})

test('scheduled and manual audits preserve the snapshot before granting the agent access to Issues on master', () => {
  checkAudit(workflow(audit))
})

for (const [rule, change] of [
  ['permissions', job => { job.permissions.contents = 'write' }],
  ['permissions', job => { job.permissions['pull-requests'] = 'write' }],
  ['CLI unexpected env', job => { command(job, '@opencode/cli@2.5.1').env = token }],
  ['analyze env', job => { command(job, ' analyze').env.GH_TOKEN = '${{ secrets.AGENT_GITHUB_TOKEN }}' }],
  ['analyze env', job => {
    const env = command(job, ' analyze').env
    env.OPENCODE_CONFIG_CONTENT = env.OPENCODE_CONFIG_CONTENT.replace('gh repo view', 'gh *')
  }],
  ['collect unexpected env', job => { command(job, ' collect').env = { KEY: '${{ secrets.OPENCODE_API_KEY }}' } }],
  ['actions/upload-artifact unexpected continue-on-error', job => {
    job.steps.find(step => step.uses?.startsWith('actions/upload-artifact@'))['continue-on-error'] = true
  }],
  ['failure summary unexpected env', job => { command(job, '"$GITHUB_STEP_SUMMARY"').env = token }],
  ['failure summary if', job => { command(job, '"$GITHUB_STEP_SUMMARY"').if = 'always()' }],
  ['analyze unexpected if', job => { command(job, ' analyze').if = 'always()' }],
  ['if', job => { job.if = "github.event_name == 'workflow_dispatch'" }],
  ['concurrency', (_, config) => { config.concurrency['cancel-in-progress'] = true }],
]) {
  test('audit rejects changes to ' + rule, () => {
    const config = workflow(audit)
    change(config.jobs.audit, config)
    assert.throws(() => checkAudit(config), { message: audit + ' ' + rule })
  })
}

const reviewFile = 'opencode-review.yml'
const requestFile = 'opencode-review-request.yml'
const prNumber = '${{ github.event.workflow_run.pull_requests[0].number }}'
const headSha = '${{ github.event.workflow_run.head_sha }}'

test('PR signal cannot run candidate code, use secrets or write to GitHub', () => {
  const signal = workflow(requestFile)
  fields(requestFile, signal, {
    on: { pull_request: { types: ['opened', 'synchronize', 'reopened', 'ready_for_review'] } },
    permissions: {},
    jobs: { request: {
      if: 'github.event.pull_request.user.login == github.repository_owner && !github.event.pull_request.draft && ' +
        'github.event.pull_request.head.repo.full_name == github.repository',
      'runs-on': 'ubuntu-latest', 'timeout-minutes': 1, steps: [{ run: 'echo "Review requested"' }],
    } },
  })
})

test('review serializes identical heads through publication and cancels outdated PR analysis', () => {
  const { jobs, ...settings } = workflow(reviewFile)
  fields(reviewFile, settings, {
    on: {
      workflow_run: { workflows: ['OpenCode review request'], types: ['completed'] },
    },
    permissions: {}, 'run-name': 'OpenCode review #' + prNumber + ' ' + headSha,
    env: { PR_NUMBER: prNumber, HEAD_SHA: headSha },
    concurrency: { group: 'review-head-' + prNumber + '-' + headSha, queue: 'max', 'cancel-in-progress': false },
  })
  assert.deepEqual(Object.keys(jobs).sort(), ['analyze', 'authorize', 'publish'])
  const { authorize, analyze, publish } = jobs
  runner('review authorize', authorize, 3, { contents: 'read', 'pull-requests': 'read' }, {
    if: "github.ref == 'refs/heads/master' && " +
      "github.event.workflow_run.event == 'pull_request' && github.event.workflow_run.conclusion == 'success' && " +
      "github.event.workflow_run.head_repository.full_name == github.repository && github.event.workflow_run.pull_requests[0].number",
    concurrency: { group: 'review-auth-' + prNumber, queue: 'max', 'cancel-in-progress': false },
    outputs: { eligible: '${{ steps.auth.outputs.eligible }}' },
  })
  runner('review analyze', analyze, 32, {
    contents: 'read', 'pull-requests': 'read', issues: 'read', actions: 'read', checks: 'read', statuses: 'read',
  }, {
    needs: 'authorize', if: "needs.authorize.outputs.eligible == 'true'",
    concurrency: { group: 'review-pr-' + prNumber, 'cancel-in-progress': '${{ github.run_attempt == 1 }}' },
    outputs: {
      result: '${{ steps.run.outputs.result }}', decision: '${{ steps.gate.outputs.decision }}',
      failure: '${{ steps.run.outputs.failure }}',
    },
  })
  runner('review publish', publish, 4, { contents: 'read', 'pull-requests': 'write' }, {
    needs: 'analyze',
    if: "!cancelled() && (needs.analyze.result == 'failure' || needs.analyze.outputs.result != '' || " +
      "needs.analyze.outputs.decision == 'limit_exhausted')",
  })
})

test('only the admitted review CLI gets a model key, only publish posts the validated result', () => {
  const { authorize, analyze, publish } = workflow(reviewFile).jobs
  const script = 'node .github/scripts/review.mjs '
  for (const [job, mode, options] of [
    [authorize, 'authorize', { id: 'auth', env: token }],
    [publish, 'publish', { env: {
      ...token, REVIEW_RESULT: '${{ needs.analyze.outputs.result }}',
      REVIEW_FAILURE: "${{ needs.analyze.outputs.decision == 'limit_exhausted' && 'limit_exhausted' || needs.analyze.outputs.failure }}",
    } }],
  ]) {
    const { control, node, run, before, done } = steps('review ' + mode, job)
    before(Math.max(control, node), run(mode, script + mode, options), 'trusted controller')
    done()
  }
  const { control, node, run, before, done } = steps('review analyze', analyze)
  const gate = run('gate', script + 'gate', { id: 'gate', env: token, 'timeout-minutes': 3 })
  const admit = run('admit', 'echo "admission=$GITHUB_RUN_ID/$GITHUB_RUN_ATTEMPT" >> "$GITHUB_OUTPUT"', {
    id: 'admit', name: 'OpenCode admission', if: "steps.gate.outputs.decision == 'admitted'",
  })
  const prepare = run('prepare', script + 'prepare', {
    id: 'prepare', env: token, if: "steps.admit.outputs.admission != ''", 'timeout-minutes': 3,
  })
  const ready = "steps.prepare.outputs.ready == 'true'"
  const install = run('CLI', 'npm install --global @opencode/cli@2.5.1', { if: ready, 'timeout-minutes': 2 })
  const model = run('analyze', script + 'analyze', {
    id: 'run', if: ready, 'timeout-minutes': 21,
    env: {
      ADMISSION: '${{ steps.admit.outputs.admission }}', OPENCODE_API_KEY: '${{ secrets.OPENCODE_API_KEY }}',
      OPENCODE_CONFIG_CONTENT: {
        permissions: [
          { action: '*', resource: '*', effect: 'deny' },
          ...['read', 'glob', 'grep'].map(action => ({ action, resource: '*', effect: 'allow' })),
        ],
        plugins: ['file://${{ github.workspace }}/.github/scripts/no-retry'],
      },
    },
  })
  before(Math.max(control, node), gate, 'trusted checkout')
  before(gate, admit, 'budget')
  before(admit, prepare, 'charge before preparation')
  before(prepare, install, 'head before install')
  before(install, model, 'install before key')
  done()
})

test('Release Please only prepares the PR without dispatching duplicate checks', () => {
  const { jobs, ...settings } = workflow('release-please.yml')
  fields('Release Please', settings, {
    on: { push: { branches: ['master'] }, workflow_dispatch: null },
    permissions: {}, concurrency: { group: 'release-please-master', 'cancel-in-progress': false },
  })
  assert.deepEqual(Object.keys(jobs), ['release'])
  fields('release', jobs.release, {
    if: "github.ref == 'refs/heads/master'", 'runs-on': 'ubuntu-latest',
    permissions: { contents: 'write', 'pull-requests': 'write', issues: 'write' },
    steps: [{
      uses: 'googleapis/release-please-action@45996ed1f6d02564a971a2fa1b5860e934307cf7',
      with: { 'target-branch': 'master', 'skip-github-release': true },
    }],
  })
})

test('Project checks runs on ordinary and release PRs, master pushes and manual diagnostics', () => {
  const { on, permissions, jobs: { check } } = workflow('check.yml')
  assert.deepEqual(on, {
    pull_request: { types: ['opened', 'synchronize', 'reopened'] },
    push: { branches: ['master'] },
    workflow_dispatch: null,
  })
  assert.deepEqual(permissions, { contents: 'read' })
  assert.equal(check.permissions, undefined)
  assert.equal(check.if, undefined)
  assert.equal(check.name, undefined)
})

test('check verifies the PR head or the push/dispatch SHA before running project code', () => {
  const { check } = workflow('check.yml').jobs
  const [checkout, verify] = check.steps
  assert.equal(check.env?.EXPECTED_SHA,
    "${{ github.event_name != 'pull_request' && github.sha || github.event.pull_request.head.sha }}")
  assert.match(checkout.uses, /^actions\/checkout@[a-f0-9]{40}$/)
  assert.deepEqual(checkout.with, { ref: '${{ env.EXPECTED_SHA }}', 'persist-credentials': false })
  assert.equal(verify.if, undefined)
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  for (const expected of [head, head.slice(0, 7), '0'.repeat(40), '']) {
    const result = spawnSync('bash', ['-e', '-c', verify.run], {
      env: { ...process.env, EXPECTED_SHA: expected }, encoding: 'utf8',
    })
    assert.equal(result.status, expected === head ? 0 : 1, result.stderr)
  }
})

test('a failed check or browser repeat prevents publication even on master', () => {
  const { check, publish, prepare } = workflow('check.yml').jobs
  assert.equal(check['continue-on-error'], undefined)
  for (const step of check.steps) assert.equal(step['continue-on-error'], undefined)
  const [full, repeat] = check.steps.slice(-2)
  assert.equal(full.if, undefined)
  assert.equal(full.run, 'mise run check')
  assert.equal(repeat.if, undefined)
  assert.match(repeat.run, /mise daemons start frontend[\s\S]*mise run test-browser\s*$/)
  for (const step of [full, repeat]) {
    const failTests = 'mise() { if [[ $1 == run ]]; then return 42; fi; }'
    const result = spawnSync('bash', ['-e', '-c', failTests + '\n' + step.run], { encoding: 'utf8' })
    assert.equal(result.status, 42, result.stderr)
  }
  assert.equal(publish.needs, 'check')
  assert.deepEqual(condition(publish.if), condition(
    "needs.check.result == 'success' && github.event_name == 'push' && github.ref == 'refs/heads/master' && " +
    "github.event.ref == 'refs/heads/master' && github.event.after == github.sha && !github.event.deleted"))
  assert.equal(publish.steps[0].with.ref, '${{ github.sha }}')
  assert.equal(publish.steps.at(-1).run, 'node .github/scripts/publish-release.mjs')
  assert.equal(prepare.needs, 'publish')
  assert.equal(prepare.if, "needs.publish.outputs.prepare == 'true'")
})
