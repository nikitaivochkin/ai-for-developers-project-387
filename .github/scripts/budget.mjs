function requireHistory(condition) {
  if (!condition) throw new Error('Incomplete Actions history')
}

async function list(env, path, field) {
  const url = `https://api.github.com/repos/${env.GITHUB_REPOSITORY}/actions/${path}`
  const items = new Map()
  let total
  for (let page = 1; ; page++) {
    const response = await fetch(`${url}?per_page=100&page=${page}`, {
      headers: { Authorization: `Bearer ${env.GH_TOKEN}` },
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) throw new Error('Actions unavailable')
    const data = await response.json()
    if (page === 1) total = data.total_count
    requireHistory(Number.isSafeInteger(total) && total >= 0 && total === data.total_count)
    const batch = data[field]
    requireHistory(Array.isArray(batch) && batch.length === Math.min(100, total - items.size))
    for (const item of batch) {
      requireHistory(Number.isSafeInteger(item.id) && item.id > 0 && !items.has(item.id))
      items.set(item.id, item)
    }
    if (items.size === total) return items
  }
}

// The step result survives cancellation or failure of the enclosing job.
// A re-run of check or publish alone has no agent step in that attempt.
async function admitted(env, run, attempt, role) {
  const jobs = await list(env, `runs/${run.id}/attempts/${attempt}/jobs`, 'jobs')
  const pending = attempt === run.run_attempt && ['queued', 'in_progress', 'pending'].includes(run.status)
  requireHistory(jobs.size || pending)
  // Only a re-run can contain check/publish without the original agent job.
  let sessionSkipped = false
  let admission
  for (const job of jobs.values()) {
    requireHistory(job.run_id === run.id && job.run_attempt === attempt && Array.isArray(job.steps))
    requireHistory(typeof job.name === 'string' && job.name.length > 0)
    if (role === 'manual') {
      requireHistory(['authorize', 'session', 'session / agent', 'session / check', 'session / publish'].includes(job.name))
      if (['session', 'session / agent'].includes(job.name) && job.conclusion === 'skipped') sessionSkipped = true
    } else {
      requireHistory(['authorize', 'analyze', 'publish'].includes(job.name))
      if (job.name === 'analyze' && ['skipped', 'cancelled'].includes(job.conclusion)) sessionSkipped = true
    }
    const markers = job.steps.filter(step => step.name === 'OpenCode admission')
    if (!markers.length) {
      requireHistory(!['session / agent', 'analyze'].includes(job.name) || job.conclusion === 'skipped' ||
        (job.name === 'analyze' && job.conclusion === 'cancelled' && job.steps.length === 0) ||
        (pending && job.status === 'queued'))
      continue
    }
    requireHistory(job.name === (role === 'manual' ? 'session / agent' : 'analyze'))
    requireHistory(!admission && markers.length === 1)
    admission = markers[0].conclusion
    requireHistory(['success', 'failure', 'cancelled', 'skipped'].includes(admission))
  }
  if (attempt === 1 && !pending) requireHistory(admission || sessionSkipped)
  return admission === 'success'
}

export async function budget({ number, role, eventKey }, env) {
  requireHistory(role === 'manual' || role === 'review')
  const prefix = `OpenCode ${role} #${number} `
  const workflow = role === 'manual' ? 'opencode.yml' : 'opencode-review.yml'
  const limit = role === 'manual' && env.OPENCODE_LIMIT_ONE_PR === String(number) ? 1 : 5
  const runs = await list(env, `workflows/${workflow}/runs`, 'workflow_runs')
  const current = runs.get(Number(env.GITHUB_RUN_ID))
  requireHistory(current?.display_title === prefix + eventKey && String(current.run_attempt) === env.GITHUB_RUN_ATTEMPT)
  let used = 0
  for (const run of runs.values()) {
    if (!run.display_title.startsWith(prefix)) continue
    requireHistory(Number.isSafeInteger(run.run_attempt) && run.run_attempt > 0)
    const previous = run.run_attempt - (run === current ? 1 : 0)
    for (let attempt = 1; attempt <= previous; attempt++) {
      if (!await admitted(env, run, attempt, role)) continue
      if (run !== current && run.display_title === current.display_title) return 'duplicate'
      used++
    }
  }
  return used >= limit ? 'limit_exhausted' : 'admitted'
}
