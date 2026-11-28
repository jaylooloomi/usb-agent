# Requires PowerShell 7. Download and hash-check portable runtimes before copying.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Destination,
    [switch]$RuntimeOnly,
    [switch]$SourceOnly
)

$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Run with PowerShell 7 or later.' }
$source = $PSScriptRoot
$destinationPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Destination)
if ($destinationPath -eq $source) { throw 'Use a separate distribution directory.' }
if ($RuntimeOnly -and $SourceOnly) { throw 'Choose only one packaging mode.' }

function Copy-AppSource {
    if (-not (Test-Path -LiteralPath (Join-Path $source 'node_modules/playwright-core/package.json'))) {
        throw 'Run npm ci --omit=dev --ignore-scripts in the source directory before packaging.'
    }
    New-Item -ItemType Directory -Path $destinationPath -Force | Out-Null
    foreach ($name in @('agent.mjs', 'config.json', 'tools.json', 'Start-Windows.cmd', 'Start-Unix.sh', 'Start-macOS.command', 'package.json', 'package-lock.json', 'README.md', 'PLAN.md', 'MODEL-BENCHMARK.md', 'docs', 'src', 'node_modules', 'watch')) {
        $item = Join-Path $source $name
        if (Test-Path -LiteralPath $item) {
            Copy-Item -LiteralPath $item -Destination $destinationPath -Recurse -Force
        }
    }
}

if ($SourceOnly) {
    if (-not (Test-Path -LiteralPath (Join-Path $destinationPath 'runtime/needle3.cact'))) {
        throw 'Prepare the destination runtimes before copying only source files.'
    }
    Copy-AppSource
    Write-Output "Portable app updated: $destinationPath"
    return
}

$tempRoot = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath())
$temp = Join-Path $tempRoot ("usbagent-package-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $temp | Out-Null

$nodeRelease = 'v24.22.3'
$nodeDist = "https://nodejs.org/dist/$nodeRelease"
$cactusDist = 'https://huggingface.co/Cactus-Compute/cactus/resolve/f4ab2741203a282c6e7b89983de2b5e5b2e805a8/releases/4.0.0'
$modelDist = 'https://huggingface.co/Cactus-Compute/needle3/resolve/c95d25b4efa1e9601e785d92438e4ade0dbddbf8'
$targets = @(
    @{ Platform = 'windows-x86_64'; Node = 'win-x64'; Archive = 'zip'; NodeFile = 'node.exe'; Engine = 'cactus.exe';
       NodeHash = 'e612af99f626ab415ea225af6bce5c971feb448cb5cae250bb1c3fa50c5f7d9f';
       EngineHash = '3727bc70f4ad4f5dcf3719b90ec01a3a5cbf7a79da9db8424b8ea64c7c4db1b2' }
    @{ Platform = 'macos-arm64'; Node = 'darwin-arm64'; Archive = 'tar.gz'; NodeFile = 'node'; Engine = 'cactus';
       NodeHash = 'ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd';
       EngineHash = '39bd925a3759ad3dd18056918feffc82be43a92d4eb2ef5f8baf73a707ee3f3b' }
    @{ Platform = 'linux-x86_64'; Node = 'linux-x64'; Archive = 'tar.gz'; NodeFile = 'node'; Engine = 'cactus';
       NodeHash = '061ec3e3062115705b56b51fa9cc330ab50d34b6969387d4e4b1a50c6809acc2';
       EngineHash = '1233a27b65f2557ade0c965f17ba9de70a47e9f10c139539daca78814f946045' }
)

function Get-PinnedFile($Uri, $Output, $Sha256) {
    Invoke-WebRequest -Uri $Uri -OutFile $Output -MaximumRetryCount 2
    if ((Get-FileHash -LiteralPath $Output).Hash -ne $Sha256) {
        throw "SHA-256 mismatch for $Uri"
    }
}

try {
    $runtime = Join-Path $temp runtime
    New-Item -ItemType Directory -Path $runtime | Out-Null
    Get-PinnedFile "$modelDist/needle3.cact" (Join-Path $runtime needle3.cact) 'c9d915eca282ed42d1a09b143b592adb4cc6744ffe2d294adf5cfc5548170c38'
    Invoke-WebRequest -Uri "$modelDist/LICENSE" -OutFile (Join-Path $runtime 'LICENSE-Needle3.txt')
    Invoke-WebRequest -Uri "$cactusDist/LICENSE" -OutFile (Join-Path $runtime 'LICENSE-Cactus.txt')
    foreach ($target in $targets) {
        $targetDir = Join-Path $runtime $target.Platform
        New-Item -ItemType Directory -Path $targetDir | Out-Null
        Get-PinnedFile "$cactusDist/$($target.Platform)/$($target.Engine)" (Join-Path $targetDir $target.Engine) $target.EngineHash
        $nodeDirectory = "node-$nodeRelease-$($target.Node)"
        $archive = Join-Path $temp "$nodeDirectory.$($target.Archive)"
        Get-PinnedFile "$nodeDist/$nodeDirectory.$($target.Archive)" $archive $target.NodeHash
        if ($target.Archive -eq 'zip') {
            Expand-Archive -LiteralPath $archive -DestinationPath $temp
            $nodePath = Join-Path $temp "$nodeDirectory/$($target.NodeFile)"
        } else {
            $tarCommand = if ($IsWindows) { Join-Path $env:SystemRoot 'System32/tar.exe' } else { 'tar' }
            & $tarCommand -xf $archive -C $temp "$nodeDirectory/bin/node" "$nodeDirectory/LICENSE"
            if ($LASTEXITCODE -ne 0) { throw "Unable to extract $archive" }
            $nodePath = Join-Path $temp "$nodeDirectory/bin/node"
        }
        Copy-Item -LiteralPath $nodePath -Destination $targetDir
        Copy-Item -LiteralPath (Join-Path $temp "$nodeDirectory/LICENSE") -Destination (Join-Path $targetDir 'LICENSE-Node.txt')
    }

    New-Item -ItemType Directory -Path $destinationPath -Force | Out-Null
    Copy-Item -LiteralPath $runtime -Destination $destinationPath -Recurse -Force
    if (-not $RuntimeOnly) { Copy-AppSource }
    Write-Output "Portable package ready: $destinationPath"
} finally {
    $resolved = Resolve-Path -LiteralPath $temp -ErrorAction SilentlyContinue
    if ($resolved -and $resolved.Path.TrimEnd([char]92, [char]47) -eq $temp -and
        (Split-Path -Parent $resolved.Path).TrimEnd([char]92, [char]47) -eq $tempRoot.TrimEnd([char]92, [char]47) -and
        (Split-Path -Leaf $resolved.Path) -like 'usbagent-package-*') {
        Remove-Item -LiteralPath $resolved.Path -Recurse -Force
    }
}
