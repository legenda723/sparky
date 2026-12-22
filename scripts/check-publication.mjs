// Read-only check of this repository's push to main and the version served by Pages.
// Usage: node scripts/check-publication.mjs <full commit SHA>
import { execFileSync } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'

const sha = process.argv[2]
const site = new URL('https://legenda723.github.io/sparky/')

function api(path) {
  return JSON.parse(execFileSync('gh', ['api', 'repos/legenda723/sparky/' + path], {
    encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'inherit'],
  }))
}

async function checkRun() {
  const path = 'actions/workflows/deploy.yml/runs?branch=main&event=push&head_sha=' + sha
  const deadline = Date.now() + 10 * 60_000
  let last
  do {
    const run = api(path).workflow_runs.find(r => r.head_sha === sha && r.head_branch === 'main' && r.event === 'push')
    const status = run ? run.html_url + ' ' + run.status : 'Waiting for push workflow ' + sha
    if (last !== status) console.log(status)
    last = status
    if (run?.status === 'completed') {
      const jobs = api('actions/runs/' + run.id + '/jobs').jobs
      for (const job of jobs) console.log(job.name, job.conclusion)
      if (run.conclusion !== 'success' || !['build', 'deploy'].every(name =>
        jobs.some(job => job.name === name && job.conclusion === 'success'))) {
        throw new Error('Unsuccessful or missing jobs, run ' + run.id + ' (' + run.conclusion + ')')
      }
      return
    }
    await sleep(10000)
  } while (Date.now() < deadline)
  throw new Error('Timed out waiting for Actions')
}

async function download(url) {
  url.searchParams.set('check', String(Date.now()))
  const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000) })
  if (!response.ok) throw new Error(url + ' returned HTTP ' + response.status)
  return response.text()
}

async function checkSite() {
  const deadline = Date.now() + 120000
  let problem
  do {
    try {
      const html = await download(new URL(site))
      const entry = html.match(/<script\b[^>]*\bsrc=["'](\/sparky\/assets\/index-[\w-]+\.js)["']/i)?.[1]
      if (!entry) throw new Error('Cannot locate Pages entry script')
      const js = await download(new URL(entry, site))
      // vite.config.ts embeds the Moscow build time and Git short SHA.
      const version = js.match(/\b\d{2}\.\d{2} \d{2}:\d{2} · ([0-9a-f]{7,40})\b/)
      if (version && sha.startsWith(version[1])) {
        console.log(site.href, version[0], entry)
        return
      }
      problem = 'Expected ' + sha + ', found ' + (version?.[0] ?? 'no version')
    } catch (error) {
      problem = error.cause?.message ?? error.message
    }
    console.log('Waiting for Pages:', problem)
    await sleep(10000)
  } while (Date.now() < deadline)
  throw new Error('Pages not confirmed: ' + problem)
}

try {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('Pass the full 40-character commit SHA')
  await checkRun()
  await checkSite()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
