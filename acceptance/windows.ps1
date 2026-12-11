param([Parameter(Mandatory)][string]$Artifacts, [Parameter(Mandatory)][string]$Evidence,
      [Parameter(Mandatory)][string]$TestModules)
$ErrorActionPreference = 'Stop'
$Artifacts = (Resolve-Path $Artifacts).Path
$Evidence = (New-Item -ItemType Directory -Force $Evidence).FullName
$workspace = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$scratch = Join-Path $env:RUNNER_TEMP ('dsh-qa-' + [guid]::NewGuid().ToString('N'))
$root = Join-Path $scratch 'Application'
$testHome = Join-Path $scratch 'Home'
New-Item -ItemType Directory -Path $scratch,$testHome | Out-Null
$setup = Join-Path $Artifacts 'DSH-Desktop-Setup-x64.exe'
$hash = (Get-FileHash $setup -Algorithm SHA256).Hash.ToLowerInvariant()
if ((Get-Content -Raw (Join-Path $Artifacts 'SHA256SUMS.txt')).Trim() -cne "$hash  DSH-Desktop-Setup-x64.exe") {
    throw 'Downloaded artifact digest mismatch'
}
function Invoke-Installer([string]$File, [string]$Arguments) {
    $process = Start-Process -FilePath $File -ArgumentList $Arguments -PassThru
    if (-not $process.WaitForExit(360000)) { throw "Installer process timed out ($($process.Id))" }
    if ($process.ExitCode -ne 0) { throw "Installer process exited $($process.ExitCode)" }
}
$os = Get-CimInstance Win32_OperatingSystem
$summary = [ordered]@{
    operatingSystem = $os.Caption
    version = $os.Version
    build = $os.BuildNumber
    hostArchitecture = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString()
    installerSha256 = $hash
    signature = (Get-AuthenticodeSignature $setup).Status.ToString()
    install = $false
    shortcuts = $false
    uninstall = $false
    checks = [ordered]@{}
}
function Save-Report { $summary | ConvertTo-Json | Set-Content (Join-Path $Evidence 'windows.json') -Encoding utf8 }
Save-Report
try {
    Invoke-Installer $setup "/S /D=$root"
    $exe = Join-Path $root 'DeepSeek Harness.exe'
    if (!(Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Installed Electron executable missing' }
    if (!(Test-Path -LiteralPath (Join-Path $root 'Data\install-paths.ini') -PathType Leaf)) { throw 'Installer did not persist the Data path map' }
    $defaultMap = Get-Content (Join-Path $root 'Data\install-paths.ini') -Raw
    foreach ($name in @('Plugins','Workspace','Config')) {
        $expectedPath = [IO.Path]::GetFullPath((Join-Path (Join-Path $root 'Data') $name))
        if ($defaultMap -notmatch [regex]::Escape("$($name.ToLowerInvariant())=$expectedPath")) {
            throw "Installer did not configure the default Data directory: $name"
        }
    }
    foreach ($file in @('resources/app.asar','resources/runtime/cli/bin/dsh.cmd',
            'resources/licenses/LICENSE','resources/licenses/THIRD_PARTY_NOTICES.md')) {
        if (!(Test-Path -LiteralPath (Join-Path $root $file) -PathType Leaf)) { throw "Missing $file" }
    }
    $run = Get-Content (Join-Path $root 'resources/runtime/versions.json') -Raw | ConvertFrom-Json
    $pins = Get-Content (Join-Path $workspace 'packaging/runtimes.json') -Raw | ConvertFrom-Json
    if ($run.node -ne $pins.nodeVersion) { throw 'Unexpected embedded Node version' }
    $standalone = Join-Path $root 'resources/runtime/primary-runtime/dependencies'
    $nodeVersion = & (Join-Path $standalone 'node/bin/node.exe') -p 'process.versions.node'
    if ($LASTEXITCODE -or $nodeVersion -cne $pins.nodeVersion) { throw 'Standalone Node runtime mismatch' }
    $pythonVersion = & (Join-Path $standalone 'python/python.exe') --version
    if ($LASTEXITCODE -or $pythonVersion -cne "Python $($pins.pythonVersion)") { throw 'Standalone Python runtime mismatch' }
    $summary.embeddedNode = $run.node
    $summary.standaloneNode = $nodeVersion
    $summary.python = $pythonVersion
    $summary.install = $true
    $shell = New-Object -ComObject WScript.Shell
    foreach ($dir in @([Environment]::GetFolderPath('DesktopDirectory'), [Environment]::GetFolderPath('Programs'))) {
        $found = @(Get-ChildItem -LiteralPath $dir -Filter '*.lnk' -Recurse -ErrorAction Stop | Where-Object {
            $shell.CreateShortcut($_.FullName).TargetPath -eq $exe
        })
        if (!$found.Count) { throw "Missing shortcut to installed executable under $dir" }
    }
    $summary.shortcuts = $true
    Save-Report
    $checks = [ordered]@{
        native = { python (Join-Path $PSScriptRoot 'native.py') $root (Join-Path $Evidence 'native.json') }
        agent = { node (Join-Path $PSScriptRoot 'installed-agent.mjs') $root $workspace $testHome $Evidence }
        window = { node (Join-Path $PSScriptRoot 'window.mjs') $root $testHome $Evidence $TestModules }
    }
    foreach ($name in $checks.Keys) {
        & $checks[$name]
        $summary.checks[$name] = ($LASTEXITCODE -eq 0)
        Save-Report
    }
    $failed = @($checks.Keys | Where-Object { !$summary.checks[$_] })
    if ($failed.Count) { throw "Failed installed-package checks: $($failed -join ', ')" }
} finally {
    if (Test-Path -LiteralPath $root) {
        $uninstall = @(Get-ChildItem -LiteralPath $root -Filter 'Uninstall*.exe' -File)
        if ($uninstall.Count -ne 1) { throw 'Expected exactly one installed uninstaller' }
        # Close only processes launched from this isolated install root before uninstall.
        # This keeps a failed UI smoke test from leaving the executable locked, especially
        # under Windows ARM64 x64 emulation; the uninstaller still performs all cleanup.
        $ownedProcesses = @(Get-CimInstance Win32_Process | Where-Object {
            $_.ExecutablePath -and (
                $_.ExecutablePath.Equals($exe, [StringComparison]::OrdinalIgnoreCase) -or
                $_.ExecutablePath.StartsWith($root.TrimEnd([char]92) + [char]92, [StringComparison]::OrdinalIgnoreCase)
            )
        })
        foreach ($owned in $ownedProcesses) {
            Stop-Process -Id $owned.ProcessId -Force -ErrorAction SilentlyContinue
        }
        $processDeadline = [DateTime]::UtcNow.AddSeconds(15)
        do {
            Start-Sleep -Milliseconds 250
            $remaining = @(Get-CimInstance Win32_Process | Where-Object {
                $_.ExecutablePath -and (
                    $_.ExecutablePath.Equals($exe, [StringComparison]::OrdinalIgnoreCase) -or
                    $_.ExecutablePath.StartsWith($root.TrimEnd([char]92) + [char]92, [StringComparison]::OrdinalIgnoreCase)
                )
            })
        } while ($remaining.Count -gt 0 -and [DateTime]::UtcNow -lt $processDeadline)
        if ($remaining.Count -gt 0) { throw 'Application processes remained alive before uninstall' }
        $processSnapshot = @(Get-CimInstance Win32_Process | Where-Object {
            $_.Name -like 'DeepSeek*' -or ($_.ExecutablePath -and
                $_.ExecutablePath.StartsWith($root.TrimEnd([char]92) + [char]92, [StringComparison]::OrdinalIgnoreCase))
        } | Select-Object ProcessId, Name, ExecutablePath, CommandLine)
        [ordered]@{
            installRoot = $root
            matchedBeforeClose = @($ownedProcesses | Select-Object ProcessId, Name, ExecutablePath)
            remainingUnderInstallRoot = @($remaining | Select-Object ProcessId, Name, ExecutablePath)
            relatedProcesses = $processSnapshot
        } | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $Evidence 'uninstall-processes.json') -Encoding utf8
        # Always exercise the custom-path uninstall contract, even if an earlier UI smoke test failed.
        $customPlugins = Join-Path $testHome 'Plugins'
        $customWorkspace = Join-Path $testHome 'Workspace'
        $customConfig = $testHome
        New-Item -ItemType Directory -Force $customPlugins,$customWorkspace,$customConfig | Out-Null
        $customMap = "[paths]`ncustom=1`nplugins=$customPlugins`nworkspace=$customWorkspace`nconfig=$customConfig`n"
        [IO.File]::WriteAllText((Join-Path $root 'install-paths.ini'), $customMap, [Text.UTF8Encoding]::new($false))
        $cleanupLog = Join-Path $scratch 'uninstall-cleanup.log'
        $nsisLog = Join-Path $scratch 'uninstall-nsis.log'
        $env:DSH_UNINSTALL_DIAGNOSTICS = $cleanupLog
        try {
            Invoke-Installer $uninstall[0].FullName "/S /LOG=$nsisLog _?=$root"
        } finally {
            Remove-Item Env:DSH_UNINSTALL_DIAGNOSTICS -ErrorAction SilentlyContinue
        }
        if (Test-Path -LiteralPath $cleanupLog) {
            Copy-Item -LiteralPath $cleanupLog -Destination (Join-Path $Evidence 'uninstall-cleanup.log')
        }
        if (Test-Path -LiteralPath $nsisLog) {
            Copy-Item -LiteralPath $nsisLog -Destination (Join-Path $Evidence 'uninstall-nsis.log')
        }
        # NSIS can return before the final filesystem cleanup is visible on ARM64
        # emulation. Poll the installed executable rather than treating a short delay
        # as an uninstall failure.
        $exePath = Join-Path $root 'DeepSeek Harness.exe'
        $deadline = [DateTime]::UtcNow.AddSeconds(60)
        while ((Test-Path -LiteralPath $exePath) -and [DateTime]::UtcNow -lt $deadline) {
            Start-Sleep -Milliseconds 250
        }
        if (Test-Path -LiteralPath $exePath) {
            $remainingProcesses = @(Get-CimInstance Win32_Process | Where-Object {
                $_.Name -like 'DeepSeek*' -or ($_.ExecutablePath -and
                    $_.ExecutablePath.StartsWith($root.TrimEnd([char]92) + [char]92, [StringComparison]::OrdinalIgnoreCase))
            } | Select-Object ProcessId, Name, ExecutablePath, CommandLine)
            $remainingFiles = @(Get-ChildItem -LiteralPath $root -Force -Recurse -ErrorAction SilentlyContinue |
                Select-Object FullName, Length, Attributes)
            [ordered]@{
                installRoot = $root
                executable = Get-Item -LiteralPath $exePath | Select-Object FullName, Length, Attributes, LastWriteTime
                relatedProcesses = $remainingProcesses
                remainingFiles = $remainingFiles
            } | ConvertTo-Json -Depth 6 | Set-Content (Join-Path $Evidence 'uninstall-remnants.json') -Encoding utf8
            throw 'Application executable survived uninstall'
        }
        if (Test-Path -LiteralPath (Join-Path $root 'Data')) { throw 'Default Data directory survived uninstall' }
        if (Test-Path -LiteralPath $testHome) {
            $diagnostic = if (Test-Path -LiteralPath $cleanupLog) { Get-Content -Raw $cleanupLog } else { 'No native cleanup diagnostic was written.' }
            throw "Custom data directories survived uninstall. Native cleanup results: $diagnostic"
        }
        $summary.uninstall = $true
    }
    Save-Report
}
