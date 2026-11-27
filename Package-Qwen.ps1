# Requires PowerShell 7.4+. Restores the pinned optional offline Qwen bundle.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Destination,
    [ValidateSet('windows-x86_64','linux-x86_64','macos-arm64')]
    [string[]]$Platform = @('windows-x86_64','linux-x86_64','macos-arm64'),
    [switch]$BinariesOnly
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
if ($PSVersionTable.PSVersion -lt [version]'7.4') { throw 'Run with PowerShell 7.4 or later.' }
$release = 'b12815'
$releases = "https://github.com/ggml-org/llama.cpp/releases/download/$release"
$modelRelease = '8d43d974efc48399cb58957ad49c8b26bf5a109c'
$modelName = 'Qwen3.5-4B-Q4_K_M.gguf'
$modelHash = '217002fa8008ef4fc6d548353a3aebef055a96e6ff8e0e2c0953ef8254a89c14'
$modelSize = 3032091584
$archives = @{
    'windows-x86_64' = @{
        Name = "llama-$release-bin-win-cpu-x64.zip"
        Hash = '8167d30d05420295ade9b9db3e73d0325aca75b72ced25c030d5dd3d7b0fde5a'
    }
    'linux-x86_64' = @{
        Name = "llama-$release-bin-ubuntu-x64.tar.gz"
        Hash = '026ecc42e2b8ba93c5d0508a9715f0921aea89a88df6d75eb17831af0ef250e1'
    }
    'macos-arm64' = @{
        Name = "llama-$release-bin-macos-arm64.tar.gz"
        Hash = '423fb47bdb2146469bf1bdaa7d9e8341777f06f57615bd050d280454a86c1bfa'
    }
}

function Get-Artifact([string]$Url, [string]$File, [string]$Hash) {
    $curl = if ($IsWindows) { Join-Path $env:SystemRoot 'System32/curl.exe' } else { 'curl' }
    & $curl --fail --location --silent --show-error --retry 3 --output $File $Url
    if ($LASTEXITCODE -ne 0) { throw "Download failed ($LASTEXITCODE): $Url" }
    if ((Get-FileHash -LiteralPath $File).Hash -ne $Hash) { throw "SHA256 mismatch: $Url" }
}

function Expand-UnixRuntime([string]$Archive, [string]$Output) {
    # FAT32 cannot store symlinks. Materialize library aliases as regular files.
    $file = [IO.File]::OpenRead($Archive)
    $gzip = [IO.Compression.GZipStream]::new($file, [IO.Compression.CompressionMode]::Decompress)
    $tar = [System.Formats.Tar.TarReader]::new($gzip)
    $aliases = [Collections.Generic.List[object]]::new()
    try {
        while ($null -ne ($entry = $tar.GetNextEntry())) {
            $name = [IO.Path]::GetFileName($entry.Name)
            if ($name -notmatch '^(llama-server|lib[\w.-]+\.(so(?:\.\d+)*|dylib))$') { continue }
            if ($entry.EntryType -in 'SymbolicLink','HardLink') {
                $aliases.Add(@($name, [IO.Path]::GetFileName($entry.LinkName)))
                continue
            }
            if ($null -eq $entry.DataStream) { continue }
            $copy = [IO.File]::Create((Join-Path $Output $name))
            try { $entry.DataStream.CopyTo($copy) } finally { $copy.Dispose() }
        }
    } finally {
        $tar.Dispose()
    }
    while ($aliases.Count -gt 0) {
        $start = $aliases.Count
        for ($i = $aliases.Count - 1; $i -ge 0; $i--) {
            $name, $targetName = $aliases[$i]
            if ($targetName -notmatch '^lib[\w.-]+\.(so(?:\.\d+)*|dylib)$') {
                throw 'Unexpected runtime library alias.'
            }
            $target = Join-Path $Output $targetName
            if (-not (Test-Path -LiteralPath $target -PathType Leaf)) { continue }
            Copy-Item -LiteralPath $target -Destination (Join-Path $Output $name) -Force
            $aliases.RemoveAt($i)
        }
        if ($aliases.Count -eq $start) { throw 'The runtime archive contains unresolved library aliases.' }
    }
}

$bundle = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Destination)
$runtime = Join-Path $bundle 'runtime'
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$stage = Join-Path $tempRoot ('usbagent-qwen-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage | Out-Null
try {
    foreach ($target in $Platform) {
        $archive = $archives[$target]
        $download = Join-Path $stage $archive.Name
        Write-Output "Verifying llama.cpp $release ($target)"
        Get-Artifact "$releases/$($archive.Name)" $download $archive.Hash
        $output = Join-Path $stage "$target-out"
        New-Item -ItemType Directory -Path $output | Out-Null
        if ($target -eq 'windows-x86_64') {
            $expanded = Join-Path $stage "$target-zip"
            Expand-Archive -LiteralPath $download -DestinationPath $expanded
            $server = Get-ChildItem -LiteralPath $expanded -Recurse -File -Filter 'llama-server.exe' | Select-Object -First 1
            if (-not $server) { throw 'llama-server.exe is missing from the archive.' }
            Get-ChildItem -LiteralPath $server.DirectoryName -File |
                Where-Object { $_.Name -eq $server.Name -or $_.Extension -eq '.dll' } |
                ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $output }
        } else {
            Expand-UnixRuntime $download $output
            if (-not (Test-Path -LiteralPath (Join-Path $output 'llama-server'))) {
                throw 'llama-server is missing from the archive.'
            }
        }
        $targetRuntime = Join-Path $runtime "$target/llama"
        New-Item -ItemType Directory -Path $targetRuntime -Force | Out-Null
        Get-ChildItem -LiteralPath $output -File | ForEach-Object {
            Copy-Item -LiteralPath $_.FullName -Destination $targetRuntime -Force
        }
    }
    Invoke-WebRequest -Uri "https://raw.githubusercontent.com/ggml-org/llama.cpp/$release/LICENSE" -OutFile (Join-Path $runtime 'LICENSE-llama.cpp.txt')
    if (-not $BinariesOnly) {
        $modelDir = Join-Path $runtime 'models'
        New-Item -ItemType Directory -Path $modelDir -Force | Out-Null
        $finalModel = Join-Path $modelDir $modelName
        if (-not ((Test-Path -LiteralPath $finalModel -PathType Leaf) -and
                 (Get-Item -LiteralPath $finalModel).Length -eq $modelSize -and
                 (Get-FileHash -LiteralPath $finalModel).Hash -eq $modelHash)) {
            Write-Output "Verifying $modelName"
            $model = Join-Path $stage $modelName
            Get-Artifact "https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF/resolve/$modelRelease/$modelName" $model $modelHash
            if ((Get-Item -LiteralPath $model).Length -ne $modelSize) { throw 'Unexpected GGUF size.' }
            $transfer = Join-Path $modelDir ("$modelName." + [guid]::NewGuid().ToString('N') + '.partial')
            try {
                Copy-Item -LiteralPath $model -Destination $transfer
                if ((Get-FileHash -LiteralPath $transfer).Hash -ne $modelHash) { throw 'USB copy did not match the GGUF checksum.' }
                [IO.File]::Move($transfer, $finalModel, $true)
            } finally {
                if (Test-Path -LiteralPath $transfer) { Remove-Item -LiteralPath $transfer -Force }
            }
        }
        Invoke-WebRequest -Uri 'https://huggingface.co/Qwen/Qwen3.5-4B/raw/main/LICENSE' -OutFile (Join-Path $modelDir 'LICENSE-Qwen.txt')
    }
    Write-Output "Qwen bundle ready: $bundle"
} finally {
    $resolved = Resolve-Path -LiteralPath $stage -ErrorAction SilentlyContinue
    if ($resolved -and $resolved.Path -eq $stage -and
        (Split-Path -Parent $resolved.Path).TrimEnd([char]92, [char]47) -eq $tempRoot.TrimEnd([char]92, [char]47) -and
        (Split-Path -Leaf $resolved.Path) -like 'usbagent-qwen-*') {
        Remove-Item -LiteralPath $resolved.Path -Recurse -Force
    }
}
