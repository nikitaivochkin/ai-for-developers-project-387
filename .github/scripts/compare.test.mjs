import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'

const comparison = {
  kind: 'feature', file: 'backend/tests/test_slots.py',
  test: 'test_booking', expected: 'slot already taken',
}

const scenario = `
import os
from pathlib import Path
from slots import available

def test_booking():
    assert not {'AGENT_GITHUB_TOKEN', 'GH_TOKEN', 'OPENCODE_API_KEY'} & os.environ.keys()
    Path('created-by-test').touch()
    print('private-data')
    assert available(10), 'slot already taken'
`

function fixture(t, source = scenario, { shallow = false, symlink = false } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'comparison-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const repo = join(cwd, 'candidate')
  mkdirSync(join(cwd, 'edits'))
  mkdirSync(join(repo, 'backend/tests'), { recursive: true })
  const git = (...args) => execFileSync('git', args, {
    cwd: repo, encoding: 'utf8', env: { HOME: cwd, PATH: process.env.PATH },
  }).trim()
  git('init', '-q')
  git('config', 'user.email', 'test@example.invalid')
  git('config', 'user.name', 'Test')
  for (const name of ['pyproject.toml', 'uv.lock']) {
    copyFileSync(join('backend', name), join(repo, 'backend', name))
  }
  function commit(code) {
    writeFileSync(join(repo, 'backend/slots.py'), code)
    git('add', '.')
    git('commit', '-qm', 'test: slots')
    return git('rev-parse', 'HEAD')
  }

  const outside = join(cwd, 'outside')
  if (symlink) symlinkSync(outside, join(repo, comparison.file))
  const base = commit('def available(hour): return hour != 10')
  if (shallow) {
    const origin = join(cwd, 'origin')
    renameSync(repo, origin)
    execFileSync('git', ['clone', '-q', '--depth=1', pathToFileURL(origin).href, repo])
    git('config', 'user.email', 'test@example.invalid')
    git('config', 'user.name', 'Test')
    git('checkout', '-q', '--detach', base)
  }
  if (symlink) git('rm', '-q', comparison.file)
  mkdirSync(join(repo, 'backend/tests'), { recursive: true })
  writeFileSync(join(repo, comparison.file), source)
  const candidate = commit('def available(hour): return True')
  const env = {
    ...process.env, RUNNER_TEMP: cwd, BASE_SHA: base, EXPECTED_SHA: candidate,
    OPENCODE_API_KEY: 'private-data', AGENT_GITHUB_TOKEN: 'private-data', GH_TOKEN: 'private-data',
  }
  function run(spec = comparison) {
    writeFileSync(join(cwd, 'edits/publication.json'), JSON.stringify({ comparison: spec }))
    const script = join(import.meta.dirname, 'compare.mjs')
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, 'candidate'], {
      env, cwd, encoding: 'utf8',
    })
    const path = join(cwd, 'comparison/report.json')
    const report = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null
    assert.doesNotMatch(stdout + stderr + JSON.stringify(report), /private-data/)
    return { status, report, stderr }
  }
  return { run, base, candidate, git, env, outside }
}

test('one new pytest assertion fails on the base and passes in an isolated candidate', t => {
  const { run, base, candidate, git } = fixture(t, scenario, { shallow: true })
  assert.equal(git('rev-parse', '--is-shallow-repository'), 'true')
  assert.equal(git('branch', '--show-current'), '')
  const { status, report, stderr } = run()
  assert.equal(status, 0, stderr)
  assert.equal(report.ok, true)
  assert.deepEqual(report.versions.map(v => v.sha), [base, candidate])
  assert.deepEqual(report.versions.map(v => v.results.test_booking), ['expected_failure', 'passed'])
  assert.equal(report.expected, comparison.expected)
  for (const version of report.versions) {
    assert.doesNotMatch(version.commands.join(' '), /Users\/|\/home\//)
    assert.match(version.commands.join(' '), /tests\/test_slots\.py::test_booking/)
  }
  assert.equal(git('status', '--short'), '')
})

const fix = { ...comparison, kind: 'fix', neighbor: 'test_neighbor' }
const twoTests = scenario + `
def test_neighbor():
    assert available(11)
`

test('a fix must keep the adjacent slot available on both commits', t => {
  const { run } = fixture(t, twoTests)
  const { status, report } = run(fix)
  assert.equal(status, 0)
  assert.deepEqual(report.versions.map(v => v.results.test_neighbor), ['passed', 'passed'])
})

test('a neighbor regression is reported separately and blocks the fix', t => {
  const { run } = fixture(t, twoTests.replace('assert available(11)', 'assert not available(10)'))
  const { status, report } = run(fix)
  assert.equal(status, 1)
  assert.equal(report.ok, false)
  assert.deepEqual(report.versions.map(v => v.results.test_neighbor), ['passed', 'AssertionError'])
})

for (const [cause, code, reason] of [
  ['missing dependency', 'import absent_package', 'ModuleNotFoundError'],
  ['wrong assertion', 'assert False, "other violation"', 'AssertionError'],
  ['different exception', 'raise ValueError("slot already taken")', 'ValueError'],
  ['assertion in helper', 'helper()', 'AssertionError'],
  ['setup', 'pass', 'setup_failed'],
  ['teardown', 'pass', 'teardown_failed'],
  ['unexpected pass', 'return', 'passed'],
]) {
  test('rejects a false red from ' + cause, t => {
    const source = `
import pytest

def helper():
    assert False, "slot already taken"

@pytest.fixture(autouse=True)
def prepare():
    if not available(10) and "${cause}" == "setup":
        assert False, "slot already taken"
    yield
    if not available(10) and "${cause}" == "teardown":
        assert False, "slot already taken"
` + scenario.replace('    print', '    if not available(10):\n        ' + code + '\n    print')
    const { status, report } = fixture(t, source).run()
    assert.equal(status, 1)
    assert.equal(report.ok, false)
    assert.equal(report.versions[0].results.test_booking, reason)
    assert.equal(report.versions[1].results.test_booking, 'passed')
  })
}

test('rejects changing the test file during execution', t => {
  const source = scenario.replace('    print', "    Path(__file__).write_text('')\n    print")
  const { status, report } = fixture(t, source).run()
  assert.equal(status, 1)
  assert.equal(report.error, 'test_changed')
})

test('rejects selecting another test with the same name from a different module', t => {
  const source = `exec(compile(${JSON.stringify(scenario)}, 'other.py', 'exec'))`
  const { status, report } = fixture(t, source).run()
  assert.equal(status, 1)
  assert.equal(report.versions[0].error, 'scenario_mismatch')
})

test('never writes a new test through an existing symlink', t => {
  const { outside, run } = fixture(t, scenario, { symlink: true })
  assert.equal(run().report.error, 'new_test_required')
  assert.equal(existsSync(outside), false)
})

test('mismatched parent or head cannot produce evidence', t => {
  const { run, env, base, candidate } = fixture(t)
  env.BASE_SHA = candidate
  assert.equal(run().report.error, 'revision_mismatch')
  env.BASE_SHA = base
  env.EXPECTED_SHA = base
  assert.equal(run().report.error, 'revision_mismatch')
})

test('rejects unsafe selectors, missing or duplicate neighbor and arbitrary commands', t => {
  const { run } = fixture(t)
  for (const invalid of [
    { file: '../other.py' }, { test: 'test_booking; echo foo' }, { kind: 'fix' },
    { kind: 'fix', neighbor: 'test_booking' }, { command: 'echo nope' }, { expected: '' },
  ]) {
    const { status, report } = run({ ...comparison, ...invalid })
    assert.equal(status, 1)
    assert.equal(report.error, 'invalid_comparison')
  }
})

test('no evidence is claimed when comparison is not applicable', t => {
  const { status, report } = fixture(t).run(null)
  assert.equal(status, 0)
  assert.equal(report, null)
})

test('browser comparisons install Vite and Chromium in both copies before tests', t => {
  const { run, env } = fixture(t)
  const bin = env.RUNNER_TEMP
  writeFileSync(join(bin, 'npm'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  writeFileSync(join(bin, 'uv'), `#!/bin/sh
case "$*" in
  *"playwright install"*) touch chromium-installed; exit 0 ;;
  *) test -f chromium-installed || exit 2; exec "${execFileSync('which', ['uv'], { encoding: 'utf8' }).trim()}" "$@" ;;
esac
`, { mode: 0o755 })
  env.PATH = bin + ':' + env.PATH
  const { status, report } = run({ ...comparison, browser: true })
  assert.equal(status, 0)
  for (const version of report.versions) {
    assert.match(version.commands[0], /npm ci --prefix frontend/)
    assert.match(version.commands[1], /playwright install --only-shell chromium/)
  }
})

test('raising the expected message manually cannot substitute for the assertion', t => {
  const source = scenario.replace('    print',
    '    if not available(10): raise AssertionError("slot already taken")\n    print')
  const { status, report } = fixture(t, source).run()
  assert.equal(status, 1)
  assert.equal(report.versions[0].results.test_booking, 'AssertionError')
})

test('rejects an explicit raise on the same line as the expected assert', t => {
  const source = `
from slots import available

def test_booking():
    if not available(10): assert True, 'slot already taken'; raise AssertionError('slot already taken')
`
  const { status, report } = fixture(t, source).run()
  assert.deepEqual(report.versions.map(v => v.results.test_booking), ['AssertionError', 'passed'])
  assert.equal(report.ok, false)
  assert.equal(status, 1)
})

test('accepts an expected assert with a multiline condition', t => {
  const source = scenario.replace('assert available(10)', `assert (
        available(10)
        and available(11)
    )`)
  const { status, report } = fixture(t, source).run()
  assert.deepEqual(report.versions.map(v => v.results.test_booking), ['expected_failure', 'passed'])
  assert.equal(report.ok, true)
  assert.equal(status, 0)
})

test('a dependency that is missing during collection is not a failed assertion', t => {
  const source = scenario + '\nif not available(10): import absent_package\n'
  const { status, report } = fixture(t, source).run()
  assert.equal(status, 1)
  assert.equal(report.versions[0].error, 'collection_failed')
  assert.equal(report.versions[1].results.test_booking, 'passed')
})

test('tool failure cannot expose arbitrary output or pass as the expected failure', t => {
  const { run, env } = fixture(t)
  writeFileSync(join(env.RUNNER_TEMP, 'uv'), `#!/bin/sh
echo '{"tests/test_slots.py::test_booking":"private-data"}'
exit 1
`, { mode: 0o755 })
  env.PATH = env.RUNNER_TEMP + ':' + env.PATH
  const { status, report } = run()
  assert.equal(status, 1)
  assert.equal(report.error, 'execution_failed')
})
