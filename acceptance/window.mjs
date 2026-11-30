import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { startGateway } from './gateway.mjs'

const [install, home, evidence, testModules] = process.argv.slice(2).map(v => resolve(v))
const { _electron } = createRequire(join(testModules, 'package.json'))('playwright-core')
const system = process.env.SystemRoot
const env = { ...process.env, DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1',
  PATH: [system, join(system, 'System32'), join(system,'System32','WindowsPowerShell','v1.0')].join(';') }
for (const k of Object.keys(env)) if (k.toLowerCase() === 'path' && k !== 'PATH') delete env[k]
const gateway = await startGateway([])
const app = await _electron.launch({ executablePath: join(install,'DeepSeek Harness.exe'),
  args: ['--lang=en-US', '--user-data-dir=' + join(home,'electron')], env, timeout: 180000 })
const stages = []
async function clickIfVisible(locator) {
  if (await locator.first().isVisible()) { await locator.first().click(); return true }
  return false
}
/** Poll a predicate so UI transitions do not depend on a fixed sleep. */
async function waitFor(predicate, ms) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (await predicate()) return true
    await delay(200)
  }
  return false
}
async function describeWindows() {
  const report = []
  for (const [index, page] of app.windows().entries()) {
    if (page.isClosed()) continue
    // Public test labels only. Do not print input values or authenticated window URLs.
    const visibility = await page.evaluate(() => document.visibilityState).catch(() => 'unknown')
    const labels = await page.getByRole('button').allTextContents().catch(() => [])
    const text = await page.locator('body').innerText().catch(() => '')
    report.push({ index, url: page.url().split('?')[0], visibility,
      labels: labels.join(' | ').slice(0, 800), text: text.trim().slice(0, 400) })
    await page.screenshot({ path: join(evidence, 'window-' + index + '.png') }).catch(() => {})
  }
  await writeFile(join(evidence, 'window-nodes.json'), JSON.stringify(report, null, 2)).catch(() => {})
  return report
}
try {
  let main
  const until = Date.now() + 180000
  while (!main && Date.now() < until) {
    for (const page of app.windows()) {
      if (page.isClosed()) continue
      if (page.url().includes('welcome.html')) {
        if (await clickIfVisible(page.locator('#api-key'))) stages.push('welcome')
        if (await clickIfVisible(page.locator('#skip-key'))) stages.push('skip')
        continue
      }
      // The renderer is served from the application scheme, so readiness comes from the
      // rendered content of a window that is actually shown.
      if (!await page.locator('body').innerText().then(t => t.trim().length > 15).catch(() => false)) continue
      if (await page.evaluate(() => document.visibilityState).catch(() => 'hidden') !== 'visible') continue
      main = page
      break
    }
    if (!main) await delay(450)
  }
  assert(main, 'Workspace did not render; windows: ' + JSON.stringify(await describeWindows()))
  stages.push('workspace')
  main.setDefaultTimeout(20000)
  for (const label of ['Continue', 'Configure later']) {
    const button = main.getByRole('button', { name: label, exact: true }).first()
    if (await button.isVisible()) await button.click()
  }
  let shown = false
  const reveal = Date.now() + 60000
  while (!shown && Date.now() < reveal) {
    shown = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(w => w.isVisible()))
    if (!shown) await delay(250)
  }
  assert(shown, 'No application window became visible; windows: ' + JSON.stringify(await describeWindows()))
  // The Desktop profile, and with it every installed plugin bundle, belongs to the installation.
  assert(existsSync(join(install, 'Mods')), 'Plugin directory is missing from the installation: ' + join(install, 'Mods'))
  assert(!existsSync(join(home, 'profiles', 'desktop')), 'Desktop profile is still created under DSH_HOME')
  stages.push('mods-profile')
  await main.screenshot({ path: join(evidence,'workspace.png') })
  // The settings surface is a dialog whose navigation exposes a Models section next to
  // General. Detect it by that pair instead of trusting any one entry point.
  const settingsOpen = () => main.evaluate(() => {
    const text = document.body.innerText
    return /(^|\n)General(\n|$)/.test(text) && /(^|\n)Models(\n|$)/.test(text)
  }).catch(() => false)
  async function openSettings() {
    for (const trigger of [
      main.getByRole('button', { name: /^settings$/i }).first(),
      main.locator('button[aria-label*="setting" i], button[title*="setting" i]').first(),
    ]) {
      if (!await trigger.isVisible().catch(() => false)) continue
      await trigger.click().catch(() => {})
      if (await waitFor(settingsOpen, 4000)) return 'button'
    }
    await main.keyboard.press('Control+,').catch(() => {})
    if (await waitFor(settingsOpen, 4000)) return 'shortcut'
    for (const more of await main.getByRole('button', { name: /^more$/i }).all()) {
      if (!await more.isVisible().catch(() => false)) continue
      await more.click().catch(() => {})
      const item = main.getByRole('menuitem', { name: /settings/i }).first()
      if (await waitFor(() => item.isVisible().catch(() => false), 3000)) {
        await item.click().catch(() => {})
        if (await waitFor(settingsOpen, 4000)) return 'menu'
      }
      await main.keyboard.press('Escape').catch(() => {})
    }
    const labels = await main.getByRole('button').allTextContents().catch(() => [])
    throw new Error('Settings did not open; buttons: ' + labels.join(' | '))
  }
  stages.push('settings:' + await openSettings())
  const add = main.getByText('Add model provider', { exact: true }).first()
  if (!await add.isVisible().catch(() => false)) {
    const nav = main.getByRole('button', { name: /^models$/i }).first()
    if (await nav.isVisible().catch(() => false)) await nav.click()
    else await main.getByText('Models', { exact: true }).first().click()
  }
  await add.click()
  if (!(await main.getByLabel('Provider ID', {exact: true}).isVisible())) {
    await main.getByText('Custom model API', { exact: true }).first().click()
  }
  await main.getByLabel('Provider ID', {exact: true}).fill('acceptance-relay')
  await main.getByLabel('Base URL', {exact: true}).fill(gateway.baseURL)
  await main.getByLabel('API protocol', {exact: true}).selectOption({label: 'OpenAI Chat Completions'})
  await main.getByLabel('API key', {exact: true}).last().fill(gateway.key)
  await main.getByText('Fetch available models', { exact: true }).click()
  await main.getByRole('checkbox', {name: gateway.model}).check()
  await main.getByText('Update list', { exact: true }).click()
  assert(gateway.listed)
  await main.getByRole('button', {name: 'Apply', exact: true}).last().click()
  const deadline = Date.now() + 30000
  let encrypted = ''
  while (Date.now() < deadline && !encrypted.startsWith('DSH-DPAPI-1:')) {
    try { encrypted = await readFile(join(home,'.credentials.yaml'),'utf8') } catch (e) { if (e.code !== 'ENOENT') throw e }
    if (!encrypted.startsWith('DSH-DPAPI-1:')) await delay(250)
  }
  assert(encrypted.startsWith('DSH-DPAPI-1:') && !encrypted.includes(gateway.key), 'Missing encrypted UI credential')
  stages.push('custom-provider', 'discovered-model', 'saved-key-encrypted')
  await app.close()
  stages.push('graceful-quit')
  await writeFile(join(evidence,'window.json'), JSON.stringify(stages))
} catch (err) {
  console.error('Window report:', JSON.stringify(await describeWindows()))
  await app.close().catch(()=>{})
  throw err
} finally { await gateway.close() }
