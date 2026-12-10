import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { startGateway } from './gateway.mjs'

const [install, home, evidence, testModules] = process.argv.slice(2).map(v => resolve(v))
const { _electron } = createRequire(join(testModules, 'package.json'))('playwright-core')
const system = process.env.SystemRoot
const env = { ...process.env, DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1',
  PATH: [system, join(system, 'System32'), join(system,'System32','WindowsPowerShell','v1.0')].join(';') }
for (const k of Object.keys(env)) if (k.toLowerCase() === 'path' && k !== 'PATH') delete env[k]
const dataPaths = {
  plugins: join(home, 'Plugins'),
  workspace: join(home, 'Workspace'),
  config: home,
}
await mkdir(home, { recursive: true })
await writeFile(join(install, 'install-paths.ini'),
  `[paths]\ncustom=1\nplugins=${dataPaths.plugins}\nworkspace=${dataPaths.workspace}\nconfig=${dataPaths.config}\n`)
const gateway = await startGateway([])
const app = await _electron.launch({ executablePath: join(install,'DeepSeek Harness.exe'),
  args: ['--lang=en-US', '--user-data-dir=' + join(home,'electron')], env, timeout: 180000 })
const stages = []
async function clickIfVisible(locator) {
  if (await locator.first().isVisible()) { await locator.first().click(); return true }
  return false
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
      } else {
        const rendered = await page.locator('body').innerText().then(t => t.trim().length > 15).catch(() => false)
        if (!rendered) continue
        const visible = await page.evaluate(() => document.visibilityState).catch(() => 'hidden')
        if (visible !== 'visible') continue
        if (page.url().startsWith('dsh-app://') ||
            /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/)/.test(page.url())) {
          main = page
          break
        }
      }
    }
    if (!main) await delay(450)
  }
  assert(main, 'Workspace did not render; window paths: ' + app.windows().map(p => p.url().split('?')[0]).join(', '))
  stages.push('workspace')
  for (const directory of Object.values(dataPaths)) await access(directory)
  const retainedMap = await readFile(join(install, 'Data', 'install-paths.ini'), 'utf8')
  assert(retainedMap.includes(`config=${dataPaths.config}`))
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), home)
  assert.equal(await app.evaluate(() => process.env.DSH_HOME), home)
  assert.equal(await app.evaluate(() => process.env.DSH_DESKTOP_PLUGIN_DIR), dataPaths.plugins)
  assert.equal(await app.evaluate(() => process.env.DSH_DESKTOP_WORKSPACE_DIR), dataPaths.workspace)
  stages.push('custom-data-path-map')
  main.setDefaultTimeout(20000)
  for (const label of ['Continue', 'Configure later']) {
    const button = main.getByRole('button', { name: label, exact: true }).first()
    if (await button.isVisible()) await button.click()
  }
  const visibleDeadline = Date.now() + 10000
  let visibleWindow = false
  while (!visibleWindow && Date.now() < visibleDeadline) {
    visibleWindow = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().some(w => !w.isDestroyed() && w.isVisible()))
    if (!visibleWindow) await delay(200)
  }
  assert(visibleWindow, 'Workspace renderer loaded but no native Electron window became visible: ' +
    JSON.stringify(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map(w => ({
      visible: w.isVisible(), minimized: w.isMinimized(), url: w.webContents.getURL().split('?')[0],
    })))) )
  await main.screenshot({ path: join(evidence,'workspace.png') })
  // Windows application-menu accelerators are not reliably delivered by Playwright
  // to Electron's native menu on hosted runners. Invoke the actual menu item's callback
  // through Electron, then wait for the settings surface to render.
  const settingsVisible = async () =>
    main.getByText('Add model provider', { exact: true }).isVisible().catch(() => false) ||
    main.getByText('General', { exact: true }).isVisible().catch(() => false)
  if (!await settingsVisible()) {
    const opened = await app.evaluate(({ Menu, BrowserWindow }) => {
      const menu = Menu.getApplicationMenu()
      const find = items => {
        for (const item of items || []) {
          if (/^settings(?:…|\.\.\.)?$/i.test(item.label || '') && typeof item.click === 'function') return item
          const nested = find(item.submenu?.items)
          if (nested) return nested
        }
        return null
      }
      const item = find(menu?.items)
      if (!item) return false
      item.click(item, BrowserWindow.getFocusedWindow(), {})
      return true
    })
    if (!opened) {
      const openSettings = main.locator('button[aria-label*="settings" i], button[title*="settings" i]').first()
      if (await openSettings.isVisible()) await openSettings.click()
      else await main.keyboard.press('Control+,')
    }
    const deadline = Date.now() + 15000
    while (!await settingsVisible() && Date.now() < deadline) await delay(200)
  }
  if (!(await main.getByText('Add model provider', { exact: true }).isVisible())) {
    await main.getByText('Models', { exact: true }).first().click()
  }
  await main.getByText('Add model provider', { exact: true }).click()
  if (!(await main.getByLabel('Provider ID', {exact: true}).isVisible())) {
    await main.getByText('Custom model API', { exact: true }).first().click()
  }
  await main.getByLabel('Provider ID', {exact: true}).fill('acceptance-relay')
  await main.getByLabel('Base URL', {exact: true}).fill(gateway.baseURL)
  await main.getByLabel('API protocol', {exact: true}).selectOption({label: 'OpenAI Chat Completions'})
  await main.getByLabel('API key', {exact: true}).last().fill(gateway.key)
  await main.getByText('Fetch available models', {exact: true}).click()
  await main.getByRole('checkbox', {name: gateway.model}).check()
  await main.getByText('Update list', {exact: true}).click()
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
  for (const page of app.windows()) {
    if (page.isClosed()) continue
    // Public test labels only. Do not print input values or authenticated window URLs.
    const labels = await page.getByRole('button').allTextContents().catch(()=>[])
    console.error('Visible button text:', labels.join(' | ').slice(0,1200))
  }
  await app.close().catch(()=>{})
  throw err
} finally { await gateway.close() }
