#!/bin/sh
# Reads passive local Antigravity quota cache (never invokes `agy -p` or extracts OAuth tokens).
NOT_INSTALLED=127

find_agy() {
  for p in "${ALLOWANCE_AGY_BIN:-}" "$HOME/.local/bin/agy" "/opt/homebrew/bin/agy" "/usr/local/bin/agy"; do
    [ -n "$p" ] && [ -x "$p" ] && { printf '%s' "$p"; return 0; }
  done
  command -v agy 2>/dev/null
}

find_agy >/dev/null 2>&1 || exit "$NOT_INSTALLED"

cache_root=${XDG_CACHE_HOME:-$HOME/.cache}
c1=${ALLOWANCE_AGY_CACHE:-$cache_root/herdr-allowance-bar/antigravity.json}
c2="$cache_root/herdr-usage-limits/antigravity.json"

chosen=""
for f in "$c1" "$c2"; do
  if [ -f "$f" ]; then
    if [ -z "$chosen" ] || [ "$f" -nt "$chosen" ]; then
      chosen="$f"
    fi
  fi
done

if [ -n "$chosen" ]; then
  tr -d '\n' <"$chosen"
  echo
fi
exit 0
