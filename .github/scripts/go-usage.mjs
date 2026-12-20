import { appendFileSync } from 'node:fs'

const limits = { rolling: '5 часов', weekly: 'Неделя', monthly: 'Месяц' }

async function readUsage(key) {
  try {
    const response = await fetch('https://opencode.ai/inference/go/v1/usage', {
      headers: { Authorization: `Bearer ${key}` },
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    })
    if (response.ok) return (await response.json()).usage
  } catch {
    // Network failures and invalid JSON leave this reading unavailable.
  }
}

// Only validated numbers and normalized timestamps may reach the public report.
function meter(reading) {
  const { percent, resetsAt } = reading ?? {}
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) return
  if (typeof resetsAt !== 'string' || !Number.isFinite(Date.parse(resetsAt))) return
  return { percent, resetsAt: new Date(resetsAt).toISOString() }
}

function percent(meter) {
  return meter ? `${meter.percent}%` : 'недоступно'
}

function delta(start, end) {
  if (!start || !end) return '—'
  if (start.resetsAt !== end.resetsAt) return 'смена окна'
  return `${end.percent - start.percent} п. п.`
}

function summary(model, before, after) {
  const rows = Object.entries(limits).map(([limit, label]) => {
    const start = meter(before?.[limit])
    const end = meter(after?.[limit])
    const reset = end?.resetsAt ?? start?.resetsAt ?? '—'
    return `| ${label} | ${percent(start)} | ${percent(end)} | ${delta(start, end)} | ${reset} |`
  })
  return [
    `### OpenCode Go · ${model}`, '',
    '| Лимит | До | После | Изменение | Сброс (UTC) |',
    '| --- | --- | --- | --- | --- |',
    ...rows, '',
    'Целые проценты относятся ко всей подписке и учитывают параллельные запросы.', '',
  ].join('\n')
}

export async function withUsage(model, { OPENCODE_API_KEY, GITHUB_STEP_SUMMARY }, run) {
  if (!GITHUB_STEP_SUMMARY) return run()
  const before = await readUsage(OPENCODE_API_KEY)
  try {
    return await run()
  } finally {
    const after = await readUsage(OPENCODE_API_KEY)
    try {
      appendFileSync(GITHUB_STEP_SUMMARY, summary(model, before, after))
    } catch {
      console.warn('Не удалось записать Go Usage в сводку Actions.')
    }
  }
}
