# Development helper (Windows PowerShell). Run from anywhere in the repo.
#
#   .\scripts\dev.ps1             start everything: the container (website + API, auto-reload) and
#                                 the extension dev server (hot reload), with both logs in this
#                                 window. Ctrl+C stops the extension dev server; the container
#                                 keeps running.
#   .\scripts\dev.ps1 logs        just follow the server log
#   .\scripts\dev.ps1 stop        stop the container
#   .\scripts\dev.ps1 regression  run the page capture regression suite (e2e/README.md)
#   .\scripts\dev.ps1 test-imap   run the email-in test against a throwaway IMAP server
#   .\scripts\dev.ps1 <command>   run any command in the container, e.g.
#                                 .\scripts\dev.ps1 npm run typecheck
#                                 .\scripts\dev.ps1 npm run user:password
#
# If Windows refuses to run scripts, allow local ones once with:
#   Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
# Not 'Stop': Windows PowerShell 5.1 would treat docker's progress output on stderr as an error.
$ErrorActionPreference = 'Continue'
Set-Location (Join-Path $PSScriptRoot '..')
$cmdArgs = $args

function Start-Container {
  docker compose up -d
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  # On first start the container installs dependencies before anything can run.
  Write-Host -NoNewline 'Waiting for the container to be ready'
  while ($true) {
    docker compose exec -T app test -x node_modules/.bin/wxt 2>$null
    if ($LASTEXITCODE -eq 0) { break }
    Write-Host -NoNewline '.'
    Start-Sleep -Seconds 2
  }
  Write-Host ''
}

$command = if ($cmdArgs.Count -gt 0) { $cmdArgs[0] } else { '' }

switch ($command) {
  '' {
    Start-Container
    $logs = Start-Process docker -ArgumentList 'compose', 'logs', '-f', '--tail', '10', 'app' -NoNewWindow -PassThru
    try {
      $port = if ($env:DEV_PORT) { $env:DEV_PORT } else { '8787' }
      Write-Host "Website: http://localhost:$port   Extension: load extension\.output\chrome-mv3-dev"
      docker compose exec app npm run ext:dev
    }
    finally {
      # Also runs on Ctrl+C: stop following the log, and make sure the extension dev server
      # inside the container has stopped too.
      if (-not $logs.HasExited) { Stop-Process -Id $logs.Id -ErrorAction SilentlyContinue }
      docker compose exec -T app pkill -f -- 'npm run ext:dev|node_modules/.bin/wxt' 2>$null
      Write-Host ''
      Write-Host 'Extension dev server stopped. The website keeps running (.\scripts\dev.ps1 stop to stop it).'
    }
  }
  'logs' { docker compose logs -f --tail 50 app }
  'stop' { docker compose stop }
  'regression' {
    # The page capture regression suite (e2e/), in its own container with headless Chromium.
    Start-Container
    $extra = @($cmdArgs | Select-Object -Skip 1)
    docker compose --profile test run --rm --build e2e npm run regression -- @extra
  }
  'test-imap' {
    # Email in against a real IMAP server (Dovecot), started for the test and stopped after it.
    Start-Container
    docker compose --profile test up -d imap
    docker compose exec -T -e TEST_IMAP_HOST=imap app sh -c 'cd server && node --import tsx --test test/mailin-imap.test.ts'
    $status = $LASTEXITCODE
    docker compose --profile test rm -sf imap | Out-Null
    exit $status
  }
  default {
    Start-Container
    docker compose exec app @cmdArgs
  }
}
exit $LASTEXITCODE
