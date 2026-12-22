import { spawn } from 'node:child_process'
import { appendFileSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promptFor } from './prompt.mjs'
import { commitChanges, createPullRequest, pullRequest, stagedPatch, targetFor, updatePullRequest } from './branches.mjs'
import { ApprovalError, editsDigest } from './publication.mjs'
import { budget } from './budget.mjs'
import { withUsage } from './go-usage.mjs'

// OpenCode read truncates lines at 2,000 characters. Leave room for JSON escapes.
// JSON.stringify revisits each chunk, so count Unicode code points in both operations.
export function readableText(key, value) {
  if (typeof value !== 'string' || value.length <= 300) return value
  const chunks = value.match(/.{1,300}/gsu)
  return chunks.length > 1 ? chunks : value
}

export function parseCommand(body) {
  const command = body?.match(/^\/(?:oc|opencode)\s+(--kimi\s+)?([\s\S]*)/)
  const request = command?.[2].trim()
  if (!request || /^-\S/.test(request)) return null
  const model = command[1] ? 'opencode-go/kimi-k3.1-pro' : 'opencode-go/deepseek-v4.1-flash'
  return { model, request }
}

export function authorize({ action, issue, pull_request, comment }, owner, repository) {
  const number = (issue ?? pull_request)?.number
  const pr = Boolean(issue?.pull_request || pull_request)
  if (action !== 'created' || !Number.isSafeInteger(number) || (pr && !repository) ||
      comment?.user?.type !== 'User' || comment.user.login !== owner) return null

  if (pull_request && (pull_request.head?.repo?.full_name !== repository || !pull_request.head.ref)) return null
  const command = parseCommand(comment.body)
  return command && { number, ...command, ...(pr && { pr, reviewBranch: pull_request?.head.ref }) }
}

export function runOpenCode(task, prompt, options) {
  return withUsage(task.model, options.env ?? process.env, () => runCLI(task, prompt, options))
}

async function runCLI(task, prompt, options) {
  // A single Linux argument is limited to 128 KiB even when ARG_MAX is larger.
  if (Buffer.byteLength(prompt) < 128 * 1024) return { answer: await launch(task, [prompt], options) }

  const name = `.opencode-${crypto.randomUUID()}.txt`
  const path = join(options.cwd ?? process.cwd(), name)
  writeFileSync(path, prompt, { flag: 'wx', mode: 0o600 })
  try {
    const answer = await launch(task, ['--file', name, 'Выполни запрос владельца из приложенного файла.'], options)
    return { answer, attachment: name }
  } finally {
    unlinkSync(path)
  }
}

const manualCliTimeout = 90 * 60_000
const automaticCliTimeout = 20 * 60_000
// Only these codes cross the step boundary. Never forward CLI output or exception text.
const failures = new Map([
  ['limit_exhausted', 'Бюджет ручных запусков исчерпан, нужен человек.'],
  ['duplicate', 'Команда уже получила допуск.'],
  ['provider_timeout', 'Истекло время ожидания ответа провайдера модели.'],
  ['provider', 'OpenCode сообщил об ошибке провайдера модели.'],
  ['retry', 'OpenCode запросил повторную попытку. Автоматические повторы отключены.'],
  ['session', 'OpenCode сообщил об ошибке сессии.'],
  ['spawn', 'Не удалось запустить CLI OpenCode.'],
  ['exit', 'CLI OpenCode завершился с ошибкой или был прерван.'],
  ['unsafe', 'Публикация небезопасного ответа или патча остановлена.'],
  ['invalid', 'CLI OpenCode не вернул корректный итоговый ответ.'],
])

function failureMessage(code, timeout) {
  if (code !== 'timeout') return failures.get(code)
  return `OpenCode не уложился в ${timeout / 60_000} минут. Поручение могло быть выполнено частично. Проверьте результат перед повторным запуском.`
}

export class RunFailure extends Error {
  constructor(code, timeout) {
    super(failureMessage(code, timeout))
    this.code = code
  }
}

function launch(task, message, { cwd, env = process.env, timeout = automaticCliTimeout }) {
  const { PATH, HOME, GH_TOKEN, OPENCODE_API_KEY, OPENCODE_CONFIG_CONTENT } = env
  const args = [
    'run', '--standalone', '--auto', '--archived', '--format', 'json',
    '--model', task.model, '--title', `GitHub #${task.number}`, ...message,
  ]
  const child = spawn('opencode', args, {
    cwd, detached: true, stdio: ['ignore', 'pipe', 'ignore'],
    env: {
      PATH, HOME, GH_TOKEN, OPENCODE_API_KEY, OPENCODE_CONFIG_CONTENT,
      OPENCODE_CONFIG: env.OPENCODE_CONFIG, OPENCODE_CONFIG_PROJECT_DISABLE: '1',
    },
  })
  return new Promise((resolve, reject) => {
    let answer = ''
    let messageID
    let finished = false
    // CLI and its private server belong to a separate process group on the Linux runner.
    const stop = code => {
      reject(new RunFailure(code, timeout))
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch (error) {
        if (error.code !== 'ESRCH') console.warn('Не удалось остановить группу процессов OpenCode.')
      }
    }
    const deadline = setTimeout(() => stop('timeout'), timeout)
    child.on('error', () => reject(new RunFailure('spawn')))
    createInterface({ input: child.stdout }).on('line', line => {
      try {
        const { type, part, error } = JSON.parse(line)
        if (type === 'error' || type === 'retry') {
          if (error?.type === 'provider.timeout') return stop('provider_timeout')
          if (typeof error?.type === 'string' && error.type.startsWith('provider.')) return stop('provider')
          return stop(type === 'retry' ? 'retry' : 'session')
        }
        if (type === 'step_start') {
          messageID = part.messageID
          answer = ''
          finished = false
        } else if (type === 'text' || type === 'step_finish') {
          if (!messageID || part.messageID !== messageID || finished) return stop('invalid')
          if (type === 'text') {
            if (typeof part.text !== 'string') return stop('invalid')
            answer += part.text
          } else finished = part.reason === 'stop'
        }
      } catch {
        stop('invalid')
      }
    })
    child.on('close', code => {
      clearTimeout(deadline)
      if (code !== 0) reject(new RunFailure('exit'))
      else if (!finished || !answer.trim()) reject(new RunFailure('invalid'))
      else resolve(answer.trim())
    })
  })
}

async function publish(number, event, body) {
  const { GITHUB_REPOSITORY, GH_TOKEN } = process.env
  const root = event.comment.in_reply_to_id ?? event.comment.id
  const path = event.pull_request
    ? `pulls/${number}/comments/${root}/replies`
    : `issues/${number}/comments`
  const url = `https://api.github.com/repos/${GITHUB_REPOSITORY}/${path}`
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${GH_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ body }),
  })
  if (!response.ok) throw new Error('GitHub refused the comment')
}

async function main(mode, cwd) {
  const env = process.env
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'))
  const owner = env.GITHUB_REPOSITORY_OWNER
  const expectedEvent = event.pull_request ? 'pull_request_review_comment' : 'issue_comment'
  const task = env.GITHUB_EVENT_NAME === expectedEvent &&
    env.GITHUB_TRIGGERING_ACTOR === owner && authorize(event, owner, env.GITHUB_REPOSITORY)

  if (!task && mode === 'authorize') return
  if (!task) throw new Error('Invalid task')
  task.requestedAt = event.comment.created_at
  if (mode === 'authorize') {
    if (task.pr && !await targetFor(task)) return
    appendFileSync(env.GITHUB_OUTPUT, `number=${task.number}\n`)
    return
  }
  const attempt = `${env.GITHUB_RUN_ID}/${env.GITHUB_RUN_ATTEMPT}`
  if (mode === 'admit') {
    if (task.pr) {
      const eventKey = `${expectedEvent}-${event.comment.id}`
      const decision = await budget({ number: task.number, role: 'manual', eventKey }, env)
      if (decision !== 'admitted') throw new RunFailure(decision)
    }
    appendFileSync(env.GITHUB_OUTPUT, `admission=${attempt}\n`)
    return
  }
  if (mode === 'prepare') {
    const target = { branch: env.BRANCH, sha: env.BASE_SHA }
    const { sha, comparison } = await commitChanges(task, target, cwd, mode)
    appendFileSync(env.GITHUB_OUTPUT, 'edits=' + editsDigest() + '\n')
    if (comparison) appendFileSync(env.GITHUB_OUTPUT, 'comparison=true\n')
    appendFileSync(env.GITHUB_OUTPUT, `sha=${sha}\n`)
    return
  }
  if (['push', 'create', 'update'].includes(mode) && env.CHECKED_EDITS !== editsDigest()) {
    throw new Error('Edits changed after check')
  }
  if (mode === 'target' || mode === 'verify' || mode === 'push') {
    const target = await targetFor(task)
    if (!target) throw new Error('Invalid target')
    if (mode === 'target') {
      appendFileSync(env.GITHUB_OUTPUT, `branch=${target.branch}\nsha=${target.sha}\n`)
    } else if (env.BASE_SHA !== target.sha || env.BRANCH !== target.branch) {
      throw new Error('Target changed')
    } else if (mode === 'push') {
      await commitChanges(task, target, cwd, mode)
    }
    return
  }
  if (mode === 'update') return updatePullRequest(task)
  if (mode === 'create') {
    appendFileSync(env.GITHUB_OUTPUT, `url=${await createPullRequest(task, event.comment.id)}\n`)
    return
  }
  const file = join(env.RUNNER_TEMP, 'opencode-answer')
  if (mode === 'run') {
    if (task.pr && env.ADMISSION !== attempt) throw new Error('Missing admission')
    if (!env.OPENCODE_API_KEY?.trim()) throw new Error('Missing model credential')
    const prompt = await promptFor(task, event)
    const { answer: result, attachment } = await runOpenCode(task, prompt, { cwd, timeout: manualCliTimeout })
    let answer = result.replace(/(?:^|\r?\n)OPENCODE_PUBLISH$/, '').trimEnd()
    if (!answer) throw new RunFailure('invalid')
    const patch = answer !== result && cwd ? stagedPatch(cwd, attachment) : null
    const credentials = [env.OPENCODE_API_KEY, env.GH_TOKEN].filter(Boolean)
    if (credentials.some(value => answer.includes(value) || patch?.includes(value))) {
      throw new RunFailure('unsafe')
    }
    const split = answer.lastIndexOf('\n')
    const lastLine = answer.slice(split + 1).trim()
    let publication
    if (lastLine.startsWith('{')) {
      try {
        publication = JSON.parse(lastLine)
      } catch {
        if (answer !== result) throw new RunFailure('invalid')
      }
    }
    if (answer === result && publication &&
        ['message', 'comparison', 'risk', 'recovery', 'review'].every(key => Object.hasOwn(publication, key))) {
      throw new RunFailure('invalid')
    }
    if (answer !== result) {
      if (!patch?.length || !publication) throw new RunFailure('invalid')
      answer = answer.slice(0, split).trimEnd()
      if (split < 1 || !answer) throw new RunFailure('invalid')
      const metadata = JSON.stringify(publication)
      if (credentials.some(value => metadata.includes(value))) {
        throw new RunFailure('unsafe')
      }
      writeFileSync(join(env.RUNNER_TEMP, 'publication.json'), metadata, { flag: 'wx', mode: 0o600 })
      writeFileSync(join(env.RUNNER_TEMP, 'changes.patch'), patch, { flag: 'wx', mode: 0o600 })
      appendFileSync(env.GITHUB_OUTPUT, `changed=true\nanswer=${Buffer.from(answer).toString('base64')}\n`)
    }
    writeFileSync(file, answer, { flag: 'wx', mode: 0o600 })
  } else if (mode === 'reply') {
    const url = `https://github.com/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}/attempts/${env.GITHUB_RUN_ATTEMPT}`
    if (env.ADMISSION_FAILURE === 'duplicate') return
    if (env.ADMISSION_FAILURE === 'limit_exhausted' && task.pr) {
      const pull = await pullRequest(task.number)
      if (!pull) throw new Error('Invalid head')
      const message = `limit_exhausted — ${failures.get('limit_exhausted')} Head SHA: ${pull.head.sha}`
      return publish(task.number, event, `${message} [Запуск Actions](${url})`)
    }
    const code = env.RUN_FAILURE
    const reason = code === 'timeout' || code === 'provider_timeout' ? 'timeout'
      : failures.has(code) && code !== 'spawn' ? 'agent_failed' : 'infra'
    if (code === 'approval' || code === 'approval_after_push') {
      const status = code === 'approval' ? 'Ветка не отправлена.' : 'Ветка уже отправлена. Проверьте её и состояние PR.'
      const action = task.pr
        ? 'Перед повтором вручную сверьте согласование и блок тикетов. Если они изменились, обновите результаты вручную.'
        : 'Подтвердите актуальное согласование новой командой /oc с одной ссылкой на комментарий владельца в исходном обращении или спецификации. Укажите одну спецификацию в формате `implement-spec #N`.'
      return publish(task.number, event, `Не удалось проверить согласование. ${status} ${action} [Запуск Actions](${url})`)
    }
    const failure = env.CHECK_OUTCOME === 'failure'
      ? 'Проверка изменений не прошла. Ветка не отправлена.'
      : `${reason} — ${failureMessage(code, manualCliTimeout) ?? 'OpenCode не смог выполнить запрос.'}`
    const body = env.AGENT_OUTCOME !== 'success'
      ? `${failure} [Запуск Actions](${url})`
      : env.ANSWER
        ? Buffer.from(env.ANSWER, 'base64').toString() + (env.PR_URL ? `\n\n${env.PR_URL}` : '')
        : readFileSync(file, 'utf8')
    await publish(task.number, event, body)
  }
}

if (import.meta.main) {
  try {
    await main(process.argv[2], process.argv[3])
  } catch (error) {
    process.exitCode = 1
    if (error instanceof RunFailure || error instanceof ApprovalError) {
      const afterPush = ['create', 'update'].includes(process.argv[2])
      const code = error instanceof RunFailure ? error.code : afterPush ? 'approval_after_push' : 'approval'
      console.error(error instanceof RunFailure ? error.message : 'Не удалось проверить согласование или блок тикетов.')
      try {
        appendFileSync(process.env.GITHUB_OUTPUT, `failure=${code}\n`)
      } catch {
        console.warn('Не удалось передать причину сбоя в шаг ответа.')
      }
    } else {
      console.error('OpenCode workflow step failed.')
    }
  }
}
