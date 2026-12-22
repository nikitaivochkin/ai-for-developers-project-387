import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import {
  ApprovalError, comparisonResult, description, githubTime, publicationFor, subject, updatedDescription,
  validateApproval, validatePublication,
} from './publication.mjs'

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

async function verifyApproval(task, info) {
  if (!info.specification) return info
  validateApproval(task, info.approval)
  const id = info.approval.split('#issuecomment-')[1]
  const comment = await get('issues/comments/' + id).catch(() => { throw new ApprovalError() })
  if (!Number.isSafeInteger(comment?.id) || String(comment.id) !== id || comment.html_url !== info.approval ||
      comment.user?.type !== 'User' || comment.user.login !== process.env.GITHUB_REPOSITORY_OWNER ||
      typeof comment.body !== 'string' || !comment.body.trim() ||
      !githubTime(comment.updated_at) || comment.updated_at >= task.requestedAt) throw new ApprovalError()
  return { ...info, approvalUpdatedAt: comment.updated_at }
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
  return { branch: head.ref, sha: head.sha, body: pull.body }
}

async function verifyMaster(task) {
  const source = await targetFor(task)
  if (!source || source.sha !== process.env.BASE_SHA) throw new Error('Changed master')
}

export async function commitChanges(task, target, cwd, mode) {
  const date = task.requestedAt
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
  const info = publicationFor()
  if (mode === 'push') comparisonResult(info)
  // Only the read-only check runner needs the patched files in its working tree.
  git('apply', mode === 'prepare' ? '--index' : '--cached', patch)
  validatePublication(task, info, git('diff', '--cached', '--no-renames', '--name-only', '-z').split('\0'))
  if (!date) throw new Error('Missing comment date')
  git('commit', '-m', subject(task, target.branch, info))
  const sha = git('rev-parse', 'HEAD')
  if (mode === 'prepare') return { sha, comparison: info.comparison !== null }
  if (mode !== 'push' || sha !== process.env.CHECKED_SHA) throw new Error('Unchecked commit')
  const verified = await verifyApproval(task, info)
  if (task.pr) updatedDescription(task, verified, target.body)
  else await verifyMaster(task)
  // Compare-and-swap: refuse even a deletion or a new branch appearing after verification.
  const ref = `refs/heads/${target.branch}`
  const expected = task.pr ? target.sha : ''
  git('push', `--force-with-lease=${ref}:${expected}`, 'origin', `HEAD:${ref}`)
}

export async function createPullRequest(task, commentId) {
  const { BRANCH, GITHUB_REPOSITORY } = process.env
  if (task.pr || BRANCH !== issueBranch(task)) throw new Error('Unexpected PR source')
  const live = await get('git/ref/heads/' + BRANCH)
  if (live.ref !== 'refs/heads/' + BRANCH || live.object.sha !== process.env.CHECKED_SHA) {
    throw new Error('Changed PR source')
  }
  const info = await verifyApproval(task, publicationFor())
  await verifyMaster(task)
  return execFileSync('gh', [
    'pr', 'create', '--repo', GITHUB_REPOSITORY, '--base', 'master', '--head', BRANCH,
    '--title', subject(task, BRANCH, info), '--body', description(task, info, commentId),
  ], { encoding: 'utf8', stdio: 'pipe' }).trim()
}

export async function updatePullRequest(task) {
  const { GITHUB_REPOSITORY, GH_TOKEN, CHECKED_SHA, BRANCH } = process.env
  if (!task.pr) throw new Error('Expected PR')
  const target = await targetFor(task)
  if (!target || target.sha !== CHECKED_SHA || target.branch !== BRANCH) throw new Error('Changed PR head')
  const info = await verifyApproval(task, publicationFor())
  const body = updatedDescription(task, info, target.body)
  const latest = await pullRequest(task.number)
  if (latest?.state !== 'open' || latest.head.sha !== CHECKED_SHA || latest.head.ref !== BRANCH ||
      latest.head.repo?.full_name !== GITHUB_REPOSITORY || latest.body !== target.body) throw new Error('Changed PR')
  const response = await fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}/pulls/${task.number}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${GH_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ body }),
  })
  if (!response.ok || (await response.json()).head.sha !== CHECKED_SHA) throw new Error('PR update failed')
}
