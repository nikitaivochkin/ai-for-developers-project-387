import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { parse, stringify } from 'yaml'

const directory = new URL('../workflows/', import.meta.url)
const entry = 'opencode.yml'
const session = 'opencode-session.yml'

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
    .filter(file => /\.ya?ml$/i.test(file) && file !== entry && file !== session)
    .map(file => [file, workflow(file)])),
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
      try {
        value = { ...value, OPENCODE_CONFIG_CONTENT: JSON.parse(value.OPENCODE_CONFIG_CONTENT) }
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
  fields(file, workflow, { on, permissions: {} })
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
  function take(label, matches, expected) {
    const step = job.steps.find(matches)
    assert.ok(step && remaining.delete(step), where + ' ' + label)
    fields(where + ' ' + label, step, expected)
    return job.steps.indexOf(step)
  }
  function action(name, inputs, options = {}) {
    const sameAction = step => step.uses?.startsWith(name + '@') &&
      (name !== 'actions/checkout' || step.with?.path === inputs.path)
    const uses = job.steps.find(sameAction)?.uses
    assert.ok(uses && /^[a-f0-9]{40}$/i.test(uses.slice(name.length + 1)), where + ' ' + name + ' pinned SHA')
    return take(name, sameAction, { uses, with: inputs, ...options })
  }
  function run(label, command, options = {}) {
    const matches = step => typeof step.run === 'string' && shell(step.run) === command
    return take(label, matches, { run: job.steps.find(matches)?.run, ...options })
  }
  function script(mode, options) {
    return run(mode, controller + mode, options)
  }
  function before(first, second, rule) {
    assert.ok(first < second, where + ' ' + rule)
  }
  const admission = where === entry + ' authorize'
  const control = action('actions/checkout', {
    ref: 'refs/heads/master', 'persist-credentials': false, ...(admission ? {} : { path: 'control' }),
  }, admission ? {} : { id: 'checkout' })
  const node = action('actions/setup-node', { 'node-version': 24, 'package-manager-cache': false })
  function download() {
    return action('actions/download-artifact', { name: attempt, path: '${{ runner.temp }}/edits' })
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
  const target = script('target', { id: 'target', env: token })
  const work = action('actions/checkout', {
    path: 'work', ref: '${{ steps.target.outputs.sha }}', 'persist-credentials': false,
  })
  const cli = job.steps.find(step => step.run?.includes('@opencode/cli@'))
  const cliVersion = cli?.run.match(/@opencode\/cli@([\d.]+)/)?.[1]
  assert.ok(version.test(cliVersion), where + ' pinned CLI')
  const install = run('install CLI', 'npm install --global @opencode/cli@' + cliVersion, { 'timeout-minutes': 2 })
  const skills = job.steps.find(step => step.run?.includes('mattpocock/skills#'))
  const installer = skills?.run.match(/skills@([\d.]+)/)?.[1]
  const sha = skills?.run.match(/mattpocock\/skills#([a-f0-9]{40})/i)?.[1]
  assert.ok(version.test(installer) && sha, where + ' pinned skills')
  const add = run('install skills', [
    "npx --yes skills@" + installer + " add 'mattpocock/skills#" + sha + "' --skill '*' --agent opencode --global --yes",
    'for id in to-spec to-tickets implement-spec; do',
    'test -s "$HOME/.agents/skills/$id/SKILL.md"',
    'done',
  ].join('\n'), { 'timeout-minutes': 2 })
  const verify = script('verify', {
    env: { ...token, BASE_SHA: '${{ steps.target.outputs.sha }}', BRANCH: '${{ steps.target.outputs.branch }}' },
  })
  const model = script('run work', {
    id: 'run', 'timeout-minutes': 8,
    env: {
      ...token,
      OPENCODE_API_KEY: '${{ secrets.OPENCODE_API_KEY }}',
      OPENCODE_CONFIG: '${{ github.workspace }}/control/opencode.json',
      OPENCODE_CONFIG_CONTENT: {
        permissions: [{ action: 'question', resource: '*', effect: 'deny' }],
        plugins: ['file://${{ github.workspace }}/control/.github/scripts/no-retry'],
      },
    },
  })
  const upload = action('actions/upload-artifact', {
    name: attempt, path: '${{ runner.temp }}/changes.patch', 'if-no-files-found': 'error', 'retention-days': 1,
  }, { if: "steps.run.outputs.changed == 'true'" })
  const reply = script('reply', {
    if: "!cancelled() && steps.checkout.outcome == 'success' && (failure() || steps.run.outputs.changed != 'true')",
    env: { ...token, AGENT_OUTCOME: '${{ job.status }}' },
  })
  before(Math.max(control, node), target, 'controller before target')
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
  const clean = 'test "$(git rev-parse HEAD)" = "$EXPECTED_SHA"\ntest -z "$(git status --short)"'
  const check = run('mise run check', [clean, 'mise run check', clean].join('\n'), {
    ...cwd, env: { EXPECTED_SHA: '${{ steps.prepare.outputs.sha }}' },
  })
  before(Math.max(control, node, candidate, download()), prepare, 'prepare checked-out candidate with patch')
  before(prepare, mise, 'commit before mise')
  before(mise, setup, 'mise before setup')
  before(setup, chromium, 'setup before Chromium')
  before(chromium, check, 'setup before check')
  done()
}

function publishSteps(job) {
  const { control, node, action, run, script, download, before, done } = steps(session + ' publish', job)
  const guard = run('require check', 'exit 1', { if: "needs.check.result != 'success' || needs.check.outputs.sha == ''" })
  const verify = script('verify', { env: token })
  const send = action('actions/checkout', {
    path: 'send', ref: source.BASE_SHA, token: '${{ secrets.AGENT_GITHUB_TOKEN }}', 'persist-credentials': true,
  })
  const push = script('push send', { env: { ...token, CHECKED_SHA: '${{ needs.check.outputs.sha }}' } })
  const create = script('create', {
    id: 'create', if: "github.event_name == 'issue_comment' && !github.event.issue.pull_request",
    env: { GH_TOKEN: '${{ secrets.AGENT_GITHUB_TOKEN }}' },
  })
  const reply = script('reply', {
    if: "!cancelled() && steps.checkout.outcome == 'success'",
    env: {
      ...token, AGENT_OUTCOME: '${{ job.status }}', CHECK_OUTCOME: '${{ needs.check.result }}',
      ANSWER: '${{ needs.agent.outputs.answer }}', PR_URL: '${{ steps.create.outputs.url }}',
    },
  })
  before(guard, send, 'require check before send')
  before(Math.max(control, node), guard, 'controller available to report failure')
  before(Math.max(guard, download()), verify, 'check and patch before verify')
  before(verify, send, 'verify before PAT')
  before(send, push, 'checkout before push')
  before(push, create, 'push before PR')
  before(create, reply, 'PR before reply')
  done()
}

function checkOtherWorkflow(file, value) {
  if (!value || typeof value !== 'object') return
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== 'string') {
      checkOtherWorkflow(file, item)
      continue
    }
    if (key === 'uses') assert.ok(!/\/opencode-session\.yml(?:@|$)/i.test(item.trim()), file + ' session call')
    if (key === 'secrets') assert.ok(item.trim().toLowerCase() !== 'inherit', file + ' inherited secrets')
    for (const match of item.matchAll(/\bsecrets\s*(?:\.\s*|\[\s*['"])(\w+)/gi)) {
      const name = match[1].toUpperCase()
      assert.ok(name !== 'OPENCODE_API_KEY', file + ' model key')
      assert.ok(name !== 'AGENT_GITHUB_TOKEN', file + ' publish token')
    }
  }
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
    permissions: writeComments,
    concurrency: { group: 'opencode-${{ needs.authorize.outputs.number }}', queue: 'max', 'cancel-in-progress': false },
    uses: './.github/workflows/opencode-session.yml',
    secrets: { OPENCODE_API_KEY: '${{ secrets.OPENCODE_API_KEY }}', AGENT_GITHUB_TOKEN: '${{ secrets.AGENT_GITHUB_TOKEN }}' },
  })
  runner(session + ' agent', agent, 12, writeComments, {
    outputs: {
      branch: '${{ steps.target.outputs.branch }}', sha: '${{ steps.target.outputs.sha }}',
      changed: '${{ steps.run.outputs.changed }}', answer: '${{ steps.run.outputs.answer }}',
    },
  })
  runner(session + ' check', check, 15, { contents: 'read' }, {
    needs: 'agent', if: "needs.agent.outputs.changed == 'true' && " + owner,
    outputs: { sha: '${{ steps.prepare.outputs.sha }}' },
  })
  runner(session + ' publish', publish, 3, writeComments, {
    needs: ['agent', 'check'],
    if: "!cancelled() && needs.agent.result == 'success' && needs.agent.outputs.changed == 'true' && " + owner,
    env: source,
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
rejects(session + ' check mise run check unexpected continue-on-error', ({ session }) => {
  fullCheck(session)['continue-on-error'] = true
})
rejects(session + ' check mise run check', ({ session }) => {
  const step = fullCheck(session)
  step.run = step.run.replace(/mise[ \t]+run[ \t]+check/, 'mise run check || true')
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
  const cli = agent.steps.find(step => step.run?.includes('@opencode/cli@'))
  cli.run = 'npm install --global @opencode/cli@3.0.0'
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
