#!/usr/bin/env bash
# Development helper (macOS / Linux). Run from anywhere in the repo.
#
#   scripts/dev.sh             start everything: the container (website + API, auto-reload) and the
#                              extension dev server (hot reload), with both logs in this terminal.
#                              Ctrl+C stops the extension dev server; the container keeps running.
#   scripts/dev.sh logs        just follow the server log
#   scripts/dev.sh stop        stop the container
#   scripts/dev.sh regression  run the page capture regression suite (e2e/README.md)
#   scripts/dev.sh test-imap   run the email-in test against a throwaway IMAP server
#   scripts/dev.sh <command>   run any command in the container, e.g.
#                              scripts/dev.sh npm run typecheck
#                              scripts/dev.sh npm run user:password
set -euo pipefail
cd "$(dirname "$0")/.."

# Use a terminal for interactive commands only (scripts and CI have none).
tty_flag=()
[ -t 0 ] && [ -t 1 ] || tty_flag=(-T)

start_container() {
  docker compose up -d
  # On first start the container installs dependencies before anything can run.
  printf 'Waiting for the container to be ready'
  until docker compose exec -T app test -x node_modules/.bin/wxt 2>/dev/null; do
    printf '.'
    sleep 2
  done
  echo
}

# Stops the extension dev server inside the container (docker compose exec doesn't pass on
# Ctrl+C when it has no terminal) and the log follower.
stop_ext_dev() {
  trap - EXIT INT TERM
  [ -n "${logs_pid:-}" ] && kill "$logs_pid" 2>/dev/null
  [ -n "${ext_pid:-}" ] && kill "$ext_pid" 2>/dev/null
  docker compose exec -T app pkill -f -- 'npm run ext:dev|node_modules/.bin/wxt' 2>/dev/null
  echo
  echo 'Extension dev server stopped. The website keeps running (scripts/dev.sh stop to stop it).'
}

case "${1:-}" in
  "")
    start_container
    docker compose logs -f --tail 10 app &
    logs_pid=$!
    trap stop_ext_dev EXIT INT TERM
    echo "Website: http://localhost:${DEV_PORT:-8787}   Extension: load extension/.output/chrome-mv3-dev"
    # In the background, then wait: bash only runs the Ctrl+C trap once the wait is interrupted.
    docker compose exec -T app npm run ext:dev &
    ext_pid=$!
    wait "$ext_pid" || true
    ;;
  logs)
    docker compose logs -f --tail 50 app
    ;;
  stop)
    docker compose stop
    ;;
  regression)
    # The page capture regression suite (e2e/), in its own container with headless Chromium.
    # Extra arguments go to Playwright, e.g. scripts/dev.sh regression --update-snapshots
    start_container
    docker compose --profile test run --rm --build e2e npm run regression -- "${@:2}"
    ;;
  test-imap)
    # Email in against a real IMAP server (Dovecot), started for the test and stopped after it.
    start_container
    docker compose --profile test up -d imap
    status=0
    docker compose exec -T -e TEST_IMAP_HOST=imap app sh -c 'cd server && node --import tsx --test test/mailin-imap.test.ts' || status=$?
    docker compose --profile test rm -sf imap >/dev/null
    exit "$status"
    ;;
  *)
    start_container
    docker compose exec "${tty_flag[@]}" app "$@"
    ;;
esac
