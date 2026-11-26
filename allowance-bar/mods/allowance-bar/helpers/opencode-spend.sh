#!/bin/sh
# Read-only local SQLite token spend query for OpenCode (today + 7d). Zero network calls.
NOT_INSTALLED=127
NO_READING=1

db=${ALLOWANCE_OPENCODE_DB:-${XDG_DATA_HOME:-$HOME/.local/share}/opencode/opencode.db}
sqlite=${ALLOWANCE_SQLITE_BIN:-sqlite3}

has_opencode() {
  [ -f "$db" ] && return 0
  command -v opencode >/dev/null 2>&1 && return 0
  [ -x "/opt/homebrew/bin/opencode" ] && return 0
  return 1
}

has_opencode || exit "$NOT_INSTALLED"
[ -f "$db" ] || exit "$NO_READING"
command -v "$sqlite" >/dev/null 2>&1 || exit "$NO_READING"

read_only() {
  "$sqlite" -readonly -batch -cmd '.timeout 2000' "$db" "$1" </dev/null 2>/dev/null
}

tables=$(read_only "select ',' || group_concat(name, ',') || ',' from sqlite_master where type = 'table';") || exit "$NO_READING"

has_tables() {
  for tbl; do
    case "$tables" in *,"$tbl",*) ;; *) return 1 ;; esac
  done
}

views=""
sessions=""
messages=""

if has_tables session message; then
  views="$views
create temp view ab_sessions_v1 as
select id, time_updated, 'legacy' as storage,
  exists(select 1 from message m where m.session_id = session.id) as populated
from session;
create temp view ab_messages_v1 as
select session_id, time_created as at, data, 'legacy' as storage
from message where time_created >= (select week_start from ab_clock)
  and json_valid(data) and json_extract(data, '$.role') = 'assistant';"
  sessions="select * from ab_sessions_v1"
  messages="select * from ab_messages_v1"
fi

if has_tables session_v2 session_message; then
  views="$views
create temp view ab_sessions_v2 as
select id, time_updated, 'current' as storage,
  exists(select 1 from session_message m where m.session_id = session_v2.id) as populated
from session_v2;
create temp view ab_messages_v2 as
select session_id, time_created as at, data, 'current' as storage
from session_message where time_created >= (select week_start from ab_clock)
  and json_valid(data) and type in ('assistant', 'compaction');"
  sessions="${sessions:+$sessions union all }select * from ab_sessions_v2"
  messages="${messages:+$messages union all }select * from ab_messages_v2"
fi

[ -n "$sessions" ] || exit "$NO_READING"

read_only "begin;
create temp view ab_clock as select
  cast(strftime('%s', 'now') as integer) * 1000 + 999 as now_ms,
  cast(strftime('%s', 'now', 'localtime', 'start of day', 'utc') as integer) * 1000 as today_start,
  cast(strftime('%s', 'now', 'localtime', 'start of day', '-6 days', 'utc') as integer) * 1000 as week_start;
$views
create temp view ab_sessions as $sessions;
create temp view ab_messages as $messages;
with ranked as (
  select *, row_number() over (partition by id order by populated desc, time_updated desc, storage asc) as n
  from ab_sessions
),
usage as (
  select m.at, m.data from ab_messages m join ranked s
    on s.id = m.session_id and s.storage = m.storage and s.n = 1
  where m.at <= (select now_ms from ab_clock)
),
periods as (
  select 'today' as name, today_start as since from ab_clock
  union all select 'week', week_start from ab_clock
),
totals as (
  select p.name,
    coalesce(sum(max(0, coalesce(json_extract(u.data, '$.tokens.input'), 0))), 0) as input,
    coalesce(sum(max(0, coalesce(json_extract(u.data, '$.tokens.output'), 0))), 0) as output,
    coalesce(sum(max(0, coalesce(json_extract(u.data, '$.tokens.reasoning'), 0))), 0) as reasoning,
    coalesce(sum(max(0, coalesce(json_extract(u.data, '$.tokens.cache.read'), 0))), 0) as cache_read,
    coalesce(sum(max(0, coalesce(json_extract(u.data, '$.tokens.cache.write'), 0))), 0) as cache_write
  from periods p left join usage u on u.at >= p.since group by p.name
)
select json_group_object(name, json_object('tokens', json_object(
  'input', input, 'output', output, 'reasoning', reasoning,
  'cache', json_object('read', cache_read, 'write', cache_write)))) from totals;
commit;" || exit "$NO_READING"
