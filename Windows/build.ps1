[CmdletBinding()]
param([switch]$SelfTest, [switch]$TextPV)

$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
    foreach ($program in @('cargo','rustc','windres','dlltool','as')) {
        if (-not (Get-Command $program -ErrorAction SilentlyContinue)) {
            throw "Missing $program. Use Rust stable-x86_64-pc-windows-gnu and MinGW-w64 binutils."
        }
    }
    if (-not ((rustc -vV) -match 'host: x86_64-pc-windows-gnu')) {
        throw 'Select the stable-x86_64-pc-windows-gnu toolchain for this directory.'
    }
    if ($TextPV) {
        python TextPV/build.py
        if ($LASTEXITCODE) { throw 'The optional Text PV viewer failed verification.' }
    }
    cargo test --release --locked
    if ($LASTEXITCODE) { throw 'Rust tests failed' }
    cargo build --release --locked
    if ($LASTEXITCODE) { throw 'Build failed' }
    $metadata = cargo metadata --format-version 1 --locked --no-deps | ConvertFrom-Json
    if ($LASTEXITCODE) { throw 'Cannot locate target directory' }
    $src = Join-Path $metadata.target_directory 'release\kotobuki.exe'
    $output = Join-Path $PSScriptRoot 'target\dist'
    New-Item -ItemType Directory -Force -Path $output | Out-Null
    $exe = Join-Path $output 'Kotobuki-Windows-x64.exe'
    Copy-Item -LiteralPath $src -Destination $exe -Force
    if ($SelfTest) {
        $process = Start-Process -FilePath $exe -ArgumentList '--self-test' -PassThru -WindowStyle Hidden
        if (-not $process.WaitForExit(115000)) { throw 'WebView2 integration test timed out' }
        $report = Join-Path $env:TEMP 'Kotobuki-Smoke\results.json'
        if ($process.ExitCode -ne 0) { throw "Playback tests failed, see $report" }
        $summary = Get-Content -LiteralPath $report -Encoding UTF8 -Raw | ConvertFrom-Json
        if (-not $summary.passed) { throw "See $report" }
        if ($TextPV -and $summary.textPV.samples.Count -ne 18) { throw 'Missing Text PV integration checks' }
        Write-Output "$($summary.checks.Count) integration checks passed"
        Copy-Item -LiteralPath $report -Destination (Join-Path $output 'checks.json') -Force
    }
    $assets = @($exe)
    if ($TextPV) {
        $viewer = Join-Path $output 'Kotobuki-TextPV.html'
        $zip = Join-Path $output 'Kotobuki-Windows-x64-with-TextPV.zip'
        $docs = @('..\LICENSE','licenses\NOTICES.txt','TextPV\README.md',
                  '..\MeloX\Resources\PVTool-NOTICE.txt','..\MeloX\Resources\PVTool-LICENSE.txt',
                  '..\MeloX\Resources\PVTool-COMMERCIAL.md')
        Compress-Archive -LiteralPath (@($exe,$viewer) + $docs) -DestinationPath $zip -Force
        $assets += $viewer, $zip
    }
    $sums = foreach ($asset in $assets) {
        $hash = (Get-FileHash -LiteralPath $asset -Algorithm SHA256).Hash.ToLowerInvariant()
        "$hash  $(Split-Path $asset -Leaf)"
    }
    $sums | Set-Content -LiteralPath (Join-Path $output 'SHA256SUMS.txt') -Encoding ascii
    Write-Output $exe
    Write-Output $sums
}
finally {
    Pop-Location
}
