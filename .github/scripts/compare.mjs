import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const { RUNNER_TEMP, BASE_SHA, EXPECTED_SHA, PATH, HOME } = process.env
const repository = resolve(process.argv[2])
const env = { PATH, HOME, UV_PYTHON_PREFERENCE: 'only-system' }

function valid(spec) {
  const fields = ['kind', 'file', 'test', 'neighbor', 'expected', 'browser']
  const name = value => typeof value === 'string' && /^test_[a-zA-Z0-9_]+$/.test(value)
  return Object.keys(spec).every(key => fields.includes(key)) &&
    typeof spec.file === 'string' && /^backend\/tests\/test_[a-zA-Z0-9_]+\.py$/.test(spec.file) &&
    name(spec.test) &&
    typeof spec.expected === 'string' && spec.expected.trim() &&
    !/[\p{C}]/u.test(spec.expected) && spec.expected.length <= 200 &&
    (spec.browser === undefined || typeof spec.browser === 'boolean') &&
    ((spec.kind === 'feature' && spec.neighbor === undefined) ||
      (spec.kind === 'fix' && name(spec.neighbor) && spec.neighbor !== spec.test))
}

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, env, stdio: ['ignore', 'pipe', 'ignore'] })
}

// Only these outcomes may cross from the test process into the artifact.
const diagnostics = new Set([
  'expected_failure', 'passed', 'failed', 'skipped', 'setup_failed', 'teardown_failed',
  'AssertionError', 'ModuleNotFoundError', 'ValueError', 'unexpected_exception',
])

function runVersion(version, spec, source) {
  const cwd = realpathSync(mkdtempSync(join(RUNNER_TEMP, 'version-')))
  try {
    git(cwd, 'clone', '--no-checkout', '--no-hardlinks', repository, '.')
    git(cwd, 'checkout', '--detach', version.sha)
    const file = join(cwd, spec.file)
    const tests = join(cwd, 'backend/tests')
    mkdirSync(tests, { recursive: true })
    if (realpathSync(tests) !== tests) return 'unsafe_path'
    if (version.sha === BASE_SHA) writeFileSync(file, source, { flag: 'wx' })
    if (!readFileSync(file).equals(source)) return 'test_changed'

    if (spec.browser) {
      for (const command of [
        ['npm', 'ci', '--prefix', 'frontend'],
        ['uv', 'run', '--directory', 'backend', '--locked', 'playwright', 'install', '--only-shell', 'chromium'],
      ]) {
        version.commands.push(command.join(' '))
        execFileSync(command[0], command.slice(1), { cwd, env, timeout: 120_000, stdio: 'ignore' })
      }
    }

    const selectors = [spec.test, spec.neighbor].filter(Boolean)
      .map(name => spec.file.slice('backend/'.length) + '::' + name)
    const args = ['run', '--directory', 'backend', '--locked', 'python',
      join(import.meta.dirname, 'compare_pytest.py'), ...selectors]
    version.commands.push(['uv', ...args].join(' ').replace(import.meta.dirname, '$CONTROL/.github/scripts'))
    const result = spawnSync('uv', args, {
      cwd, env: { ...env, PYTHONPATH: join(cwd, 'backend') },
      input: spec.expected, timeout: 120_000, encoding: 'utf8',
    })
    version.exit = result.status
    if (!readFileSync(file).equals(source)) return 'test_changed'
    const outcomes = JSON.parse(result.stdout)
    if (outcomes.collection_failed) return 'collection_failed'
    if (Object.keys(outcomes).length !== selectors.length) return 'scenario_mismatch'
    for (const selector of selectors) {
      if (!Object.hasOwn(outcomes, selector)) return 'scenario_mismatch'
      if (!diagnostics.has(outcomes[selector])) return 'execution_failed'
      version.results[selector.split('::')[1]] = outcomes[selector]
    }
  } catch {
    return 'execution_failed'
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

function compare(spec, versions) {
  if (!versions.every(v => /^[a-f0-9]{40}$/.test(v.sha)) ||
      git(repository, 'rev-list', '--parents', '-1', 'HEAD').toString().trim() !== EXPECTED_SHA + ' ' + BASE_SHA) {
    return 'revision_mismatch'
  }
  if (git(repository, 'ls-tree', BASE_SHA, '--', spec.file).length ||
      !/^100(644|755) blob /.test(git(repository, 'ls-tree', EXPECTED_SHA, '--', spec.file))) {
    return 'new_test_required'
  }
  const source = git(repository, 'show', EXPECTED_SHA + ':' + spec.file)
  for (const version of versions) version.error = runVersion(version, spec, source)
  const [base, candidate] = versions
  if (base.error || candidate.error) return base.error || candidate.error
  if (spec.neighbor && versions.some(v => v.results[spec.neighbor] !== 'passed')) return 'neighbor_failed'
  if (base.exit !== 1 || base.results[spec.test] !== 'expected_failure') return 'wrong_failure'
  if (candidate.exit !== 0 || candidate.results[spec.test] !== 'passed') return 'candidate_failed'
}

const report = { versions: [BASE_SHA, EXPECTED_SHA].map(sha => ({ sha, commands: [], results: {} })) }
try {
  const { comparison } = JSON.parse(readFileSync(join(RUNNER_TEMP, 'edits/publication.json')))
  if (comparison == null) process.exit(0)
  if (valid(comparison)) {
    Object.assign(report, comparison)
    report.error = compare(comparison, report.versions)
  } else {
    report.error = 'invalid_comparison'
  }
} catch {
  report.error = 'preparation_failed'
}
report.ok = !report.error
const output = join(RUNNER_TEMP, 'comparison')
mkdirSync(output, { recursive: true })
writeFileSync(join(output, 'report.json'), JSON.stringify(report, null, 2))
if (!report.ok) {
  console.error('Comparison failed:', report.error)
  process.exitCode = 1
}
