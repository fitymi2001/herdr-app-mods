#!/bin/sh
# Safe, zero-key Claude Code usage query via official CLI control_request protocol.
# Optional $1: CLAUDE_CONFIG_DIR for multi-account profiles.
NOT_INSTALLED=127
NO_REPLY=1
DEADLINE_S=15
REQUEST='{"type":"control_request","request_id":"allowance-bar","request":{"subtype":"get_usage","skip_behaviors":true}}'

expand_home() {
  case $1 in
    \~) printf '%s' "$HOME" ;;
    \~/*) printf '%s/%s' "$HOME" "${1#\~/}" ;;
    *) printf '%s' "$1" ;;
  esac
}

if [ -n "${1:-}" ]; then
  case $1 in -*) exit "$NO_REPLY" ;; esac
  cfg=$(expand_home "$1")
  while [ "${cfg%/}" != "$cfg" ]; do cfg=${cfg%/}; done
  if [ "$cfg" = "$HOME/.claude" ]; then
    unset CLAUDE_CONFIG_DIR
  else
    CLAUDE_CONFIG_DIR=$cfg
    export CLAUDE_CONFIG_DIR
  fi
fi

find_claude() {
  for p in "${ALLOWANCE_CLAUDE_BIN:-}" "$HOME/.local/bin/claude" "/opt/homebrew/bin/claude" "/usr/local/bin/claude"; do
    [ -n "$p" ] && [ -x "$p" ] && { printf '%s' "$p"; return 0; }
  done
  command -v claude 2>/dev/null
}

CLAUDE=$(find_claude) || exit "$NOT_INSTALLED"

dir=$(mktemp -d "${TMPDIR:-/tmp}/allowance-claude.XXXXXX") || exit "$NO_REPLY"
out="$dir/out"
: >"$out"

printf '%s\n' "$REQUEST" >"$dir/in"
"$CLAUDE" -p --safe-mode --no-session-persistence \
  --input-format stream-json --output-format stream-json --verbose \
  <"$dir/in" >"$out" 2>/dev/null &
pid=$!

end=$(($(date +%s) + DEADLINE_S))
while [ "$(date +%s)" -lt "$end" ]; do
  if grep -q '"control_response"' "$out" 2>/dev/null; then break; fi
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.2
done
kill "$pid" 2>/dev/null
wait "$pid" 2>/dev/null

status=$NO_REPLY
if grep -m1 '"control_response"' "$out"; then status=0; fi
rm -rf "$dir"

# Second line: the plan from the CLI's server-refetched profile cache. The subscription_type above
# comes from the login-time credential and stays stale after a plan change (e.g. Pro -> Max).
if [ "$status" -eq 0 ] && command -v jq >/dev/null 2>&1; then
  profile="${CLAUDE_CONFIG_DIR:-$HOME}/.claude.json"
  [ -f "$profile" ] && jq -c '
    select(type == "object" and (.oauthAccount | type) == "object")
    | {profile: {organizationType: .oauthAccount.organizationType}}
  ' "$profile" 2>/dev/null
fi
exit "$status"
