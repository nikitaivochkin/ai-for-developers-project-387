function references(body, repository) {
  const issues = new Map()
  const links = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/(\d+)(?:#issuecomment-(\d+))?|(?<![\w/])#(\d+)\b/gi
  for (const [, repo, id, comment, short] of (body ?? '').matchAll(links)) {
    if (repo && repo.toLowerCase() !== repository.toLowerCase()) continue
    const number = Number(id ?? short)
    if (!Number.isSafeInteger(number) || number < 1) continue
    if (!issues.has(number)) issues.set(number, new Set())
    if (comment) issues.get(number).add(comment)
  }
  return issues
}

function message({ id, user, body, state, path, line, diff_hunk, commit_id, in_reply_to_id, created_at }) {
  return { id, login: user?.login, type: user?.type, body, state, path, line, diff_hunk, commit_id, in_reply_to_id, created_at }
}

async function linkedIssues(pr, api, env, gaps) {
  const issues = []
  const approvals = []
  const links = references(pr.body, env.GITHUB_REPOSITORY)
  if (!links.size) gaps.push('Нет ссылок на задачи в этом репозитории.')
  if (links.size > 20) gaps.push('Собраны только первые 20 ссылок на задачи.')
  for (const [number, ids] of [...links].slice(0, 20)) {
    try {
      const { title, body, state, pull_request } = await api.request('issues/' + number)
      if (pull_request) continue
      const issue = { number, title, body, state }
      issues.push(issue)
      issue.comments = (await api.list('issues/' + number + '/comments')).map(message)
      for (const id of ids) {
        const comment = issue.comments.find(c => String(c.id) === id)
        if (!comment) gaps.push(`В #${number} нет комментария ${id}.`)
        else if (comment.type !== 'User' || comment.login !== env.GITHUB_REPOSITORY_OWNER) {
          gaps.push(`Комментарий ${id} в #${number} написан не владельцем.`)
        } else approvals.push({ number, id, body: comment.body })
      }
    } catch {
      gaps.push(`Недоступна задача #${number} или её обсуждение.`)
    }
  }
  if (!approvals.length) gaps.push('Нет проверенной ссылки на комментарий владельца о согласовании.')
  return { issues, approvals }
}

export async function collect(pr, api, env) {
  const gaps = []
  const sha = pr.head.sha
  const path = 'pulls/' + pr.number
  async function list(name, url, field) {
    try {
      return await api.list(url, field)
    } catch {
      gaps.push(`Недоступен источник ${name}.`)
      return []
    }
  }
  const files = (await list('diff', path + '/files'))
    .map(({ filename, previous_filename, status, patch }) => ({ filename, previous_filename, status, patch }))
  if (files.length !== pr.changed_files || files.some(file => !file.patch)) gaps.push('Получен неполный diff.')
  const comments = (await list('обсуждение PR', 'issues/' + pr.number + '/comments')).map(message)
  const inline = (await list('комментарии к строкам', path + '/comments')).map(message)
  const reviews = (await list('ревью', path + '/reviews')).map(message)
  const ci = {}
  for (const [name, url, field] of [
    ['check-runs', `commits/${sha}/check-runs`, 'check_runs'],
    ['statuses', `commits/${sha}/statuses`],
    ['actions', 'actions/runs?head_sha=' + sha, 'workflow_runs'],
  ]) {
    const entries = await list(name, url, field)
    // Statuses are scoped by the URL, newest first, with no SHA in the payload.
    const current = name === 'statuses'
      ? entries.filter((item, index) => entries.findIndex(row => row.context === item.context) === index)
      : entries.filter(item => item.head_sha === sha)
    ci[name] = current
      .map(({ name, context, status, state, conclusion, html_url, target_url }) =>
        ({ name, context, status, state, conclusion, html_url, target_url }))
    if (!ci[name].length) gaps.push(`Нет результатов ${name} для head SHA.`)
    if (ci[name].some(item => item.state === 'pending' || (!item.state && item.status !== 'completed'))) {
      gaps.push(`На момент сбора проверки ${name} не завершены.`)
    }
  }
  const { number, title, body } = pr
  const linked = await linkedIssues(pr, api, env, gaps)
  return { number, title, body, sha, files, comments, inline, reviews, ci, ...linked, gaps }
}
