import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export function editsDigest() {
  const dir = join(process.env.RUNNER_TEMP, 'edits')
  const hashes = ['changes.patch', 'publication.json'].map(file =>
    createHash('sha256').update(readFileSync(join(dir, file))).digest('hex'))
  return hashes.join('.')
}

export function publicationFor() {
  const path = join(process.env.RUNNER_TEMP, 'edits', 'publication.json')
  return JSON.parse(readFileSync(path, 'utf8'))
}

function number(value) {
  return Number.isSafeInteger(value) && value > 0
}

// Closing references belong to the structured list only, never to prose or a commit.
function text(value) {
  return typeof value === 'string' && value.length > 0 && value === value.trim() &&
    !/[\x00-\x1f]|\b(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?)\b:?\s*(?:#|https?:|[\w.-]+\/[\w.-]+#)/i.test(value)
}

function requiresComparison(message, paths) {
  if (/^(feat|fix)\b/.test(message) || /^[^:]+!:/.test(message)) return true
  if (/^(refactor|style)\b/.test(message)) return false
  return paths.some(path => {
    if (!/^(api|backend|frontend)\//.test(path) || /^(backend|frontend)\/tests\//.test(path)) return false
    if (/^docs\b/.test(message) && /(?:\/README|\.(?:md|markdown|rst|adoc|txt))$/i.test(path)) return false
    if (/^test\b/.test(message) && /\.(test|spec)\.[jt]sx?$/.test(path)) return false
    return true
  })
}

export class ApprovalError extends Error {}

export function githubTime(value) {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value.slice(0, -1) + '.000Z'
}

function validateSpecification(request, specification, prefix) {
  const commands = request.split(/(?:^|\s)(?:\$mattpocock-skills:)?implement-spec(?=\s|$)/i)
  if (commands.length !== 2) throw new ApprovalError()
  const [target, next, following] = commands[1].trim().replace(/^к\s+/i, '').split(/\s+/, 3)
  const reference = target.replace(/[.,;:!?]$/, '')
  if (reference !== '#' + specification && reference !== prefix + specification) throw new ApprovalError()
  const alternative = /^(?:или|либо|or)$/i.test(next) ? following : next
  if (/^(?:#|https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/)\d+[.,;:!?]?$/i.test(alternative)) throw new ApprovalError()
}

export function validateApproval(task, info) {
  const { approval, specification } = info
  const prefix = 'https://github.com/' + process.env.GITHUB_REPOSITORY + '/issues/'
  if (!githubTime(task.requestedAt) || !text(approval) || !approval.startsWith(prefix)) throw new ApprovalError()
  const match = /^([1-9]\d*)#issuecomment-[1-9]\d*$/.exec(approval.slice(prefix.length))
  const source = sourceIssue(task, process.env.BRANCH, info)
  if (!match || (match[1] !== String(source) && match[1] !== String(specification))) throw new ApprovalError()
  if (task.pr) return
  validateSpecification(task.request, specification, prefix)
  const links = task.request.split(/\s+/).filter(word => word.includes('#issuecomment-'))
  if (links.length !== 1 || links[0].replace(/[.,;:!?]$/, '') !== approval) throw new ApprovalError()
}

export function validatePublication(task, info, paths) {
  const { message, comparison, reason, specification, tickets, approval, closes } = info
  if (![message, info.review, info.risk, info.affected, info.coverage, info.revert, info.recovery, info.data].every(text) ||
      !/^(?:feat|fix|docs|ci|build|refactor|perf|test|style|chore|revert)(?:\([\w./-]+\))?!?: \S/.test(message) ||
      message.length > 180 || /#\d/.test(message)) throw new Error('Invalid publication details')

  if (comparison === null) {
    if (!text(reason) || requiresComparison(message, paths)) throw new Error('Comparison required')
  } else if (!['feature', 'fix'].includes(comparison?.kind) ||
      (/^fix\b/.test(message) && comparison.kind !== 'fix')) {
    throw new Error('Invalid comparison')
  }

  if (task.pr && [specification, tickets, approval, closes].every(field => field === undefined)) return
  const source = sourceIssue(task, process.env.BRANCH, info)
  const linked = new Set([source])
  if (task.pr || /\bimplement-spec\b/i.test(task.request) || specification != null || approval || tickets?.length) {
    validateApproval(task, info)
    if (!number(specification) || !Array.isArray(tickets) || !tickets.length) throw new Error('Missing specification or tickets')
    linked.add(specification)
    for (const ticket of tickets) {
      if (!number(ticket.number) || linked.has(ticket.number) || !text(ticket.result)) throw new Error('Invalid ticket')
      linked.add(ticket.number)
    }
  }
  if (!Array.isArray(closes) || new Set(closes).size !== closes.length ||
      !closes.every(id => linked.has(id))) throw new Error('Unknown issue')
}

function sourceIssue(task, branch, info) {
  if (!task.pr) return task.number
  const generated = branch.match(/^opencode\/issue-([1-9]\d*)-\d+$/)
  const source = generated ? Number(generated[1]) : info.sourceIssue
  if (!number(source) || source === task.number) throw new Error('Missing source issue')
  return source
}

export function subject(task, branch, info) {
  const source = sourceIssue(task, branch, info)
  return `${info.message} (#${source})`
}

// Bind the rendered block to the original scope. A checksum detects edits, not authorship.
function ticketDigest(source, info, contents) {
  const numbers = info.tickets.map(ticket => ticket.number).sort((a, b) => a - b)
  const scope = [source, info.specification, info.approval, info.approvalUpdatedAt, numbers]
  return createHash('sha256').update(JSON.stringify(scope)).update(contents).digest('hex')
}

function ticketBlock(source, info) {
  const lines = info.tickets.map(ticket => `- #${ticket.number} — ${ticket.result}`)
  if (info.closes.length) lines.push('', ...info.closes.map(id => 'Closes #' + id))
  const contents = lines.join('\n')
  return `<!-- opencode:results ${ticketDigest(source, info, contents)} -->\n${contents}\n<!-- /opencode:results -->`
}

export function updatedDescription(task, info, body = '') {
  const result = description(task, info)
  if (info.tickets) {
    const source = sourceIssue(task, process.env.BRANCH, info)
    const block = /^<!-- opencode:results ([0-9a-f]{64}) -->\r?\n([\s\S]*?)\r?\n<!-- \/opencode:results -->$/m.exec(body)
    if (!block || body.split('opencode:results').length !== 3 ||
        ticketDigest(source, info, block[2].replaceAll('\r\n', '\n')) !== block[1]) {
      throw new ApprovalError('Missing or changed ticket results')
    }
    body = body.replace(block[0], () => ticketBlock(source, info))
  }
  return body ? body + '\n\n' + result : result
}

export function description(task, info, commentId) {
  const { GITHUB_REPOSITORY, GITHUB_RUN_ID, CHECK_ATTEMPT, CHECKED_SHA, BRANCH } = process.env
  const repo = 'https://github.com/' + GITHUB_REPOSITORY
  const run = `${repo}/actions/runs/${GITHUB_RUN_ID}/attempts/${CHECK_ATTEMPT}`
  const lines = []
  if (task.pr) {
    lines.push('## ' + subject(task, BRANCH, info))
  } else {
    lines.push('## Задачи', '', 'Обращение #' + task.number)
    if (info.specification) {
      lines.push('Спецификация #' + info.specification, `[Согласование владельца](${info.approval})`, '')
      lines.push(ticketBlock(task.number, info))
    } else {
      lines.push(`[Поручение владельца](${repo}/issues/${task.number}#issuecomment-${commentId})`)
    }
  }
  lines.push('', '## Риск', '', info.risk, '', 'Кого затронет — ' + info.affected,
    '', 'Почему достаточно проверок — ' + info.coverage,
    '', '## Откат', '', info.revert, '', 'Проверка восстановления — ' + info.recovery,
    '', 'Сохранённые данные — ' + info.data,
    '', '## Проверки', '', 'Внутреннее ревью — ' + info.review,
    '', `- [\`mise run check\` прошёл](${run}) для \`${CHECKED_SHA}\`.`,
    comparisonResult(info),
    `- [Проверить задание chromium после push](${repo}/commit/${CHECKED_SHA}/checks). Артефакт \`browser-${CHECKED_SHA}-<попытка>\`.`)
  if (!task.pr && !info.specification && info.closes.length) lines.push('', ...info.closes.map(id => 'Closes #' + id))
  return lines.join('\n')
}

export function comparisonResult(info) {
  const {
    GITHUB_REPOSITORY, GITHUB_RUN_ID, CHECK_ATTEMPT, CHECKED_SHA, BASE_SHA, COMPARISON_URL,
  } = process.env
  if (!/^[1-9]\d*$/.test(CHECK_ATTEMPT) || !/^[a-f0-9]{40}$/.test(CHECKED_SHA)) {
    throw new Error('Missing check result')
  }
  if (!info.comparison) return `- Сравнение версий не применимо. ${info.reason}`
  const prefix = `https://github.com/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}/artifacts/`
  if (!COMPARISON_URL?.startsWith(prefix) || !/^\d+$/.test(COMPARISON_URL.slice(prefix.length))) {
    throw new Error('Missing comparison report')
  }
  return `- [comparison-${CHECKED_SHA}-${CHECK_ATTEMPT}](${COMPARISON_URL}) — сравнение с \`${BASE_SHA}\`.`
}
