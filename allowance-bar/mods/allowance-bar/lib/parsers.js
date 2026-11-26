// Pure, zero-dependency parsers for Claude, Codex, Antigravity, and OpenCode helper output.

const HOUR = 3600;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MONTH = 30 * DAY;

export function jsonLines(text) {
  const out = [];
  for (const line of String(text ?? "").split("\n")) {
    const s = line.trim();
    if (!s || s[0] !== "{") continue;
    try {
      const obj = JSON.parse(s);
      if (obj && typeof obj === "object") out.push(obj);
    } catch {}
  }
  return out;
}

export function toEpochSec(v) {
  if (v == null || v === "") return null;
  if (typeof v === "number") {
    if (!Number.isFinite(v) || v <= 0) return null;
    return v > 1e12 ? Math.floor(v / 1000) : Math.floor(v);
  }
  if (typeof v === "string") {
    if (/^\d+(\.\d+)?$/.test(v.trim())) return toEpochSec(Number(v.trim()));
    const ms = Date.parse(v);
    // Epoch zero ("1970-01-01T00:00:00Z") is how agy marks "no reset scheduled"; a real reset is never <= 0.
    return Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : null;
  }
  return null;
}

function titlePlan(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const low = s.toLowerCase();
  if (low === "pro") return "Pro";
  if (low === "max" || low.includes("max")) return "Max";
  if (low === "plus") return "Plus";
  if (low === "team") return "Team";
  if (low === "enterprise") return "Enterprise";
  if (low === "free") return "Free";
  if (low === "prolite" || low === "pro_lite") return "Pro Lite";
  if (low.includes("ultra")) return "Ultra";
  return s[0].toUpperCase() + s.slice(1);
}

// --- Claude Code ---
function claudeScopeName(scope) {
  return scope?.model?.display_name || scope?.surface || null;
}

function claudeWindowFromLimit(l) {
  const kind = String(l.kind ?? "limit");
  const scope = claudeScopeName(l.scope);
  const resetsAt = toEpochSec(l.resets_at);
  const usedPercent = Number(l.percent);
  if (!Number.isFinite(usedPercent)) return null;

  if (kind === "session") {
    return { id: "5h", short: "5h", long: "5h", usedPercent, resetsAt, durationSec: 5 * HOUR };
  }
  if (kind === "weekly_all") {
    return { id: "week", short: "Week", long: "Week", usedPercent, resetsAt, durationSec: WEEK };
  }
  if (kind === "weekly_scoped" && scope) {
    const clean = scope.replace(/^Claude\s+/i, "").trim();
    return { id: `week:${clean.toLowerCase()}`, short: clean, long: clean, usedPercent, resetsAt, durationSec: WEEK };
  }
  const name = scope || kind.replace(/_/g, " ");
  return { id: scope ? `${kind}:${scope}` : kind, short: name, long: name, usedPercent, resetsAt, durationSec: null };
}

// The CLI's subscription_type is frozen into the stored credential at login, so it keeps the old plan
// after an upgrade or downgrade. The profile cache in .claude.json is refetched from the server.
const CLAUDE_ORG_PLANS = {
  claude_max: "Max",
  claude_pro: "Pro",
  claude_team: "Team",
  claude_enterprise: "Enterprise",
};

function claudePlanFromProfile(profile) {
  const orgType = String(profile?.organizationType ?? "").trim().toLowerCase();
  return CLAUDE_ORG_PLANS[orgType] ?? null;
}

export function parseClaudeOutput(stdout, nowMs) {
  const lines = jsonLines(stdout);
  const msg = lines.find((m) => m.type === "control_response");
  const profile = lines.find((m) => m.profile && typeof m.profile === "object")?.profile;
  if (!msg) return { ok: false, error: "No reply from claude CLI", fetchedAt: nowMs };
  const res = msg.response ?? {};
  if (res.subtype !== "success") {
    return { ok: false, error: String(res.error ?? "Could not read Claude usage"), fetchedAt: nowMs };
  }
  const body = res.response ?? {};
  const rl = body.rate_limits ?? {};
  let windows = [];

  if (Array.isArray(rl.limits)) {
    windows = rl.limits.map(claudeWindowFromLimit).filter(Boolean);
  } else {
    if (rl.five_hour?.utilization != null) {
      windows.push({
        id: "5h",
        short: "5h",
        long: "5h",
        usedPercent: Number(rl.five_hour.utilization),
        resetsAt: toEpochSec(rl.five_hour.resets_at),
        durationSec: 5 * HOUR,
      });
    }
    if (rl.seven_day?.utilization != null) {
      windows.push({
        id: "week",
        short: "Week",
        long: "Week",
        usedPercent: Number(rl.seven_day.utilization),
        resetsAt: toEpochSec(rl.seven_day.resets_at),
        durationSec: WEEK,
      });
    }
    if (rl.seven_day_opus?.utilization != null) {
      windows.push({
        id: "week:opus",
        short: "Opus",
        long: "Opus",
        usedPercent: Number(rl.seven_day_opus.utilization),
        resetsAt: toEpochSec(rl.seven_day_opus.resets_at),
        durationSec: WEEK,
      });
    }
    if (rl.seven_day_sonnet?.utilization != null) {
      windows.push({
        id: "week:sonnet",
        short: "Sonnet",
        long: "Sonnet",
        usedPercent: Number(rl.seven_day_sonnet.utilization),
        resetsAt: toEpochSec(rl.seven_day_sonnet.resets_at),
        durationSec: WEEK,
      });
    }
  }

  let extraSpend = null;
  if (rl.extra_usage?.is_enabled && Number(rl.extra_usage.monthly_limit) > 0) {
    extraSpend = {
      usedUsd: (Number(rl.extra_usage.used_credits) || 0) / 100,
      limitUsd: Number(rl.extra_usage.monthly_limit) / 100,
    };
  }

  if (windows.length === 0) {
    return { ok: false, unavailable: true, error: "No subscription limits", fetchedAt: nowMs };
  }

  return {
    ok: true,
    source: "claude CLI",
    plan: claudePlanFromProfile(profile) ?? titlePlan(body.subscription_type),
    windows,
    extraSpend,
    fetchedAt: nowMs,
    dataAt: nowMs,
  };
}

// --- Codex CLI ---
function codexWindowMeta(mins, slot) {
  if (mins === 300) return { short: "5h", long: "5h", durationSec: 5 * HOUR };
  if (mins === 10080) return { short: "Week", long: "Week", durationSec: WEEK };
  if (mins === 43200) return { short: "Month", long: "Month", durationSec: MONTH };
  if (mins === 1440) return { short: "24h", long: "24h", durationSec: DAY };
  if (mins && mins > 0) {
    const d = Math.round(mins / 1440);
    if (mins % 1440 === 0 && d >= 1) return { short: `${d}d`, long: `${d}d`, durationSec: mins * 60 };
    const h = Math.round(mins / 60);
    return { short: `${h}h`, long: `${h}h`, durationSec: mins * 60 };
  }
  return { short: slot === "primary" ? "5h" : "Week", long: slot === "primary" ? "5h" : "Week", durationSec: null };
}

function codexWindowsFromBucket(limitId, limitName, primary, secondary) {
  const prefix = limitId === "codex" ? null : (limitName || limitId);
  const out = [];
  for (const [slot, w] of [["primary", primary], ["secondary", secondary]]) {
    if (!w || w.usedPercent == null) continue;
    const usedPercent = Number(w.usedPercent);
    if (!Number.isFinite(usedPercent)) continue;
    const mins = Number(w.windowDurationMins) || null;
    const meta = codexWindowMeta(mins, slot);
    const short = prefix ? `${prefix} ${meta.short}` : meta.short;
    out.push({
      id: `${limitId}:${slot}`,
      short,
      long: short,
      usedPercent,
      resetsAt: toEpochSec(w.resetsAt),
      durationSec: meta.durationSec,
    });
  }
  return out;
}

export function parseCodexOutput(stdout, nowMs) {
  const lines = jsonLines(stdout);
  const rpcLimits = lines.find((m) => m.id === 2);
  const rpcAccount = lines.find((m) => m.id === 3);
  const snapshotLine = lines.find((m) => m.snapshot);

  const email = rpcAccount?.result?.account?.email ?? null;
  const workspaceName = rpcAccount?.result?.account?.workspaceName ?? null;
  const accountPlan = rpcAccount?.result?.account?.planType ?? null;

  if (rpcLimits?.result) {
    const r = rpcLimits.result;
    const byId = r.rateLimitsByLimitId ?? (r.rateLimits ? { [r.rateLimits.limitId ?? "codex"]: r.rateLimits } : {});
    const ids = Object.keys(byId).sort((a, b) => Number(b === "codex") - Number(a === "codex"));
    const windows = ids.flatMap((id) => {
      const b = byId[id];
      return codexWindowsFromBucket(id, b.limitName, b.primary, b.secondary);
    });
    const plan = titlePlan(r.rateLimits?.planType ?? byId[ids[0]]?.planType ?? accountPlan);
    const resetCredits = Number(r.rateLimitResetCredits?.availableCount) || 0;
    if (windows.length === 0) {
      return { ok: false, error: "No limits in Codex reply", email, workspaceName, plan, fetchedAt: nowMs };
    }
    return {
      ok: true,
      source: "codex app-server",
      email,
      workspaceName,
      plan,
      resetCredits,
      windows,
      fetchedAt: nowMs,
      dataAt: nowMs,
    };
  }

  if (rpcLimits?.error) {
    return { ok: false, error: String(rpcLimits.error.message ?? "Codex RPC error"), email, fetchedAt: nowMs };
  }

  if (snapshotLine?.snapshot) {
    const snap = snapshotLine.snapshot;
    const rl = snap.payload?.rate_limits ?? {};
    const camel = (w) =>
      w && { usedPercent: w.used_percent, windowDurationMins: w.window_minutes, resetsAt: w.resets_at };
    const windows = codexWindowsFromBucket(
      rl.limit_id ?? "codex",
      rl.limit_name,
      camel(rl.primary),
      camel(rl.secondary),
    );
    const dataAtSec = toEpochSec(snap.timestamp);
    if (windows.length > 0) {
      return {
        ok: true,
        staleFallback: true,
        source: "session log",
        email,
        plan: titlePlan(rl.plan_type ?? accountPlan),
        windows,
        fetchedAt: nowMs,
        dataAt: dataAtSec ? dataAtSec * 1000 : nowMs,
      };
    }
  }

  return { ok: false, error: "No reply from Codex", email, fetchedAt: nowMs };
}

// --- Antigravity (passive statusLine cache) ---
const AGY_ORDER = ["gemini-5h", "gemini-weekly", "3p-5h", "3p-weekly"];

export function parseAgyOutput(stdout, nowMs) {
  const saved = jsonLines(stdout).find((m) => m.quota && typeof m.quota === "object");
  if (!saved) {
    return {
      ok: false,
      needsStatusline: true,
      error: "Connect /statusline in agy",
      fetchedAt: nowMs,
    };
  }
  const atSec = Number.isFinite(saved.at) ? Math.min(saved.at, Math.floor(nowMs / 1000)) : Math.floor(nowMs / 1000);
  const keys = Object.keys(saved.quota)
    .filter((k) => {
      const b = saved.quota[k];
      return b && typeof b === "object" && typeof b.remaining_fraction === "number" && Number.isFinite(b.remaining_fraction);
    })
    .sort((a, b) => {
      const ia = AGY_ORDER.indexOf(a);
      const ib = AGY_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });

  const windows = keys.map((key) => {
    const b = saved.quota[key];
    const dash = key.indexOf("-");
    const grp = dash < 0 ? "" : key.slice(0, dash);
    const span = dash < 0 ? key : key.slice(dash + 1);
    const is5h = span === "5h";
    const isWk = span === "weekly";
    const spanLabel = is5h ? "5h" : isWk ? "Week" : span;
    const durationSec = is5h ? 5 * HOUR : isWk ? WEEK : null;
    const prefix = grp === "gemini" ? "" : grp === "3p" ? "3P " : grp ? `${grp} ` : "";
    const resetsAt =
      toEpochSec(b.reset_time) ??
      (Number.isFinite(Number(b.reset_in_seconds)) && Number(b.reset_in_seconds) > 0
        ? atSec + Math.floor(Number(b.reset_in_seconds))
        : null);
    return {
      id: key,
      short: `${prefix}${spanLabel}`.trim(),
      long: `${prefix}${spanLabel}`.trim(),
      usedPercent: Math.max(0, Math.min(100, (1 - b.remaining_fraction) * 100)),
      resetsAt,
      durationSec,
      secondaryPool: grp === "3p",
    };
  });

  if (windows.length === 0) {
    return { ok: false, needsStatusline: true, error: "No quota buckets saved yet", fetchedAt: nowMs };
  }

  const rawPlan = typeof saved.plan === "string"
    ? saved.plan.replace(/^Antigravity\s+/i, "").replace(/\s+Quota$/i, "").trim()
    : null;

  return {
    ok: true,
    source: "agy statusline",
    plan: titlePlan(rawPlan) ?? "Pro",
    email: saved.account ?? null,
    windows,
    fetchedAt: nowMs,
    dataAt: atSec * 1000,
  };
}

// --- OpenCode (local SQLite spend) ---
function sumOpenCodeTokens(entry) {
  const t = entry?.tokens;
  if (!t || typeof t !== "object") return null;
  const num = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
  const c = t.cache ?? {};
  return num(t.input) + num(t.output) + num(t.reasoning) + num(c.read) + num(c.write);
}

export function parseOpenCodeOutput(stdout, nowMs) {
  let data = null;
  try {
    data = JSON.parse(String(stdout ?? "").trim());
  } catch {}
  const today = sumOpenCodeTokens(data?.today);
  const week = sumOpenCodeTokens(data?.week);
  if (today == null || week == null) {
    return { ok: false, error: "No OpenCode stats", fetchedAt: nowMs };
  }
  return {
    ok: true,
    source: "local db",
    plan: "Local",
    todayTokens: today,
    weekTokens: week,
    fetchedAt: nowMs,
    dataAt: nowMs,
  };
}
