import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

export function stagedPatch(cwd, attachment) {
  // A broad git add could capture the temporary --file attachment before cleanup.
  return execFileSync('git', [
    'diff', '--cached', '--no-ext-diff', '--no-textconv', '--', '.',
    ...(attachment ? [`:(exclude,top,literal)${attachment}`] : []),
  ], { cwd, stdio: 'pipe' })
}

async function get(path) {
  const { GITHUB_REPOSITORY, GH_TOKEN } = process.env
  const response = await fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}/${path}`, {
    headers: { Authorization: `Bearer ${GH_TOKEN}` },
  })
  if (!response.ok) throw new Error('Cannot verify branch')
  return response.json()
}

function issueBranch(task) {
  return `opencode/issue-${task.number}-${process.env.GITHUB_RUN_ID}`
}

// Diagnostics can report the last PR head even when the ref no longer exists.
export async function pullRequest(number) {
  const pull = await get(`pulls/${number}`)
  return /^[a-f0-9]{40}$/.test(pull?.head?.sha) ? pull : null
}

export async function targetFor(task) {
  const { GITHUB_REPOSITORY } = process.env
  if (!task.pr) {
    const master = await get('git/ref/heads/master')
    if (master.ref !== 'refs/heads/master' || !/^[a-f0-9]{40}$/.test(master.object.sha)) return null
    return { branch: issueBranch(task), sha: master.object.sha }
  }

  const pull = await pullRequest(task.number)
  const head = pull?.head
  if (pull?.state !== 'open' || head?.repo?.full_name !== GITHUB_REPOSITORY ||
      !head.ref || head.ref === 'master' || (task.reviewBranch && task.reviewBranch !== head.ref)) return null

  // GitHub may retain the head SHA of a deleted branch on the pull request.
  const path = head.ref.split('/').map(encodeURIComponent).join('/')
  const live = await get(`git/ref/heads/${path}`)
  if (live.ref !== `refs/heads/${head.ref}` || live.object.sha !== head.sha) return null
  return { branch: head.ref, sha: head.sha }
}

export function commitChanges(task, target, cwd, date, mode) {
  if (!date) throw new Error('Missing comment date')
  const patch = join(process.env.RUNNER_TEMP, 'edits', 'changes.patch')
  const name = 'opencode-agent'
  const email = 'opencode-agent@users.noreply.github.com'
  const env = {
    ...process.env, GIT_AUTHOR_NAME: name, GIT_COMMITTER_NAME: name,
    GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_EMAIL: email,
    GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date,
  }
  const git = (...args) => execFileSync('git', args, { cwd, env, stdio: 'pipe', encoding: 'utf8' }).trim()
  if (git('rev-parse', 'HEAD') !== target.sha) throw new Error('Unexpected checkout')
  // Only the read-only check runner needs the patched files in its working tree.
  git('apply', mode === 'prepare' ? '--index' : '--cached', patch)
  const number = target.branch.match(/^opencode\/issue-([1-9]\d*)-\d+$/)?.[1] ?? task.number
  git('commit', '-m', `chore: применить изменения по запросу владельца (#${number})`)
  const sha = git('rev-parse', 'HEAD')
  if (mode === 'prepare') return sha
  if (mode !== 'push' || sha !== process.env.CHECKED_SHA) throw new Error('Unchecked commit')
  // Compare-and-swap: refuse even a deletion or a new branch appearing after verification.
  const ref = `refs/heads/${target.branch}`
  const expected = task.pr ? target.sha : ''
  git('push', `--force-with-lease=${ref}:${expected}`, 'origin', `HEAD:${ref}`)
}

export function createPullRequest(task) {
  const { BRANCH, GITHUB_REPOSITORY } = process.env
  if (task.pr || BRANCH !== issueBranch(task)) throw new Error('Unexpected PR source')
  return execFileSync('gh', [
    'pr', 'create', '--repo', GITHUB_REPOSITORY, '--base', 'master', '--head', BRANCH,
    '--title', `Изменения по задаче #${task.number}`, '--body', `По запросу владельца в #${task.number}.`,
  ], { encoding: 'utf8', stdio: 'pipe' }).trim()
}
