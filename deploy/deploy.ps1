# Build on the development machine and upload static files to finprint-host.
[CmdletBinding()]
param(
    [switch]$Rollback,
    [ValidatePattern('^[a-zA-Z0-9_.-]+$')]
    [string]$SshHost = 'finprint-host',
    [ValidatePattern('^[a-z0-9]+([.-][a-z0-9]+)*\.[a-z]{2,}$')]
    [string]$Domain = 'coolroute.ethanyanxu.com'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$RemoteRoot = 'C:\ProgramData\CoolRoute'
$Tar = Join-Path $env:SystemRoot 'System32\tar.exe'
$Curl = Join-Path $env:SystemRoot 'System32\curl.exe'
$archive = $null

function Get-Sha256([string]$Path) {
    $stream = [IO.File]::OpenRead($Path)
    $hash = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($hash.ComputeHash($stream)).Replace('-', '') }
    finally { $hash.Dispose(); $stream.Dispose() }
}

function Invoke-Checked([string]$File, [string[]]$Arguments) {
    $saved = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { & $File @Arguments | Out-Host; $code = $LASTEXITCODE }
    finally { $ErrorActionPreference = $saved }
    if ($code -ne 0) { throw "$File failed with exit code $code." }
}

function Invoke-Remote([string]$Script) {
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($Script))
    $saved = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        # The host's login profile emits an unrelated execution-policy warning.
        # host.ps1 reports its failures on stdout; ssh failures still set an exit code.
        & ssh.exe -o BatchMode=yes -o ConnectTimeout=15 $SshHost "powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand $encoded" 2>$null | Out-Host
        $code = $LASTEXITCODE
    } finally { $ErrorActionPreference = $saved }
    if ($code -ne 0) { throw "SSH operation failed ($code). Run ssh $SshHost for connection diagnostics." }
}

function Test-Public([string]$Expected) {
    $saved = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $answer = & $Curl --silent --show-error --fail --max-time 20 --ssl-revoke-best-effort "https://$Domain/version.txt"
        $code = $LASTEXITCODE
    } finally { $ErrorActionPreference = $saved }
    if ($code -ne 0 -or "$answer".Trim() -ne $Expected) {
        throw "The host verified HTTPS, but public DNS did not serve $Expected. Check the $Domain CNAME and local DNS cache."
    }
}

try {
    Push-Location $Repo
    if ($Rollback) {
        Invoke-Remote "& '$RemoteRoot\host.ps1' -Rollback -Domain '$Domain'"
        # Verify public DNS against the commit in the host's newly active state.
        $script = "`$s=Get-Content '$RemoteRoot\state.json' -Raw|ConvertFrom-Json; Write-Output `$s.commit"
        $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))
        $saved = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            $version = & ssh.exe -o BatchMode=yes -o ConnectTimeout=15 $SshHost "powershell -NoProfile -NonInteractive -EncodedCommand $encoded" 2>$null
            $code = $LASTEXITCODE
        } finally { $ErrorActionPreference = $saved }
        if ($code -ne 0 -or "$version".Trim() -notmatch '^[0-9a-f]{40}$') { throw 'Cannot verify rolled-back commit.' }
        Test-Public ("$version".Trim())
        Write-Host "Rollback verified: https://$Domain"
        exit 0
    }

    $version = (& git.exe rev-parse HEAD).Trim()
    if ($LASTEXITCODE -ne 0 -or $version -notmatch '^[0-9a-f]{40}$') { throw 'Cannot identify the Git commit.' }
    $changes = & git.exe status --porcelain
    if ($LASTEXITCODE -ne 0 -or $changes) { throw 'Commit or stash changes before deploying a production release.' }
    Write-Host "Building commit $version"
    Invoke-Checked 'npm.cmd' @('run', 'lint')
    $out = [IO.Path]::GetFullPath((Join-Path $Repo 'out'))
    if (-not $out.StartsWith($Repo + '\', [StringComparison]::OrdinalIgnoreCase)) { throw 'Build directory is outside the repository.' }
    if (Test-Path -LiteralPath $out) {
        if ((Get-Item -LiteralPath $out).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Build directory must not be a junction or symlink.' }
        Remove-Item -LiteralPath $out -Recurse -Force
    }
    Invoke-Checked 'npm.cmd' @('run', 'build')
    Invoke-Checked 'npm.cmd' @('run', 'check')
    foreach ($file in 'index.html', '404.html', 'graph.json') {
        if (-not (Test-Path -LiteralPath (Join-Path $out $file) -PathType Leaf)) { throw "Build is missing $file." }
    }
    $afterBuild = & git.exe status --porcelain
    if ($LASTEXITCODE -ne 0 -or $afterBuild -or (& git.exe rev-parse HEAD).Trim() -ne $version) {
        throw 'Repository changed during the build; retry after committing.'
    }
    [IO.File]::WriteAllText((Join-Path $out 'version.txt'), $version, (New-Object Text.UTF8Encoding $false))
    $uploadName = 'release-' + [guid]::NewGuid().ToString('N') + '.tgz'
    $archive = Join-Path $env:TEMP ('coolroute-' + $uploadName)
    Invoke-Checked $Tar @('-czf', $archive, '-C', $out, '.')
    $sha256 = Get-Sha256 $archive

    $prepare = @"
`$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path '$RemoteRoot' | Out-Null
& icacls.exe '$RemoteRoot' /inheritance:r /grant:r '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
if (`$LASTEXITCODE -ne 0) { Write-Host 'FAILED: deployment directory permissions'; exit 1 }
New-Item -ItemType Directory -Force -Path '$RemoteRoot\incoming' | Out-Null
"@
    Invoke-Remote $prepare
    $remoteDir = $RemoteRoot -replace '\\', '/'
    Invoke-Checked 'scp.exe' @('-q', '-o', 'BatchMode=yes', (Join-Path $PSScriptRoot 'host.ps1'), "${SshHost}:$remoteDir/host.ps1")
    Invoke-Checked 'scp.exe' @('-q', '-o', 'BatchMode=yes', $archive, "${SshHost}:$remoteDir/incoming/$uploadName")
    Invoke-Remote "& '$RemoteRoot\host.ps1' -Archive '$RemoteRoot\incoming\$uploadName' -ArchiveSha256 '$sha256' -Version '$version' -Domain '$Domain'"
    Test-Public $version
    Write-Host "Deployment verified through public DNS: https://$Domain ($version)"
} catch {
    Write-Host "Deploy failed: $($_.Exception.Message)"
    exit 1
} finally {
    if ($archive -and (Test-Path -LiteralPath $archive)) { Remove-Item -LiteralPath $archive -Force }
    Pop-Location
}
