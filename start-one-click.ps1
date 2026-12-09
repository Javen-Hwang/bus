$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$credentialDirectory = Join-Path $env:LOCALAPPDATA 'KamalanBus'
$credentialFile = Join-Path $credentialDirectory 'credentials.xml'
$pythonExecutable = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
$serviceStarted = $false
try {
    if (-not (Test-Path -LiteralPath $pythonExecutable)) { throw 'Python environment is missing.' }
    if (Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue) {
        throw 'Port 8765 is already in use. Stop the existing Python service before starting this launcher.'
    }
    if (-not (Test-Path -LiteralPath $credentialFile)) {
        $account = Read-Host 'Kamalan account (email or phone)'
        $password = Read-Host 'Kamalan password' -AsSecureString
        if (-not $account.Trim() -or $password.Length -eq 0) { throw 'Account and password are required.' }
        New-Item -ItemType Directory -Path $credentialDirectory -Force | Out-Null
        $credential = [System.Management.Automation.PSCredential]::new($account, $password)
        $credential | Export-Clixml -LiteralPath $credentialFile
    } else {
        $credential = Import-Clixml -LiteralPath $credentialFile
    }
    $env:KAMALAN_ACCOUNT = $credential.UserName
    $env:KAMALAN_PASSWORD = $credential.GetNetworkCredential().Password
    $chromium = Join-Path $env:LOCALAPPDATA 'ms-playwright\chromium-1228\chrome-win64\chrome.exe'
    if (Test-Path -LiteralPath $chromium) { $env:TPASS_CHROMIUM_PATH = $chromium }
    New-Item -ItemType Directory -Path 'private' -Force | Out-Null
    $apiProcess = Start-Process -FilePath $pythonExecutable -ArgumentList '-m','python_api.app' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardOutput 'private/api-stdout.log' -RedirectStandardError 'private/api-stderr.log' -PassThru
    $serviceStarted = $true
    Remove-Item Env:KAMALAN_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:KAMALAN_ACCOUNT -ErrorAction SilentlyContinue
    $ready = $false
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        if ($apiProcess.HasExited) { throw 'Python service exited. See private/api-stderr.log.' }
        try {
            $health = Invoke-RestMethod 'http://127.0.0.1:8765/health' -TimeoutSec 2
            if ($health.status -eq 'ok') { $ready = $true; break }
        } catch { Start-Sleep -Seconds 1 }
    }
    if (-not $ready) { throw 'Python service did not become ready.' }
    $apiHeaders = @{'X-API-Key'=(Get-Content -LiteralPath 'private/api-token.txt' -Raw).Trim()}
    Invoke-RestMethod 'http://127.0.0.1:8765/login/auto' -Method Post -Headers $apiHeaders -TimeoutSec 120 | ConvertTo-Json
    Invoke-RestMethod 'http://127.0.0.1:8765/check' -Method Post -Headers $apiHeaders -ContentType 'application/json' -Body '{"commit":false}' -TimeoutSec 600 | ConvertTo-Json -Depth 8
    Write-Host 'Login and read-only checks passed. Scheduler remains OFF until the previous scheduler is switched over.'
    Write-Host 'Keep this window open. Press Enter to stop the Python service.'
    Read-Host | Out-Null
} catch {
    Write-Host ('Startup failed: ' + $_.Exception.Message) -ForegroundColor Red
    Read-Host 'Press Enter to close' | Out-Null
} finally {
    Remove-Item Env:KAMALAN_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:KAMALAN_ACCOUNT -ErrorAction SilentlyContinue
    if ($serviceStarted -and -not $apiProcess.HasExited) { Stop-Process -Id $apiProcess.Id }
}
