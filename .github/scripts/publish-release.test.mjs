import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const repository = 'octocat/calendar'
const repo = { full_name: repository }
const a = 'a'.repeat(40)
const b = 'b'.repeat(40)
const pull = {
  number: 12, state: 'closed', merged_at: '2026-12-20T12:00:00Z', merge_commit_sha: a,
  user: { login: 'github-actions[bot]', type: 'Bot' },
  head: { repo, ref: 'release-please--branches--master' }, base: { repo, ref: 'master' },
  labels: [{ name: 'autorelease: pending' }],
}

const config = { packages: { '.': { 'release-type': 'simple', 'include-component-in-tag': false } } }
const notes = '## [1.2.3](https://example.org/compare/v1.2.2...v1.2.3) (2026-12-20)\n\n### Features\n\n* Запись'
const changelog = `# Changelog\n\n${notes}\n\n## [1.2.2](https://example.org/old) (2026-12-01)\n\n* Previous`

const ref = 'refs/tags/v1.2.3'
const tag = { ref, object: { type: 'commit', sha: a } }
const release = { tag_name: 'v1.2.3', name: 'v1.2.3', body: notes, draft: false, prerelease: false }
const publishedRelease = { ...release, published_at: '2026-12-20T12:30:00Z' }

function run(t, {
  master = { ref: 'refs/heads/master', object: { type: 'commit', sha: a } },
  sha = a, pulls = [pull], nextPulls, env = {}, manifest = { '.': '1.2.3' },
  history = changelog, settings = config, tags = [], releases = [], nextReleases, fail, failStatus = 503,
  actualTag = tag, annotation, published = publishedRelease, finalLabels,
} = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'publish-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  writeFileSync(join(cwd, 'calls'), '')
  const output = join(cwd, 'output')
  writeFileSync(output, '')
  writeFileSync(join(cwd, 'github.mjs'), `
    import { appendFileSync } from 'node:fs'
    globalThis.fetch = async (url, { method = 'GET', headers, body }) => {
      const base = 'https://api.github.com/repos/octocat/calendar/'
      if (!url.startsWith(base) || headers.Authorization !== 'Bearer test-token') throw Error('Bad request')
      const path = url.slice(base.length)
      appendFileSync('calls', JSON.stringify({ method, path, body: body && JSON.parse(body) }) + '\\n')
      if (path === ${JSON.stringify(fail)}) return new Response('', { status: ${failStatus} })
      if (path === 'git/ref/heads/master') return Response.json(${JSON.stringify(master)})
      if (path === 'git/refs' && method === 'POST') return Response.json(${JSON.stringify(tag)}, { status: 201 })
      if (path === 'git/tags/${b}') return Response.json(${JSON.stringify(annotation)})
      if (path === 'git/ref/tags/v1.2.3') return Response.json(${JSON.stringify(actualTag)})
      if (path === 'releases' && method === 'POST') return Response.json(${JSON.stringify(published)}, { status: 201 })
      if (path === 'issues/12/labels' && method === 'POST') {
        return Response.json([{ name: 'autorelease: pending' }, { name: 'autorelease: tagged' }])
      }
      if (path === 'issues/12/labels/autorelease%3A%20pending' && method === 'DELETE') {
        return Response.json(${JSON.stringify(finalLabels ?? [{ name: 'autorelease: tagged' }])})
      }
      if (path === 'git/matching-refs/tags/v1.2.3') return Response.json(${JSON.stringify(tags)})
      const pages = ${JSON.stringify({
        releases: [releases, nextReleases],
        [`commits/${sha}/pulls`]: [pulls, nextPulls],
      })}
      for (const [route, [first, second]] of Object.entries(pages)) {
        if (path === route + '?per_page=100&page=1') {
          const headers = second ? { link: '<' + url.slice(0, -1) + '2>; rel="next"' } : {}
          return Response.json(first, { headers })
        }
        if (path === route + '?per_page=100&page=2' && second) return Response.json(second)
      }
      const files = ${JSON.stringify({
        'release-please-config.json': JSON.stringify(settings),
        '.release-please-manifest.json': JSON.stringify(manifest),
        'CHANGELOG.md': history,
      })}
      for (const [file, contents] of Object.entries(files)) {
        if (path === 'contents/' + file + '?ref=${a}' && headers.Accept === 'application/vnd.github.raw+json') {
          return new Response(contents)
        }
      }
      throw Error('Unexpected request: ' + path)
    }
  `)
  const script = fileURLToPath(new URL('./publish-release.mjs', import.meta.url))
  const result = spawnSync(process.execPath, ['--import', './github.mjs', script], {
    cwd, encoding: 'utf8', env: {
      GH_TOKEN: 'test-token', GITHUB_REPOSITORY: repository, GITHUB_SHA: sha, GITHUB_OUTPUT: output,
      GITHUB_REF: 'refs/heads/master', GITHUB_EVENT_NAME: 'push', ...env,
    },
  })
  const calls = readFileSync(join(cwd, 'calls'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse)
  return { ...result, output: readFileSync(output, 'utf8'), calls, writes: calls.filter(call => call.method !== 'GET') }
}

test('success on B cannot publish a pending release merged at A', t => {
  const result = run(t, { sha: b })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, new RegExp(b))
  assert.deepEqual(result.writes, [])
  assert.equal(result.output, '')
})

test('PR, manual, branch and tag runs skip publication before contacting GitHub', t => {
  for (const env of [
    { GITHUB_EVENT_NAME: 'pull_request' },
    { GITHUB_EVENT_NAME: 'workflow_dispatch' },
    { GITHUB_REF: 'refs/heads/release-please--branches--master' },
    { GITHUB_REF: 'refs/tags/master' },
  ]) {
    const result = run(t, { env })
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(result.calls, [])
  }
})

test('a shortened SHA cannot authorize publication', t => {
  const result = run(t, { sha: a.slice(0, 7) })
  assert.equal(result.status, 1)
  assert.deepEqual(result.calls, [])
})

test('ordinary merges and withdrawn releases do not create a tag', t => {
  for (const pulls of [[], [{ ...pull, labels: [] }], [{ ...pull, head: { repo, ref: 'feature' }, labels: [] }]]) {
    const result = run(t, { pulls })
    assert.equal(result.status, 0, result.stderr)
    assert.deepEqual(result.writes, [])
  }
})

function blocked(t, options, reason) {
  const result = run(t, options)
  assert.equal(result.status, 1, JSON.stringify(options))
  assert.match(result.stderr, reason)
  assert.deepEqual(result.writes, [])
}

test('pending label cannot authorize a contradictory PR', t => {
  for (const change of [
    { merge_commit_sha: null }, { merge_commit_sha: [a] },
    { merged_at: null }, { merged_at: 0 }, { merged_at: '0' }, { merged_at: '2026-02-29T12:00:00Z' },
    { state: 'open' }, { user: { login: 'octocat', type: 'User' } },
    { head: { repo, ref: 'feature' } }, { head: { ...pull.head, repo: { full_name: 'fork/calendar' } } },
    { base: { repo, ref: 'dev' } }, { labels: null },
  ]) blocked(t, { pulls: [{ ...pull, ...change }] }, /Invalid release PR/)
})

test('a second candidate on a later page blocks publication', t => {
  blocked(t, { nextPulls: [{ ...pull, number: 13 }] }, /Multiple release PRs/)
})

test('release data must describe one stable root package', t => {
  for (const manifest of [{}, { '.': '1.2.3-rc' }, { '.': '1.2.3', second: '2.0.0' }]) {
    blocked(t, { manifest }, /Unsupported release/)
  }
  blocked(t, { settings: { packages: { '.': { 'release-type': 'node' } } } }, /Unsupported release/)
  blocked(t, { settings: { ...config, 'include-v-in-tag': false } }, /Unsupported release/)
  blocked(t, { settings: { ...config, prerelease: true } }, /Unsupported release/)
})

test('missing, empty or repeated changelog sections block tag creation', t => {
  for (const history of ['', notes.split('\n')[0], changelog + '\n' + notes, '## [1.2.3](\n* broken']) {
    blocked(t, { history }, /CHANGELOG/)
  }
})

test('a second heading for the same version makes the changelog ambiguous', t => {
  for (const duplicate of [
    notes.replace('## ', '##  '), notes.replace('## ', '   ##\t'),
    ' ## [1.2.3]', '## 1.2.3', '## v1.2.3',
  ]) {
    blocked(t, { history: changelog + '\n\n' + duplicate }, /CHANGELOG/)
  }
})

test('a single linked version heading accepts Markdown indentation and spacing', t => {
  const history = changelog.replace('## [1.2.3]', '   ##\t [1.2.3]')
  const body = notes.replace('## ', '##\t ')
  const result = run(t, { history, published: { ...publishedRelease, body } })
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.writes[1].body.body, body)
})

test('an indented changelog heading ends the current release notes', t => {
  const history = changelog.replace('## [1.2.2]', '  ##\t[1.2.2]')
  const result = run(t, { history })
  assert.deepEqual(result.writes, [createTag, createRelease, ...labelWrites])
  assert.equal(result.status, 0, result.stderr)
})

test('unknown state or a conflicting tag blocks all writes', t => {
  for (const fail of ['git/matching-refs/tags/v1.2.3', 'releases?per_page=100&page=1']) {
    blocked(t, { fail }, /HTTP 503/)
  }
  blocked(t, { tags: [{ ...tag, object: { type: 'commit', sha: b } }] }, /tag/i)
  blocked(t, { tags: [{}] }, /reference/i)
  blocked(t, { releases: [{}] }, /release/i)
})

test('a draft on a later releases page blocks tag creation', t => {
  blocked(t, { nextReleases: [{ ...release, draft: true }] }, /release/i)
})

const createTag = { method: 'POST', path: 'git/refs', body: { ref, sha: a } }
const createRelease = { method: 'POST', path: 'releases', body: { ...release, target_commitish: a } }
const labelWrites = [
  { method: 'POST', path: 'issues/12/labels', body: { labels: ['autorelease: tagged'] } },
  { method: 'DELETE', path: 'issues/12/labels/autorelease%3A%20pending' },
]

for (const order of [[a, b], [b, a]]) {
  const first = order[0] === a ? 'A' : 'B'
  test(`when master has reached B and ${first} finishes first, only A publishes and requests preparation`, t => {
    const master = { ref: 'refs/heads/master', object: { type: 'commit', sha: b } }
    let pulls = [pull]
    for (const sha of order) {
      const result = run(t, { sha, master, pulls })
      assert.equal(result.status, 0, result.stderr)
      if (sha === b) {
        assert.deepEqual(result.writes, [])
        assert.equal(result.output, '')
      } else {
        assert.deepEqual(result.writes, [createTag, createRelease, ...labelWrites])
        assert.equal(result.output, 'prepare=true\n')
        assert.deepEqual(result.calls.slice(-2), [labelWrites[1], { method: 'GET', path: 'git/ref/heads/master' }])
        pulls = [{ ...pull, labels: [{ name: 'autorelease: tagged' }] }]
      }
    }
  })
}

test('publishes the tag and notes from A without requesting preparation when master is still A', t => {
  const result = run(t)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.output, '')
  assert.match(result.stdout, /v1\.2\.3/)
  assert.deepEqual(result.writes, [createTag, createRelease, ...labelWrites])
  const start = result.calls.findIndex(call => call.path === 'git/refs')
  assert.deepEqual(result.calls.slice(start, start + 3), [
    createTag, { method: 'GET', path: 'git/ref/tags/v1.2.3' }, createRelease,
  ])
})

test('an unconfirmed master head fails after publication without requesting preparation', t => {
  for (const options of [
    { master: { ref: 'refs/heads/master', object: { type: 'commit', sha: 'bad' } } },
    { master: { ref: 'refs/heads/master', object: { type: 'commit', sha: [b] } } },
    { master: tag },
    { fail: 'git/ref/heads/master' },
  ]) {
    const result = run(t, options)
    assert.equal(result.status, 1)
    assert.deepEqual(result.writes, [createTag, createRelease, ...labelWrites])
    assert.equal(result.output, '')
    assert.match(result.stderr, /master/)
    assert.match(result.stdout, /Published v1\.2\.3/)
  }
})

test('a wrong or unreadable new tag cannot trigger release creation', t => {
  for (const options of [
    { actualTag: { ref, object: { type: 'commit', sha: b } } },
    { fail: 'git/ref/tags/v1.2.3' },
  ]) {
    const result = run(t, options)
    assert.equal(result.status, 1)
    assert.deepEqual(result.writes, [createTag])
  }
})

test('a failed or unconfirmed release cannot change labels', t => {
  for (const options of [{ fail: 'releases' }, { published: { ...release, draft: true } }]) {
    const result = run(t, options)
    assert.equal(result.status, 1)
    assert.deepEqual(result.writes, [createTag, createRelease])
  }
})

test('a retry publishes the release without recreating a matching tag', t => {
  const result = run(t, { tags: [tag] })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.writes, [createRelease, ...labelWrites])
})

test('a release already published on a later page only needs the pending label transition', t => {
  const result = run(t, { tags: [tag], nextReleases: [publishedRelease] })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.writes, labelWrites)
})

const tagged = { ...pull, labels: [{ name: 'autorelease: tagged' }] }

test('tagged releases require verification and never authorize a write', t => {
  const pulls = [tagged]
  const master = { ref: 'refs/heads/master', object: { type: 'commit', sha: b } }
  const result = run(t, { pulls, tags: [tag], releases: [publishedRelease], master })
  assert.equal(result.output, '')
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Verified v1\.2\.3/)
  assert.deepEqual(result.writes, [])
  blocked(t, { pulls }, /tag/i)
  blocked(t, { pulls, tags: [tag] }, /release/i)
  blocked(t, { pulls, tags: [tag], releases: [{ ...publishedRelease, name: 'other' }] }, /release/i)
  blocked(t, { pulls: [{ ...pull, labels: [...pull.labels, ...tagged.labels] }] }, /labels/i)
})

test('an annotated tag must resolve to the verified commit', t => {
  const annotated = { ref, object: { type: 'tag', sha: b } }
  const annotation = { sha: b, tag: 'v1.2.3', object: { type: 'commit', sha: a } }
  const options = { tags: [annotated], actualTag: annotated, annotation }
  const result = run(t, options)
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.writes, [createRelease, ...labelWrites])
  blocked(t, { ...options, fail: `git/tags/${b}` }, /HTTP 503/)
  blocked(t, { ...options, annotation: { ...annotation, object: { type: 'commit', sha: b } } }, /tag/i)
  blocked(t, { ...options, annotation: { ...annotation, sha: a } }, /tag/i)
})

test('a conflicting or unpublished release cannot be modified or marked tagged', t => {
  for (const change of [
    { name: 'v1.2.4' }, { tag_name: 'v1.2.4' }, { body: 'other notes' }, { prerelease: true }, { draft: true },
    { published_at: null }, { published_at: '0' },
  ]) {
    blocked(t, { tags: [tag], releases: [{ ...publishedRelease, ...change }] }, /release/i)
  }
  blocked(t, { tags: [tag], releases: [publishedRelease, publishedRelease] }, /release/i)
  blocked(t, { releases: [publishedRelease] }, /release/i)
})

test('a creation conflict stops the attempt, as does a failed lookup on a later page', t => {
  for (const fail of ['git/refs', 'releases']) {
    const result = run(t, { fail, failStatus: 422 })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /HTTP 422/)
    assert.match(result.stdout, new RegExp(a))
    assert.match(result.stdout, /v1\.2\.3/)
    assert.deepEqual(result.writes, fail === 'git/refs' ? [createTag] : [createTag, createRelease])
  }
  blocked(t, { nextReleases: [publishedRelease], fail: 'releases?per_page=100&page=2' }, /HTTP 503/)
})

test('a retry preserves unrelated labels and checks the final release status', t => {
  const unrelated = { name: 'documentation' }
  const pulls = [{ ...pull, labels: [...pull.labels, unrelated] }]
  const options = { pulls, tags: [tag], releases: [publishedRelease] }
  const result = run(t, { ...options, finalLabels: [...tagged.labels, unrelated] })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(result.writes, labelWrites)
  for (const finalLabels of [[unrelated], [...pull.labels, ...tagged.labels, unrelated]]) {
    const unconfirmed = run(t, { ...options, finalLabels })
    assert.equal(unconfirmed.status, 1)
    assert.match(unconfirmed.stderr, /labels/i)
    assert.deepEqual(unconfirmed.writes, labelWrites)
    assert.equal(unconfirmed.output, '')
    assert.doesNotMatch(unconfirmed.stdout, /Published/)
    assert.deepEqual(unconfirmed.calls.at(-1), labelWrites[1])
  }
})

test('ambiguous tag data and a changed tag on retry both block publication', t => {
  const other = { ref, object: { type: 'commit', sha: b } }
  blocked(t, { tags: [tag, other] }, /tag/i)
  blocked(t, { tags: [tag], actualTag: other }, /tag/i)
  blocked(t, { tags: [other], actualTag: other }, /tag/i)
})
