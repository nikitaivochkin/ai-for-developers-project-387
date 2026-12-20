import { spawn } from 'node:child_process'
import { appendFileSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promptFor } from './prompt.mjs'
import { commitChanges, createPullRequest, stagedPatch, targetFor } from './branches.mjs'
import { withUsage } from './go-usage.mjs'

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

function launch(task, message, { cwd, env = process.env, timeout = 420_000 }) {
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
    const stop = () => {
      reject(new Error('OpenCode aborted'))
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch (error) {
        if (error.code !== 'ESRCH') throw error
      }
    }
    const deadline = setTimeout(stop, timeout)
    child.on('error', reject)
    createInterface({ input: child.stdout }).on('line', line => {
      try {
        const { type, part } = JSON.parse(line)
        if (type === 'error' || type === 'retry') return stop()
        if (type === 'step_start') {
          messageID = part.messageID
          answer = ''
          finished = false
        } else if (type === 'text' || type === 'step_finish') {
          if (!messageID || part.messageID !== messageID || finished) return stop()
          if (type === 'text') answer += part.text
          else finished = part.reason === 'stop'
        }
      } catch {
        stop()
      }
    })
    child.on('close', code => {
      clearTimeout(deadline)
      if (code !== 0 || !finished || !answer.trim()) reject(new Error('OpenCode failed'))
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
  if (mode === 'authorize') {
    if (task.pr && !await targetFor(task)) return
    appendFileSync(env.GITHUB_OUTPUT, `number=${task.number}\n`)
    return
  }
  if (mode === 'prepare') {
    const target = { branch: env.BRANCH, sha: env.BASE_SHA }
    const sha = commitChanges(task, target, cwd, event.comment.created_at, mode)
    appendFileSync(env.GITHUB_OUTPUT, `sha=${sha}\n`)
    return
  }
  if (mode === 'target' || mode === 'verify' || mode === 'push') {
    const target = await targetFor(task)
    if (!target) throw new Error('Invalid target')
    if (mode === 'target') {
      appendFileSync(env.GITHUB_OUTPUT, `branch=${target.branch}\nsha=${target.sha}\n`)
    } else if (env.BASE_SHA !== target.sha || env.BRANCH !== target.branch) {
      throw new Error('Target changed')
    } else if (mode === 'push') {
      commitChanges(task, target, cwd, event.comment.created_at, mode)
    }
    return
  }
  if (mode === 'create') {
    appendFileSync(env.GITHUB_OUTPUT, `url=${createPullRequest(task)}\n`)
    return
  }
  const file = join(env.RUNNER_TEMP, 'opencode-answer')
  if (mode === 'run') {
    const prompt = await promptFor(task, event)
    const { answer: result, attachment } = await runOpenCode(task, prompt, { cwd })
    const answer = result.replace(/(?:^|\r?\n)OPENCODE_PUBLISH$/, '').trimEnd()
    if (!answer) throw new Error('Missing answer')
    const patch = answer !== result && cwd ? stagedPatch(cwd, attachment) : null
    if ([env.OPENCODE_API_KEY, env.GH_TOKEN].some(value => value && (answer.includes(value) || patch?.includes(value)))) {
      throw new Error('Unsafe answer')
    }
    if (patch?.length) {
      writeFileSync(join(env.RUNNER_TEMP, 'changes.patch'), patch, { flag: 'wx', mode: 0o600 })
      appendFileSync(env.GITHUB_OUTPUT, `changed=true\nanswer=${Buffer.from(answer).toString('base64')}\n`)
    }
    writeFileSync(file, answer, { flag: 'wx', mode: 0o600 })
  } else if (mode === 'reply') {
    const url = `https://github.com/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`
    const failure = env.CHECK_OUTCOME === 'failure'
      ? 'Проверка изменений не прошла. Ветка не отправлена.'
      : 'OpenCode не смог выполнить запрос.'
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
  } catch {
    console.error('OpenCode workflow step failed.')
    process.exitCode = 1
  }
}
