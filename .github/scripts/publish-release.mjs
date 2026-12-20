import { appendFileSync } from 'node:fs'

const { GITHUB_REPOSITORY: repository, GITHUB_SHA: sha, GH_TOKEN } = process.env

async function request(path, { method = 'GET', body, status = 200, accept = 'application/vnd.github+json' } = {}) {
  const response = await fetch(`https://api.github.com/repos/${repository}/${path}`, {
    method, body: JSON.stringify(body),
    headers: { Accept: accept, Authorization: `Bearer ${GH_TOKEN}`, 'Content-Type': 'application/json' },
  })
  if (response.status !== status) throw Error(`${method} ${path}: HTTP ${response.status}`)
  return response
}

async function list(path) {
  const items = []
  for (let page = 1; ; page++) {
    const response = await request(`${path}?per_page=100&page=${page}`)
    const data = await response.json()
    if (!Array.isArray(data)) throw Error(`Invalid list from ${path}`)
    items.push(...data)
    if (!response.headers.get('link')?.includes('rel="next"')) return items
  }
}

function isCandidate(pr) {
  if (!Array.isArray(pr.labels) || pr.labels.some(label => typeof label?.name !== 'string')) {
    throw Error('Invalid release PR labels')
  }
  if (!pr.labels.some(label => label.name === 'autorelease: pending')) return false
  if (!/^[a-f0-9]{40}$/.test(pr.merge_commit_sha)) throw Error('Invalid release PR merge SHA')
  if (pr.merge_commit_sha !== sha) return false
  if (!Number.isSafeInteger(pr.number) || pr.number <= 0 || pr.state !== 'closed' ||
      !Number.isFinite(Date.parse(pr.merged_at)) || pr.user?.login !== 'github-actions[bot]' ||
      pr.user.type !== 'Bot' || pr.base?.ref !== 'master' || pr.base.repo?.full_name !== repository ||
      pr.head?.ref !== 'release-please--branches--master' || pr.head.repo?.full_name !== repository) {
    throw Error('Invalid release PR')
  }
  return true
}

async function file(name) {
  return request(`contents/${name}?ref=${sha}`, { accept: 'application/vnd.github.raw+json' })
}

async function releaseData() {
  const config = await (await file('release-please-config.json')).json()
  const manifest = await (await file('.release-please-manifest.json')).json()
  const version = manifest['.']
  const { packages } = config
  const root = packages['.']
  if (Object.keys(config).some(key => !['$schema', 'bootstrap-sha', 'packages'].includes(key)) ||
      Object.keys(packages).length !== 1 || root?.['release-type'] !== 'simple' ||
      Object.keys(root).length !== 2 || root['include-component-in-tag'] !== false || Object.keys(manifest).length !== 1 ||
      typeof version !== 'string' || !/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(version)) {
    throw Error('Unsupported release configuration or version')
  }
  const tag = `v${version}`
  console.log('Version:', tag)
  const history = await (await file('CHANGELOG.md')).text()
  const sections = history.split(/(?=^##\s)/m).filter(section => section.startsWith(`## [${version}](`))
  if (sections.length !== 1 || !/^## \[[^\]]+\]\(\S+\)[^\n]*\n\s*\S/.test(sections[0])) {
    throw Error(`Expected one nonempty CHANGELOG section for ${tag}`)
  }
  return { tag_name: tag, name: tag, body: sections[0].trim(), draft: false, prerelease: false }
}

async function publish() {
  if (process.env.GITHUB_EVENT_NAME !== 'push' || process.env.GITHUB_REF !== 'refs/heads/master') {
    return 'Skipped: not a master push'
  }
  if (!repository || !GH_TOKEN || !/^[a-f0-9]{40}$/.test(sha)) throw Error('Missing release context')
  const pulls = await list(`commits/${sha}/pulls`)
  const candidates = pulls.filter(isCandidate)
  if (candidates.length > 1) throw Error('Multiple release PRs')
  if (!candidates.length) return 'Skipped: no pending release for this commit'
  const release = await releaseData()
  const ref = `refs/tags/${release.tag_name}`
  const refs = await (await request(`git/matching-refs/tags/${release.tag_name}`)).json()
  if (!Array.isArray(refs) || refs.some(item => !item?.ref?.startsWith(ref))) {
    throw Error('Invalid reference list')
  }
  if (refs.some(item => item.ref === ref)) throw Error(`Existing tag: ${ref}`)

  // Listing with contents: write also finds drafts hidden by the release-by-tag endpoint.
  const releases = await list('releases')
  if (releases.some(item => typeof item?.tag_name !== 'string' || item.tag_name === release.tag_name)) {
    throw Error('Existing release or invalid release list')
  }

  await request('git/refs', { method: 'POST', body: { ref, sha }, status: 201 })
  // GitHub ignores target_commitish for existing tags. Verify the ref before publishing.
  const tag = await (await request(`git/ref/tags/${release.tag_name}`)).json()
  if (tag.ref !== ref || tag.object?.type !== 'commit' || tag.object.sha !== sha) {
    throw Error(`Unexpected tag target: ${ref}`)
  }
  const response = await request('releases', {
    method: 'POST', body: { ...release, target_commitish: sha }, status: 201,
  })
  const published = await response.json()
  if (Object.entries(release).some(([key, value]) => published[key] !== value)) {
    throw Error(`Unexpected release: ${release.tag_name}`)
  }
  const labels = `issues/${candidates[0].number}/labels`
  const added = await request(labels, { method: 'POST', body: { labels: ['autorelease: tagged'] } })
  if (!(await added.json()).some(label => label.name === 'autorelease: tagged')) {
    throw Error('Missing autorelease: tagged')
  }
  await request(`${labels}/${encodeURIComponent('autorelease: pending')}`, { method: 'DELETE' })
  console.log(`Published ${release.tag_name}`)

  const master = await (await request('git/ref/heads/master')).json()
  if (master?.ref !== 'refs/heads/master' || master.object?.type !== 'commit' ||
      typeof master.object.sha !== 'string' || !/^[a-f0-9]{40}$/.test(master.object.sha)) {
    throw Error('Invalid master head')
  }
  if (master.object.sha === sha) return 'No new commits on master'
  appendFileSync(process.env.GITHUB_OUTPUT, 'prepare=true\n')
  return `Prepare next release PR: master is now at ${master.object.sha}`
}

console.log('Checked commit:', sha)
console.log(await publish())
