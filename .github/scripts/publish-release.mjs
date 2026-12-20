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

function isFullSha(value) {
  return typeof value === 'string' && /^[a-f0-9]{40}$/.test(value)
}

function isGitHubTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)) return false
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString() === value.replace('Z', '.000Z')
}

function isCandidate(pr) {
  if (!Array.isArray(pr.labels) || pr.labels.some(label => typeof label?.name !== 'string')) {
    throw Error('Invalid release PR labels')
  }
  const labels = pr.labels.filter(label => ['autorelease: pending', 'autorelease: tagged'].includes(label.name))
  if (!labels.length) return false
  if (!isFullSha(pr.merge_commit_sha)) throw Error('Invalid release PR merge SHA')
  if (pr.merge_commit_sha !== sha) return false
  if (labels.length !== 1) throw Error('Conflicting release PR labels')
  if (!Number.isSafeInteger(pr.number) || pr.number <= 0 || pr.state !== 'closed' ||
      !isGitHubTimestamp(pr.merged_at) || pr.user?.login !== 'github-actions[bot]' ||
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
  const sections = history.split(/(?=^ {0,3}##(?:[ \t]|$))/m)
    .filter(section => /^ {0,3}##[ \t]+\[?v?(\d+\.\d+\.\d+)(?=\]|\s|$)/.exec(section)?.[1] === version)
  if (sections.length !== 1 || !/^ {0,3}##[ \t]+\[\d+\.\d+\.\d+\]\(\S+\)[^\n]*\n\s*\S/.test(sections[0])) {
    throw Error(`Expected one nonempty CHANGELOG section for ${tag}`)
  }
  return { tag_name: tag, name: tag, body: sections[0].trim(), draft: false, prerelease: false }
}

async function verifyTag(tagName, existing) {
  // GitHub ignores target_commitish for existing tags. Verify the ref before publishing.
  const tag = await (await request(`git/ref/tags/${tagName}`)).json()
  if (tag.ref !== `refs/tags/${tagName}` || (existing &&
      (existing.object?.type !== tag.object?.type || existing.object?.sha !== tag.object?.sha))) {
    throw Error(`Unexpected tag change: ${tagName}`)
  }
  let target = tag.object
  if (target?.type === 'tag' && isFullSha(target.sha)) {
    const annotation = await (await request(`git/tags/${target.sha}`)).json()
    if (annotation.sha !== target.sha) throw Error(`Unexpected tag object: ${tagName}`)
    target = annotation.object
  }
  if (target?.type !== 'commit' || target.sha !== sha) {
    throw Error(`Unexpected tag target: ${tagName}`)
  }
}

async function publish() {
  if (process.env.GITHUB_EVENT_NAME !== 'push' || process.env.GITHUB_REF !== 'refs/heads/master') {
    return 'Skipped: not a master push'
  }
  if (!repository || !GH_TOKEN || !isFullSha(sha)) throw Error('Missing release context')
  const pulls = await list(`commits/${sha}/pulls`)
  const candidates = pulls.filter(isCandidate)
  if (candidates.length > 1) throw Error('Multiple release PRs')
  if (!candidates.length) return 'Skipped: no release PR for this commit'
  const tagged = candidates[0].labels.some(label => label.name === 'autorelease: tagged')
  const release = await releaseData()
  const ref = `refs/tags/${release.tag_name}`
  const refs = await (await request(`git/matching-refs/tags/${release.tag_name}`)).json()
  if (!Array.isArray(refs) || refs.some(item => !item?.ref?.startsWith(ref))) {
    throw Error('Invalid reference list')
  }
  const tags = refs.filter(item => item.ref === ref)
  if (tags.length > 1) throw Error(`Ambiguous tag: ${ref}`)
  const [existing] = tags

  // Listing with contents: write also finds drafts hidden by the release-by-tag endpoint.
  const releases = await list('releases')
  if (releases.some(item => typeof item?.tag_name !== 'string')) throw Error('Invalid release list')
  const matching = releases.filter(item => item.tag_name === release.tag_name || item.name === release.name)
  if (matching.length > 1 || (matching.length && !existing)) throw Error('Conflicting release or missing tag')

  if (tagged && (!existing || !matching.length)) throw Error('Tagged PR missing tag or release')
  if (!existing) await request('git/refs', { method: 'POST', body: { ref, sha }, status: 201 })
  await verifyTag(release.tag_name, existing)

  let [published] = matching
  if (!published) {
    const response = await request('releases', {
      method: 'POST', body: { ...release, target_commitish: sha }, status: 201,
    })
    published = await response.json()
  }
  if (!isGitHubTimestamp(published?.published_at) ||
      Object.entries(release).some(([key, value]) => published[key] !== value)) {
    throw Error(`Unexpected release: ${release.tag_name}`)
  }
  if (tagged) return `Verified ${release.tag_name}`
  const labels = `issues/${candidates[0].number}/labels`
  const added = await request(labels, { method: 'POST', body: { labels: ['autorelease: tagged'] } })
  if (!(await added.json()).some(label => label.name === 'autorelease: tagged')) {
    throw Error('Missing autorelease: tagged')
  }
  const removed = await request(`${labels}/${encodeURIComponent('autorelease: pending')}`, { method: 'DELETE' })
  const remaining = (await removed.json()).map(label => label.name)
  if (!remaining.includes('autorelease: tagged') || remaining.includes('autorelease: pending')) {
    throw Error('Unconfirmed release PR labels')
  }
  console.log(`Published ${release.tag_name}`)

  const master = await (await request('git/ref/heads/master')).json()
  if (master?.ref !== 'refs/heads/master' || master.object?.type !== 'commit' ||
      !isFullSha(master.object.sha)) {
    throw Error('Invalid master head')
  }
  if (master.object.sha === sha) return 'No new commits on master'
  appendFileSync(process.env.GITHUB_OUTPUT, 'prepare=true\n')
  return `Prepare next release PR: master is now at ${master.object.sha}`
}

console.log('Checked commit:', sha)
console.log(await publish())
