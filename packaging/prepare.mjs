import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = resolve(process.argv[2] || 'upstream')
const preview = JSON.parse(readFileSync(new URL('./preview.json', import.meta.url), 'utf8'))
assert.match(preview.version, /^\d+\.\d+\.\d+-preview\.\d+$/)
assert.equal(execFileSync('git', ['-C', source, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), preview.upstream)
const repo = 'Agent-QingJiu/DeepSeek-Harness-Desktop'
const policyPath = '/' + repo + '/main/updates/v' + preview.version + '.json'
const policy = JSON.parse(readFileSync(new URL('../updates/v' + preview.version + '.json', import.meta.url)))
assert.equal(policy.code, 0)
assert.deepEqual(policy.data, { biz_code: 0, biz_data: null })

function replaceOnce(path, before, after) {
  const name = join(source, path)
  const original = readFileSync(name, 'utf8').replaceAll('\r\n', '\n')
  assert.equal(original.split(before).length, 2, 'Upstream contract changed in ' + path)
  writeFileSync(name, original.replace(before, () => after))
}

// Keep upstream enforcement, blocking state, transport failure handling and link validation.
// Each downstream release has its own mutable decision in the maintainer's repository.
replaceOnce('apps/desktop/src/mandatory-update-policy.ts',
  "new URL('/api/v0/check_client_update', this.config.origin)",
  "new URL(this.config.origin === 'https://raw.githubusercontent.com' ? '" + policyPath +
    "' : '/api/v0/check_client_update', this.config.origin)")
const appDir = join(source, 'apps', 'desktop')
copyFileSync(new URL('./desktop-data-paths.ts', import.meta.url),
  join(appDir, 'src/desktop-data-paths.ts'))
copyFileSync(new URL('./data-directories.nsh', import.meta.url),
  join(appDir, 'installer/data-directories.nsh'))
replaceOnce('apps/desktop/src/main.ts',
  "import { resolveDesktopPaths } from './paths.ts'",
  "import { resolveDesktopPaths } from './paths.ts'\nimport { configureDesktopDataPaths } from './desktop-data-paths.ts'")
replaceOnce('apps/desktop/src/main.ts',
  "let focusPrimaryWindow = (): void => {}",
  "configureDesktopDataPaths()\n\nlet focusPrimaryWindow = (): void => {}")
replaceOnce('apps/desktop/src/paths.ts',
  "import { join } from 'node:path'",
  "import { join, resolve } from 'node:path'")
replaceOnce('apps/desktop/src/paths.ts',
  "    profile: join(dshHome, 'profiles', 'desktop'),\n    lock: join(dshHome, 'profiles', 'desktop', 'lock'),",
  "    profile: process.env.DSH_DESKTOP_PLUGIN_DIR ? resolve(process.env.DSH_DESKTOP_PLUGIN_DIR) : join(dshHome, 'profiles', 'desktop'),\n    lock: join(process.env.DSH_DESKTOP_PLUGIN_DIR ? resolve(process.env.DSH_DESKTOP_PLUGIN_DIR) : join(dshHome, 'profiles', 'desktop'), 'lock'),")
replaceOnce('apps/desktop/src/host-process.ts',
  "      cwd: this.projectDir,",
  "      cwd: process.env.DSH_DESKTOP_WORKSPACE_DIR ?? this.projectDir,")

replaceOnce('apps/desktop/scripts/installer-directories.nsh',
  '  !insertmacro installApplicationFiles\n',
  '  !insertmacro installApplicationFiles\n' +
    '  IfFileExists "$PLUGINSDIR\\install-paths.ini" 0 +2\n' +
    '    CopyFiles /SILENT "$PLUGINSDIR\\install-paths.ini" "$INSTDIR\\install-paths.ini"\n')
replaceOnce('apps/desktop/scripts/installer-directories.nsh',
  '    StrCpy $dshOldMoved "1"\n  ${Else}',
  '    StrCpy $dshOldMoved "1"\n' +
    '    ${If} ${FileExists} "$dshOldDirectory\\Data\\*.*"\n' +
    '      StrCpy $dshDirectorySource "$dshOldDirectory\\Data"\n' +
    '      StrCpy $dshDirectoryDestination "$dshNewDirectory\\Data"\n' +
    '      !insertmacro dshDirectoryOperation "$dshDirectorySource" "$dshDirectoryDestination" $dshDirectoryError "preserve-data"\n' +
    '      ${If} $dshDirectoryError != 0\n' +
    '        Call dshRollbackDirectories\n' +
    '        !insertmacro dshReportDirectoryFailure\n' +
    '        SetErrors\n' +
    '        Return\n' +
    '      ${EndIf}\n' +
    '    ${EndIf}\n  ${Else}')
// Remove installer-selected external data roots during a full uninstall. The native helper
// rejects unsafe roots, the installation root and reparse-point traversal.
const removeCustomData = [
  '  IfFileExists "$INSTDIR\\install-paths.ini" dshCustomRootMap dshCustomDataMap',
  'dshCustomRootMap:',
  '  ReadINIStr $R2 "$INSTDIR\\install-paths.ini" "paths" "custom"',
  '  Goto dshCustomPathsLoaded',
  'dshCustomDataMap:',
  '  IfFileExists "$INSTDIR\\Data\\install-paths.ini" 0 dshCustomDataDone',
  '  ReadINIStr $R2 "$INSTDIR\\Data\\install-paths.ini" "paths" "custom"',
  'dshCustomPathsLoaded:',
  '  StrCmp $R2 "1" 0 dshCustomDataDone',
  '  ReadEnvStr $R5 DSH_UNINSTALL_DIAGNOSTICS',
  '  StrCmp $R5 "" dshNoMapDiagnostic',
  '  FileOpen $R6 "$R5" a',
  '  FileWrite $R6 "MAP|custom=$R2|install=$INSTDIR$\\r$\\n"',
  '  FileClose $R6',
  'dshNoMapDiagnostic:',
  '  StrCpy $R3 $UnHome',
  '  StrCpy $UnHome ""',
  '  IfFileExists "$INSTDIR\\install-paths.ini" dshReadRootPlugins dshReadDataPlugins',
  'dshReadRootPlugins:',
  '  ReadINIStr $UnTarget "$INSTDIR\\install-paths.ini" "paths" "plugins"',
  '  Goto dshPluginsLoaded',
  'dshReadDataPlugins:',
  '  ReadINIStr $UnTarget "$INSTDIR\\Data\\install-paths.ini" "paths" "plugins"',
  'dshPluginsLoaded:',
  '  ReadEnvStr $R5 DSH_UNINSTALL_DIAGNOSTICS',
  '  StrCmp $R5 "" dshNoPLUGINSDiagnostic',
  '  FileOpen $R6 "$R5" a',
  '  FileWrite $R6 "PLUGINS|$UnTarget$\\r$\\n"',
  '  FileClose $R6',
  'dshNoPLUGINSDiagnostic:',
  '  Call un.RemoveData',
  '  IfFileExists "$INSTDIR\\install-paths.ini" dshReadRootWorkspace dshReadDataWorkspace',
  'dshReadRootWorkspace:',
  '  ReadINIStr $UnTarget "$INSTDIR\\install-paths.ini" "paths" "workspace"',
  '  Goto dshWorkspaceLoaded',
  'dshReadDataWorkspace:',
  '  ReadINIStr $UnTarget "$INSTDIR\\Data\\install-paths.ini" "paths" "workspace"',
  'dshWorkspaceLoaded:',
  '  ReadEnvStr $R5 DSH_UNINSTALL_DIAGNOSTICS',
  '  StrCmp $R5 "" dshNoWORKSPACEDiagnostic',
  '  FileOpen $R6 "$R5" a',
  '  FileWrite $R6 "WORKSPACE|$UnTarget$\\r$\\n"',
  '  FileClose $R6',
  'dshNoWORKSPACEDiagnostic:',
  '  Call un.RemoveData',
  '  IfFileExists "$INSTDIR\\install-paths.ini" dshReadRootConfig dshReadDataConfig',
  'dshReadRootConfig:',
  '  ReadINIStr $UnTarget "$INSTDIR\\install-paths.ini" "paths" "config"',
  '  Goto dshConfigLoaded',
  'dshReadDataConfig:',
  '  ReadINIStr $UnTarget "$INSTDIR\\Data\\install-paths.ini" "paths" "config"',
  'dshConfigLoaded:',
  '  ReadEnvStr $R5 DSH_UNINSTALL_DIAGNOSTICS',
  '  StrCmp $R5 "" dshNoCONFIGDiagnostic',
  '  FileOpen $R6 "$R5" a',
  '  FileWrite $R6 "CONFIG|$UnTarget$\\r$\\n"',
  '  FileClose $R6',
  'dshNoCONFIGDiagnostic:',
  '  Call un.RemoveData',
  '  StrCpy $UnHome $R3',
  'dshCustomDataDone:',
].join('\n')
replaceOnce('apps/desktop/installer/uninstall.nsh',
  '  ReadEnvStr $UnHome DSH_HOME\n',
  '  ReadEnvStr $UnHome DSH_HOME\n' + removeCustomData + '\n')
const nativeRemoveCall = String.raw`  System::Call '$PLUGINSDIR\window-frame.dll::UninstallRemoveData(w "$UnTarget", w "$INSTDIR", w "$UnHome") ?c'` + '\n'
const nativeRemoveCallWithResult = String.raw`  System::Call '$PLUGINSDIR\window-frame.dll::UninstallRemoveData(w "$UnTarget", w "$INSTDIR", w "$UnHome") i.r4 ?c'` + '\n'
replaceOnce('apps/desktop/installer/uninstall.nsh', nativeRemoveCall,
  nativeRemoveCallWithResult +
  '  ReadEnvStr $R5 DSH_UNINSTALL_DIAGNOSTICS\n' +
  '  StrCmp $R5 "" dshNoCleanupDiagnostic\n' +
  '  FileOpen $R6 "$R5" a\n' +
  String.raw`  FileWrite $R6 "$UnTarget|$R4$\r$\n"` + '\n' +
  '  FileClose $R6\n' +
  'dshNoCleanupDiagnostic:\n')
replaceOnce('apps/desktop/scripts/installer-directories.nsh',
  'Function dshRollbackDirectories\n  SetOutPath $PLUGINSDIR\n',
  'Function dshRollbackDirectories\n  SetOutPath $PLUGINSDIR\n' +
    '  ${If} $dshOldMoved == "1"\n' +
    '    ${If} $dshNewMoved == "1"\n' +
    '      StrCpy $dshDirectorySource "$dshFinalDirectory\\Data"\n' +
    '    ${Else}\n' +
    '      StrCpy $dshDirectorySource "$dshNewDirectory\\Data"\n' +
    '    ${EndIf}\n' +
    '    ${If} ${FileExists} "$dshDirectorySource\\*.*"\n' +
    '      StrCpy $dshDirectoryDestination "$dshOldDirectory\\Data"\n' +
    '      !insertmacro dshDirectoryOperation "$dshDirectorySource" "$dshDirectoryDestination" $dshRestoreError "restore-data"\n' +
    '      ${If} $dshRestoreError != 0\n' +
    '        StrCpy $dshRecoveryStopped "1"\n' +
    '        DetailPrint "User data could not be restored: $dshDirectorySource"\n' +
    '        Return\n' +
    '      ${EndIf}\n' +
    '    ${EndIf}\n' +
    '  ${EndIf}\n')
replaceOnce('apps/desktop/scripts/installer.nsh',
  '    !include "${INSTALLER_SOURCE_DIR}\\pages.nsh"\n    !include "${INSTALLER_SOURCE_DIR}\\lifecycle.nsh"',
  '    !include "${INSTALLER_SOURCE_DIR}\\pages.nsh"\n    !include "${INSTALLER_SOURCE_DIR}\\lifecycle.nsh"\n    !include "${INSTALLER_SOURCE_DIR}\\data-directories.nsh"')
replaceOnce('apps/desktop/scripts/installer.nsh',
  '  Page custom InstallerWelcome InstallerWelcomeLeave',
  '  Page custom InstallerWelcome InstallerWelcomeLeave\n  Page custom InstallerDataDirectories InstallerDataDirectoriesLeave')
replaceOnce('apps/desktop/scripts/installer.nsh',
  '  !insertmacro dshFinishDirectories\\n',
  '  !insertmacro dshFinishDirectories\\n' +
    '  IfFileExists "$INSTDIR\\\\install-paths.ini" dshDataMapReady 0\\n' +
    '  CreateDirectory "$INSTDIR\\\\Data"\\n' +
    '  WriteINIStr "$INSTDIR\\\\install-paths.ini" "paths" "custom" "0"\\n' +
    '  WriteINIStr "$INSTDIR\\\\install-paths.ini" "paths" "plugins" "$INSTDIR\\\\Data\\\\Plugins"\\n' +
    '  WriteINIStr "$INSTDIR\\\\install-paths.ini" "paths" "workspace" "$INSTDIR\\\\Data\\\\Workspace"\\n' +
    '  WriteINIStr "$INSTDIR\\\\install-paths.ini" "paths" "config" "$INSTDIR\\\\Data\\\\Config"\\n' +
    '  WriteINIStr "$INSTDIR\\\\Data\\\\install-paths.ini" "paths" "custom" "0"\\n' +
    '  WriteINIStr "$INSTDIR\\\\Data\\\\install-paths.ini" "paths" "plugins" "$INSTDIR\\\\Data\\\\Plugins"\\n' +
    '  WriteINIStr "$INSTDIR\\\\Data\\\\install-paths.ini" "paths" "workspace" "$INSTDIR\\\\Data\\\\Workspace"\\n' +
    '  WriteINIStr "$INSTDIR\\\\Data\\\\install-paths.ini" "paths" "config" "$INSTDIR\\\\Data\\\\Config"\\n' +
    'dshDataMapReady:\\n')

const template = readFileSync(join(appDir, '.env.windows.example'), 'utf8')
const settings = {
  DSH_DESKTOP_APP_ID: 'io.github.agent-qingjiu.dshdesktop.preview',
  DSH_DESKTOP_AUTO_UPDATE_ENV: 'production',
  DSH_DESKTOP_MANDATORY_UPDATE_PROD_ORIGIN: 'https://raw.githubusercontent.com',
  DSH_DESKTOP_MANDATORY_UPDATE_CONFIG: '\'{"allowedPageOrigins":["https://github.com"]}\'',
}
let env = template
for (const [key, value] of Object.entries(settings)) {
  const pattern = new RegExp('^' + key + '=.*$', 'gm')
  assert.equal([...env.matchAll(pattern)].length, 1, 'Missing or duplicate setting ' + key)
  env = env.replace(pattern, key + '=' + value)
}
writeFileSync(join(appDir, '.env.windows'), env)
replaceOnce('apps/desktop/scripts/electron-builder-config.mjs', '    extraResources: [',
  "    extraResources: [\n      { from: fileURLToPath(new URL('../community-notices', import.meta.url)), to: 'licenses' },")
const notices = join(appDir, 'community-notices')
mkdirSync(notices, { recursive: true })
for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'BRAND_GUIDELINES.md']) {
  copyFileSync(join(source, file), join(notices, file))
}

const patch = fileURLToPath(new URL('./credentials.patch', import.meta.url))
execFileSync('git', ['-C', source, 'apply', '--check', patch], { stdio: 'inherit' })
execFileSync('git', ['-C', source, 'apply', patch], { stdio: 'inherit' })
copyFileSync(new URL('./windows-credentials.ts', import.meta.url),
  join(source, 'packages/credentials/credentials-local/src/windows-credentials.ts'))
replaceOnce('packages/util/home-paths/src/index.ts', "export const DSH_HOME_DIR_NAME = '.dsh'",
  "export const DSH_HOME_DIR_NAME = '.dsh-desktop-preview'")
replaceOnce('apps/desktop/scripts/electron-builder-config.mjs', '    nsis: {',
  "    nsis: {\n      shortcutName: 'DSH Desktop Preview',\n      createDesktopShortcut: 'always',\n      createStartMenuShortcut: true,")

// Upstream development types remain locked; the archive below is the Electron actually shipped.
const runtime = JSON.parse(readFileSync(new URL('./runtimes.json', import.meta.url), 'utf8'))
const runtimeSource = 'apps/desktop/scripts/prepare-runtime.ts'
replaceOnce(runtimeSource, "import { createRequire } from 'node:module'",
  "import { createHash } from 'node:crypto'\nimport { readFileSync } from 'node:fs'")
replaceOnce(runtimeSource,
  "  const require = createRequire(import.meta.url)\n  const { version } = require('electron/package.json') as { version: string }",
  "  const version = '" + runtime.electron + "'")
replaceOnce(runtimeSource, '  rmSync(BUILD_PATHS.electron,',
  "  if (platform !== 'win32' || arch !== 'x64') throw new Error('This distribution requires Windows x64')\n" +
  "  if (createHash('sha256').update(readFileSync(archive)).digest('hex') !== '" + runtime.electronWindowsSha256 + "') {\n" +
  "    throw new Error('Electron archive checksum mismatch')\n  }\n  rmSync(BUILD_PATHS.electron,")
replaceOnce('apps/desktop/scripts/electron-builder-config.mjs', '    electronDist: buildPaths.electron,',
  "    electronVersion: '" + runtime.electron + "',\n    electronDist: buildPaths.electron,")
const lockPath = join(source, 'scripts/primary-runtime/lock.json')
const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
assert.deepEqual(Object.keys(lock.targets).sort(), Object.keys(runtime.targets).sort())
for (const name of ['pythonVersion', 'pythonRelease', 'nodeVersion']) lock[name] = runtime[name]
for (const [target, hashes] of Object.entries(runtime.targets)) Object.assign(lock.targets[target], hashes)
writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n')
