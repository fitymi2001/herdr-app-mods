#!/bin/sh
# Passive, ToS-safe Antigravity statusLine collector (never invokes `agy -p`, never reads OAuth tokens).
#   agy-statusline.sh --install   register this script as agy's statusline hook (run once, in a terminal)
#   agy-statusline.sh             collector: agy pipes its statusline JSON to stdin on every redraw
SAVED=${ALLOWANCE_AGY_CACHE:-${XDG_CACHE_HOME:-$HOME/.cache}/herdr-allowance-bar/antigravity.json}
AGY_SETTINGS=${ALLOWANCE_AGY_SETTINGS:-$HOME/.gemini/antigravity-cli/settings.json}

say() { printf 'allowance-bar: %s\n' "$*" >&2; }

install_hook() {
  command -v jq >/dev/null 2>&1 || { say "jq is required"; return 1; }
  self=$(cd "$(dirname "$0")" && pwd)/$(basename "$0")
  case $self in
    *[!A-Za-z0-9_./-]*) cmd="/bin/sh '$self'" ;;
    *) cmd="/bin/sh $self" ;;
  esac
  [ -d "$(dirname "$AGY_SETTINGS")" ] || { say "no agy config at $(dirname "$AGY_SETTINGS"); start agy once first"; return 1; }
  [ -f "$AGY_SETTINGS" ] || printf '{}\n' >"$AGY_SETTINGS"
  current=$(jq -r '.statusLine.command // ""' "$AGY_SETTINGS" 2>/dev/null) || { say "cannot parse $AGY_SETTINGS"; return 1; }
  case $current in
    "" | *agy-statusline.sh*) ;;
    *)
      say "agy already runs another statusline command: $current"
      say "remove it with /statusline delete in agy, then run this again"
      return 1
      ;;
  esac
  umask 077
  next="$AGY_SETTINGS.tmp.$$"
  # stack_with_default keeps agy's own status line visible: this collector prints nothing,
  # so without it the hook would replace the status line with a blank row.
  if jq --arg cmd "$cmd" '
    .statusLine = ((.statusLine // {}) + {type: "command", command: $cmd, enabled: true, stack_with_default: true})
  ' "$AGY_SETTINGS" >"$next" 2>/dev/null; then
    mv "$next" "$AGY_SETTINGS"
  else
    rm -f "$next"
    say "could not update $AGY_SETTINGS"
    return 1
  fi
  say "connected. Quota shows up once agy redraws its status line; restart agy sessions that are already open."
  say "undo with /statusline delete in agy."
}

if [ "${1:-}" = "--install" ]; then
  install_hook
  exit $?
fi

# Run by hand there is no JSON on stdin and jq would wait on the terminal forever.
if [ -t 0 ]; then
  say "this collector is fed by agy; nothing to do when run by hand."
  say "connect it once with: /bin/sh $0 --install"
  exit 2
fi

command -v jq >/dev/null 2>&1 || exit 0
umask 077
mkdir -p "$(dirname "$SAVED")" || exit 0

before=$(jq -c 'if type == "object" and ((.quota // {}) | type) == "object" then . else {} end' "$SAVED" 2>/dev/null)
[ -n "$before" ] || before='{}'
next="$SAVED.tmp.$$"

if jq -ce --argjson saved "$before" '
  def reset: .reset_time // "";
  def kept($old):
    if ($old | type) != "object" or reset > ($old | reset) then .
    elif reset < ($old | reset) then $old
    elif ($old.remaining_fraction // 1) < (.remaining_fraction // 1) then .remaining_fraction = $old.remaining_fraction
    else . end;
  select(type == "object" and (.quota | type) == "object")
  | {at: (now | floor),
     plan: (.plan_tier // $saved.plan // null),
     account: (.account // .email // $saved.account // null),
     quota: (($saved.quota // {}) + (.quota | with_entries(.key as $k | .value |= kept($saved.quota[$k] // null))))}
' >"$next" 2>/dev/null; then
  mv "$next" "$SAVED"
else
  rm -f "$next"
fi
exit 0
