param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('Start', 'Stop')]
    [string]$Action,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$launcherLock = New-Object System.Threading.Mutex($false, 'Local\LiveLocationLauncher')
$lockTaken = $false

try {
    try {
        $lockTaken = $launcherLock.WaitOne(15000)
    } catch [System.Threading.AbandonedMutexException] {
        $lockTaken = $true
    }
    if (-not $lockTaken) { throw 'Another launcher is busy. Try again shortly.' }

    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $rootBytes = [System.Text.Encoding]::UTF8.GetBytes($PSScriptRoot.ToUpperInvariant())
        $workspaceKey = [BitConverter]::ToString($sha.ComputeHash($rootBytes)).Replace('-', '')
    } finally {
        $sha.Dispose()
    }
    $stateDirectory = Join-Path ([System.IO.Path]::GetTempPath()) "LiveLocation-$workspaceKey"
    $stateFile = Join-Path $stateDirectory 'server.json'
    $running = $null
    if (Test-Path -LiteralPath $stateFile) {
        $saved = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
        $candidate = Get-Process -Id $saved.processId -ErrorAction SilentlyContinue
        if ($candidate -and $candidate.ProcessName -eq 'node' -and
            $candidate.StartTime.ToUniversalTime().Ticks.ToString() -eq $saved.startedAt) {
            $running = $candidate
        }
    }

    if ($Action -eq 'Stop') {
        if ($running) {
            Stop-Process -InputObject $running
            if (-not $running.WaitForExit(5000)) { throw 'The server is still shutting down.' }
            Write-Host 'Live Location stopped.'
        } else {
            Write-Host 'Live Location is already stopped.'
        }
        if (Test-Path -LiteralPath $stateFile) { Remove-Item -LiteralPath $stateFile }
        return
    }

    if ($running) {
        $url = $saved.url
        Write-Host "Live Location is already running at $url"
    } else {
        $node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $node) { throw 'Install Node.js 20 or newer, then run Start.bat again.' }
        $port = 3000
        if ($env:PORT -and (-not [int]::TryParse($env:PORT, [ref]$port) -or $port -lt 1 -or $port -gt 65535)) {
            throw 'PORT must be a number between 1 and 65535.'
        }

        $env:PORT = $port.ToString()
        $env:HOST = '127.0.0.1'
        $url = "http://127.0.0.1:$port/"
        [System.IO.Directory]::CreateDirectory($stateDirectory) | Out-Null
        $stdout = Join-Path $stateDirectory 'stdout.log'
        $stderr = Join-Path $stateDirectory 'stderr.log'
        $server = Start-Process -FilePath $node.Source -ArgumentList 'server.js' -WorkingDirectory $PSScriptRoot `
            -RedirectStandardOutput $stdout -RedirectStandardError $stderr -WindowStyle Hidden -PassThru

        try {
            $deadline = [DateTime]::UtcNow.AddSeconds(8)
            while (-not $server.HasExited -and [DateTime]::UtcNow -lt $deadline) {
                if ((Get-Content -LiteralPath $stdout -Raw) -like '*Live Location is running at*') { break }
                Start-Sleep -Milliseconds 100
            }
            if ($server.HasExited -or (Get-Content -LiteralPath $stdout -Raw) -notlike '*Live Location is running at*') {
                $reason = Get-Content -LiteralPath $stderr -Raw
                if ($reason -like '*EADDRINUSE*') { throw "Port $port is already in use. Set PORT to a free port and try again." }
                throw "Live Location could not start. Check $stderr for details."
            }
            @{
                processId = $server.Id
                startedAt = $server.StartTime.ToUniversalTime().Ticks.ToString()
                url = $url
            } | ConvertTo-Json | Set-Content -LiteralPath $stateFile
        } catch {
            if (-not $server.HasExited) { Stop-Process -InputObject $server }
            throw
        }
        Write-Host "Live Location started at $url"
    }

    if (-not $NoBrowser) { Start-Process $url }
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
} finally {
    if ($lockTaken) { $launcherLock.ReleaseMutex() }
    $launcherLock.Dispose()
}
