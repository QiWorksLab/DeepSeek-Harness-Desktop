/** Filesystem ownership for the Electron-managed desktop installation. */

import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'

/** Stable desktop installation paths under the shared Harness home. */
export interface DesktopPaths {
  readonly profile: string
  readonly lock: string
}

/**
 * Resolve the directory a packaged installation runs from.
 *
 * Both the Electron main process and the Desktop Host run from the installed
 * executable, so the directory holding `resources/app.asar` is the one the
 * installer created. Unit tests, development builds and npm-installed `dsh`
 * runs have no such sibling and keep the profile under the Harness home.
 * @returns absolute installation root, or undefined outside a packaged install.
 */
function installedRoot(): string | undefined {
  const root = dirname(process.execPath)
  return existsSync(join(root, 'resources', 'app.asar')) ? root : undefined
}

/**
 * Resolve every Electron-owned path without changing the shared data roots.
 *
 * A packaged Windows build keeps the Desktop profile, and with it every
 * installed plugin bundle, in `Mods` at the root of the installation directory
 * so the application folder stays self-contained. Records the user cannot
 * rebuild (Sessions, credentials, attachments) stay under the Harness home.
 * @param dshHome - Harness home shared with npm-installed dsh.
 * @returns immutable desktop path set.
 */
export function resolveDesktopPaths(dshHome: string = resolveDshHome()): DesktopPaths {
  const root = installedRoot()
  const profile = root === undefined ? join(dshHome, 'profiles', 'desktop') : join(root, 'Mods')
  return { profile, lock: join(profile, 'lock') }
}
