#!/bin/sh
# Safe, zero-key Codex CLI rate limits + account identity query via official app-server JSON-RPC.
# Optional $1: CODEX_HOME for multi-account profiles.
NOT_INSTALLED=127
NO_READING=1
DEADLINE_S=15
EXIT_GRACE_ROUNDS=8
SNAPSHOT_DAYS=14
NEWEST_LOGS=25

expand_home() {
  case $1 in
    \~) printf '%s' "$HOME" ;;
    \~/*) printf '%s/%s' "$HOME" "${1#\~/}" ;;
    *) printf '%s' "$1" ;;
  esac
}

if [ -n "${1:-}" ]; then
  case $1 in -*) exit "$NO_READING" ;; esac
  cfg=$(expand_home "$1")
  while [ "${cfg%/}" != "$cfg" ]; do cfg=${cfg%/}; done
  CODEX_HOME=$cfg
  export CODEX_HOME
fi

find_codex() {
  for p in "${ALLOWANCE_CODEX_BIN:-}" "$HOME/.local/bin/codex" "/opt/homebrew/bin/codex" "/usr/local/bin/codex" "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex"; do
    [ -n "$p" ] && [ -x "$p" ] && { printf '%s' "$p"; return 0; }
  done
  command -v codex 2>/dev/null
}

CODEX=$(find_codex) || exit "$NOT_INSTALLED"

answered_both() {
  grep -q '"id":2' "$1" 2>/dev/null && grep -q '"id":3' "$1" 2>/dev/null
}

send_rpc() {
  printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"clientInfo":{"name":"herdr-allowance-bar","version":"1.0"}}}'
  printf '%s\n' '{"jsonrpc":"2.0","method":"initialized"}'
  printf '%s\n' '{"jsonrpc":"2.0","id":2,"method":"account/rateLimits/read","params":{}}'
  printf '%s\n' '{"jsonrpc":"2.0","id":3,"method":"account/read","params":{}}'
  while [ "$(date +%s)" -lt "$end" ] && [ -f "$out" ] && ! answered_both "$out"; do
    sleep 0.2
  done
}

{
  dir=$(mktemp -d "${TMPDIR:-/tmp}/allowance-codex.XXXXXX") || exit "$NO_READING"
  out="$dir/out"
  : >"$out"
  end=$(($(date +%s) + DEADLINE_S))

  send_rpc 2>/dev/null | "$CODEX" app-server >"$out" 2>/dev/null &
  pid=$!

  while [ "$(date +%s)" -lt "$end" ]; do
    if answered_both "$out"; then break; fi
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.2
  done

  if grep -q '"id":2' "$out" 2>/dev/null; then
    i=0
    while [ "$i" -lt "$EXIT_GRACE_ROUNDS" ] && kill -0 "$pid" 2>/dev/null; do
      sleep 0.15
      i=$((i + 1))
    done
  fi
  kill "$pid" 2>/dev/null
  wait "$pid" 2>/dev/null

  if grep -q '"id":2' "$out" 2>/dev/null; then
    grep -m1 '"id":2' "$out"
    grep -m1 '"id":3' "$out" 2>/dev/null || true
    rm -rf "$dir"
    exit 0
  fi
  rm -rf "$dir"
}

# Offline fallback: newest logged rate_limits snapshot in CODEX_HOME/sessions
sessions="${CODEX_HOME:-$HOME/.codex}/sessions"
if [ -d "$sessions" ]; then
  snapshot=$(find "$sessions" -name '*.jsonl' -mtime -"$SNAPSHOT_DAYS" -exec ls -t {} + 2>/dev/null | head -"$NEWEST_LOGS" | while IFS= read -r f; do
    line=$(grep -h '"rate_limits":{' "$f" 2>/dev/null | tail -1)
    if [ -n "$line" ]; then
      printf '{"snapshot":%s}\n' "$line"
      break
    fi
  done)
  if [ -n "$snapshot" ]; then
    printf '%s\n' "$snapshot"
    exit 0
  fi
fi

exit "$NO_READING"
