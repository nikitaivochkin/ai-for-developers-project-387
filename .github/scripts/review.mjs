import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { budget } from './budget.mjs'
import { RunFailure } from './opencode.mjs'
import { collect } from './review-context.mjs'
import { analyze, comment } from './review-report.mjs'

function github(env) {
  async function request(path, body) {
    const response = await fetch(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/${path}`, {
      method: body ? 'POST' : 'GET', body: JSON.stringify(body),
      headers: { Authorization: 'Bearer ' + env.GH_TOKEN, 'Content-Type': 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) throw new Error('GitHub unavailable')
    return response.json()
  }
  async function list(path, field) {
    const rows = []
    const separator = path.includes('?') ? '&' : '?'
    for (let page = 1; ; page++) {
      const response = await request(path + separator + 'per_page=100&page=' + page)
      const batch = field ? response[field] : response
      if (!Array.isArray(batch)) throw new Error('Invalid GitHub page')
      rows.push(...batch)
      if (batch.length < 100) return rows
    }
  }
  return { request, list }
}

function eligible(pr, env) {
  const { user, head, base } = pr
  if (pr.state !== 'open' || pr.draft !== false || String(pr.number) !== env.PR_NUMBER ||
      !head?.ref || head.sha !== env.HEAD_SHA || head.repo?.full_name !== env.GITHUB_REPOSITORY ||
      base?.repo?.full_name !== env.GITHUB_REPOSITORY) return false
  if (user?.type === 'User') {
    return env.GITHUB_EVENT_NAME === 'workflow_run' && user.login === env.GITHUB_REPOSITORY_OWNER
  }
  return user?.type === 'Bot' && user.login === 'github-actions[bot]' && user.id === 41898282 &&
    base.ref === 'master' && head.ref === 'release-please--branches--master' &&
    pr.labels?.some(label => label.name === 'autorelease: pending')
}

export async function review(mode, env) {
  if (!/^[1-9]\d*$/.test(env.PR_NUMBER) || !/^[a-f0-9]{40}$/.test(env.HEAD_SHA) ||
      !['workflow_run', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME)) throw new Error('Invalid event')
  const output = (key, value) => appendFileSync(env.GITHUB_OUTPUT, key + '=' + value + '\n')
  if (mode === 'analyze') return output('result', await analyze(env))
  const api = github(env)
  const pr = await api.request('pulls/' + env.PR_NUMBER)
  if (!eligible(pr, env)) return
  if (mode === 'authorize') return output('eligible', 'true')
  if (mode === 'gate') {
    const decision = await budget({ number: pr.number, role: 'review', eventKey: env.HEAD_SHA }, env)
    return output('decision', decision)
  }
  if (mode === 'prepare') {
    const input = await collect(pr, api, env)
    if (!eligible(await api.request('pulls/' + pr.number), env)) return
    const cwd = join(env.RUNNER_TEMP, 'review')
    mkdirSync(cwd)
    // Keep JSON lines below OpenCode's read limit even after escaping.
    const readable = (_, value) => typeof value === 'string' && value.length > 300 ? value.match(/.{1,300}/gsu) : value
    writeFileSync(join(cwd, 'input.json'), JSON.stringify(input, readable, 2), { flag: 'wx', mode: 0o600 })
    return output('ready', 'true')
  }
  if (mode === 'publish') {
    const { marker, body } = comment(env)
    const path = 'issues/' + pr.number + '/comments'
    const comments = await api.list(path)
    if (comments.some(c => c.user?.type === 'Bot' && c.user.login === 'github-actions[bot]' &&
        c.body?.startsWith(marker))) return
    if (!eligible(await api.request('pulls/' + pr.number), env)) return
    return api.request(path, { body })
  }
  throw new Error('Invalid review step')
}

if (import.meta.main) {
  const mode = process.argv[2]
  try {
    await review(mode, process.env)
  } catch (error) {
    process.exitCode = 1
    let reason = 'infra'
    if (mode === 'analyze' && process.env.OPENCODE_API_KEY?.trim()) {
      if (error instanceof RunFailure && ['timeout', 'provider_timeout'].includes(error.code)) reason = 'timeout'
      else if (!(error instanceof RunFailure && error.code === 'spawn')) reason = 'agent_failed'
    }
    console.error('OpenCode review', mode, reason)
    appendFileSync(process.env.GITHUB_OUTPUT, 'failure=' + reason + '\n')
  }
}
