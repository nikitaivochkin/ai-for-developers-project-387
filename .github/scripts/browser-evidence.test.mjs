import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parse } from 'yaml'

const file = new URL('../workflows/browser-evidence.yml', import.meta.url)

function workflow() {
  return parse(readFileSync(file, 'utf8'))
}

test('Chromium checks the author commit on PR updates and the selected ref on dispatch without secrets', () => {
  const { on, permissions, jobs } = workflow()
  assert.deepEqual(on, {
    pull_request: { types: ['opened', 'synchronize', 'reopened'] },
    workflow_dispatch: null,
  })
  assert.deepEqual(permissions, { contents: 'read' })
  assert.deepEqual(Object.keys(jobs), ['chromium'])
  const job = jobs.chromium
  assert.equal(job.permissions, undefined)
  assert.equal(job.if, undefined)
  assert.ok(!/\bsecrets\b|github\.token|OPENCODE_API_KEY|AGENT_GITHUB_TOKEN/i.test(readFileSync(file, 'utf8')))
  assert.equal(job.env.EXPECTED_SHA,
    "${{ github.event_name == 'workflow_dispatch' && github.sha || github.event.pull_request.head.sha }}")
  const checkout = job.steps[0]
  assert.match(checkout.uses, /^actions\/checkout@[a-f0-9]{40}$/)
  assert.deepEqual(checkout.with, { ref: '${{ env.EXPECTED_SHA }}', 'persist-credentials': false })
})

test('before setup, record the actual HEAD and stop on any mismatch, including a short SHA', t => {
  const { steps } = workflow().jobs.chromium
  assert.ok(steps[1]?.run, 'missing HEAD check after checkout')
  assert.equal(steps[1].if, undefined)
  assert.equal(steps[1]['continue-on-error'], undefined)
  const actual = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  for (const [expected, status] of [[actual, 0], ['0'.repeat(40), 1], [actual.slice(0, 7), 1]]) {
    const temp = mkdtempSync(join(tmpdir(), 'browser-sha-'))
    t.after(() => rmSync(temp, { recursive: true, force: true }))
    const check = spawnSync('bash', ['-e', '-c', steps[1].run], {
      env: { ...process.env, RUNNER_TEMP: temp, EXPECTED_SHA: expected }, encoding: 'utf8',
    })
    assert.equal(check.status, status, check.stderr)
    assert.equal(readFileSync(join(temp, 'browser', 'sha.txt'), 'utf8').trim(), actual)
  }
})

test('the browser run always uploads its results and screenshots for this SHA and attempt', () => {
  const { steps } = workflow().jobs.chromium
  const run = steps.find(step => step.run?.startsWith('mise run test-browser'))
  assert.ok(run, 'missing Chromium suite')
  assert.equal(run.if, undefined)
  assert.equal(run['continue-on-error'], undefined)
  assert.equal(run.env.PYTEST_ADDOPTS, '--junit-xml=${{ runner.temp }}/browser/results.xml')
  assert.equal(run.env.CALENDAR_SCREENSHOTS, '${{ runner.temp }}/browser')
  const upload = steps.at(-1)
  assert.match(upload.uses, /^actions\/upload-artifact@[a-f0-9]{40}$/)
  assert.equal(upload.if, 'always()')
  assert.deepEqual(upload.with, {
    name: 'browser-${{ env.EXPECTED_SHA }}-${{ github.run_attempt }}',
    path: '${{ runner.temp }}/browser',
    'if-no-files-found': 'error',
  })
})

test('a passing browser command without the report or a required screenshot cannot turn the job green', t => {
  const { steps } = workflow().jobs.chromium
  const { run } = steps.find(step => step.run?.startsWith('mise run test-browser'))
  const files = ['results.xml', 'confirmation.png', 'retry-confirmation.png', 'upcoming.png', 'retry.png']
  const directory = mkdtempSync(join(tmpdir(), 'browser-files-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  for (const name of files) writeFileSync(join(directory, name), 'fixture')
  for (const missing of [null, ...files]) {
    if (missing) rmSync(join(directory, missing))
    const result = spawnSync('bash', ['-e', '-c', 'mise() { return 0; }\n' + run], {
      env: { CALENDAR_SCREENSHOTS: directory }, encoding: 'utf8',
    })
    assert.equal(result.status, missing ? 1 : 0, missing ?? result.stderr)
    if (missing) writeFileSync(join(directory, missing), 'fixture')
  }
})
