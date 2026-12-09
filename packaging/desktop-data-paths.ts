/** Resolve the installer's three durable data roots before Electron initializes userData. */
import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

export interface DesktopDataPaths {
  readonly plugins: string
  readonly workspace: string
  readonly config: string
}

function readPathMap(file: string): Record<string, string> {
  const result: Record<string, string> = {}
  if (!existsSync(file)) return result
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/u)) {
    const match = /^\s*(plugins|workspace|config|custom)\s*=\s*(.*?)\s*$/iu.exec(line)
    if (match) result[match[1]!.toLowerCase()] = match[2]!
  }
  return result
}

/**
 * Apply the immutable path map written by the NSIS installer.
 * Unpackaged development builds keep Electron's normal paths.
 */
export function configureDesktopDataPaths(): DesktopDataPaths | undefined {
  if (!app.isPackaged) return undefined
  const installRoot = dirname(process.execPath)
  const defaults = join(installRoot, 'Data')
  const rootMap = join(installRoot, 'install-paths.ini')
  const dataMap = join(defaults, 'install-paths.ini')
  const stored = readPathMap(existsSync(rootMap) ? rootMap : dataMap)
  const paths = {
    plugins: resolve(installRoot, stored.plugins || join(defaults, 'Plugins')),
    workspace: resolve(installRoot, stored.workspace || join(defaults, 'Workspace')),
    config: resolve(installRoot, stored.config || join(defaults, 'Config')),
  }
  for (const path of Object.values(paths)) mkdirSync(path, { recursive: true })
  mkdirSync(defaults, { recursive: true })
  if (existsSync(rootMap)) {
    const rootMapText = readFileSync(rootMap, 'utf8')
    if (!existsSync(dataMap) || readFileSync(dataMap, 'utf8') !== rootMapText) {
      writeFileSync(dataMap, rootMapText)
    }
  } else if (!existsSync(dataMap)) {
    writeFileSync(dataMap,
      `[paths]\ncustom=0\nplugins=${paths.plugins}\nworkspace=${paths.workspace}\nconfig=${paths.config}\n`)
  }
  process.env.DSH_HOME = paths.config
  process.env.DSH_AGENTS_HOME = join(paths.config, 'Agents')
  process.env.DSH_DESKTOP_PLUGIN_DIR = paths.plugins
  process.env.DSH_DESKTOP_WORKSPACE_DIR = paths.workspace
  app.setPath('userData', paths.config)
  app.setPath('sessionData', join(paths.config, 'SessionData'))
  app.setPath('logs', join(paths.config, 'Logs'))
  return paths
}
