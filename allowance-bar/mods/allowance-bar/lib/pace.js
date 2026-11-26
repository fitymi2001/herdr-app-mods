// Pure pacing, severity, countdown, and account-recommendation math (Allowance Bar semantics).

export const WARN_THRESHOLD = 60;
export const CRITICAL_THRESHOLD = 85;
export const PACE_BAND = 5; // +/- 5% around even pace counts as "on pace" (→)
export const STALE_AFTER_MS = 15 * 60 * 1000;

export function clamp(n, min, max) {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

export function severityOf(usedPct, { warnAt = WARN_THRESHOLD, critAt = CRITICAL_THRESHOLD } = {}) {
  if (!Number.isFinite(usedPct)) return "none";
  if (usedPct >= critAt) return "critical";
  if (usedPct >= warnAt) return "warn";
  return "normal";
}

/**
 * Computes elapsed window fraction (0..1) where an even-use pace tick sits.
 * Returns null if reset timestamp or window duration is unknown, or if the window has already reset.
 */
export function paceFraction(resetsAtSec, durationSec, nowSec) {
  if (!Number.isFinite(resetsAtSec) || !Number.isFinite(durationSec) || durationSec <= 0) return null;
  const remainingSec = resetsAtSec - nowSec;
  if (remainingSec <= 0) return null;
  const elapsedSec = durationSec - remainingSec;
  return clamp(elapsedSec / durationSec, 0, 1);
}

/**
 * Computes Allowance Bar pace arrow and human explanation.
 * - "ahead" (↗): burning faster than even use (usedPct > elapsedPct + 5)
 * - "under" (↘): burning slower than even use (usedPct < elapsedPct - 5)
 * - "even"  (→): within +/- 5% of even use
 */
export function computePace(usedPct, resetsAtSec, durationSec, nowSec) {
  const tick = paceFraction(resetsAtSec, durationSec, nowSec);
  if (tick == null || !Number.isFinite(usedPct)) {
    return { tick: null, arrow: "", status: "unknown", delta: null, runwaySec: null, tooltip: null };
  }
  const expectedPct = tick * 100;
  const delta = usedPct - expectedPct;
  let status = "even";
  let arrow = "→";
  if (delta > PACE_BAND) {
    status = "ahead";
    arrow = "↗";
  } else if (delta < -PACE_BAND) {
    status = "under";
    arrow = "↘";
  }

  // Optional runway estimate when there's meaningful usage & elapsed time
  let runwaySec = null;
  const elapsedSec = tick * durationSec;
  if (elapsedSec >= 300 && usedPct >= 3 && usedPct < 100) {
    const ratePerSec = usedPct / elapsedSec;
    if (ratePerSec > 0) runwaySec = Math.round((100 - usedPct) / ratePerSec);
  }

  const elapsedRounded = Math.round(expectedPct);
  const usedRounded = Math.round(usedPct);
  const phrase =
    status === "ahead"
      ? `ahead of pace (+${Math.round(delta)}%)`
      : status === "under"
        ? `under pace (${Math.round(Math.abs(delta))}% headroom)`
        : "on pace";
  const runwayText =
    runwaySec != null && resetsAtSec != null && runwaySec < resetsAtSec - nowSec
      ? ` · Est. runs out in ${formatDuration(runwaySec)}`
      : "";

  return {
    tick,
    arrow,
    status,
    delta,
    runwaySec,
    tooltip: `Pace: ${elapsedRounded}% of window elapsed · Used ${usedRounded}% (${phrase})${runwayText}`,
  };
}

export function formatDuration(sec) {
  if (!Number.isFinite(sec)) return "";
  if (sec <= 0) return "Now";
  const totalMin = Math.floor(sec / 60);
  if (totalMin < 1) return "<1m";
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  return `${mins}m`;
}

export function formatResetCountdown(resetsAtSec, nowSec) {
  if (!Number.isFinite(resetsAtSec)) return "";
  const diff = resetsAtSec - nowSec;
  if (diff <= 0) return "Reset";
  return formatDuration(diff);
}

export function formatClock(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  const d = new Date(ms);
  const h24 = d.getHours();
  const m = String(d.getMinutes()).padStart(2, "0");
  const ampm = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 || 12;
  return `${h12}:${m} ${ampm}`;
}

export function formatAge(ms, nowMs) {
  if (!Number.isFinite(ms) || ms <= 0) return "never";
  const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}

export function formatTokens(n) {
  if (!Number.isFinite(n) || n < 0) return "0";
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return String(Math.round(n));
}

/**
 * Decorates a raw quota window with display percentage, bar fill, pace tick, arrow, severity, countdown.
 * Always keeps bar fill proportional to display mode (usedPct when "used", remainingPct when "remaining"),
 * while keeping severity driven by actual consumption (usedPct >= 60 warn, >= 85 critical).
 */
export function enrichWindow(w, nowSec, { countDirection = "used", warnAt = WARN_THRESHOLD, critAt = CRITICAL_THRESHOLD } = {}) {
  const expired = Number.isFinite(w.resetsAt) && w.resetsAt <= nowSec;
  const rawUsed = Number.isFinite(w.usedPercent) ? clamp(w.usedPercent, 0, 100) : null;
  const effectiveUsed = expired ? 0 : rawUsed;
  const remainingPct = effectiveUsed == null ? null : clamp(100 - effectiveUsed, 0, 100);
  const displayPct = effectiveUsed == null ? null : countDirection === "remaining" ? remainingPct : effectiveUsed;

  const pace = computePace(effectiveUsed, w.resetsAt, w.durationSec, nowSec);
  // In "remaining" mode, mirror the pace tick so tick shows expected remaining share
  const displayTick = pace.tick == null ? null : countDirection === "remaining" ? clamp(1 - pace.tick, 0, 1) : pace.tick;
  const severity = effectiveUsed == null ? "none" : severityOf(effectiveUsed, { warnAt, critAt });
  const countdown = w.resetsAt != null ? formatResetCountdown(w.resetsAt, nowSec) : "";

  return {
    ...w,
    expired,
    usedPercent: effectiveUsed,
    remainingPercent: remainingPct,
    displayPercent: displayPct == null ? null : Math.round(displayPct),
    displayText: displayPct == null ? "—" : `${Math.round(displayPct)}%`,
    fill: displayPct == null ? 0 : clamp(displayPct / 100, 0, 1),
    tick: displayTick,
    rawTick: pace.tick,
    arrow: pace.arrow,
    paceStatus: pace.status,
    paceDelta: pace.delta,
    runwaySec: pace.runwaySec,
    paceTooltip: pace.tooltip,
    severity,
    countdown,
  };
}

/**
 * Picks the most constrained window for an account (highest usedPercent; tie-break sooner reset).
 */
export function tightestWindow(windows) {
  if (!Array.isArray(windows) || windows.length === 0) return null;
  let best = null;
  for (const w of windows) {
    if (w.usedPercent == null) continue;
    if (!best) {
      best = w;
      continue;
    }
    if (w.usedPercent > best.usedPercent) {
      best = w;
    } else if (w.usedPercent === best.usedPercent) {
      const rA = w.resetsAt ?? Infinity;
      const rB = best.resetsAt ?? Infinity;
      if (rA < rB) best = w;
    }
  }
  return best ?? windows[0];
}

/**
 * Ranks quota-bearing accounts by "best to use right now":
 * - Higher headroom (100 - tightest.usedPercent) wins
 * - Bonus when a short window is under pace and resetting soon ("use-it-or-lose-it" headroom)
 * - Penalty if critical (>= 85%) or errored/stale
 */
export function rankAccounts(accounts, nowSec) {
  const scored = [];
  for (const acct of accounts) {
    if (acct.kind !== "quota" || !acct.windows?.length) continue;
    const tight = tightestWindow(acct.windows);
    if (!tight || tight.usedPercent == null) continue;

    let score = 100 - tight.usedPercent;
    if (acct.error) score -= 40;
    if (tight.severity === "critical") score -= 35;
    else if (tight.severity === "warn") score -= 12;

    // Bonus for under-pace short window with unused capacity resetting soon
    const shortWin = acct.windows.find((w) => w.durationSec && w.durationSec <= 6 * 3600);
    if (shortWin && shortWin.usedPercent != null && shortWin.usedPercent < 60 && shortWin.resetsAt) {
      const rem = shortWin.resetsAt - nowSec;
      if (rem > 0 && rem < 2.5 * 3600 && shortWin.paceStatus === "under") {
        score += 10;
      }
    }

    // Paid plan tiebreaker over free plan when both at 0%
    const plan = String(acct.plan ?? "").toLowerCase();
    if (plan.includes("ultra") || plan.includes("max")) score += 4;
    else if (plan.includes("pro") || plan.includes("plus") || plan.includes("team")) score += 2;

    let reason = `${Math.round(100 - tight.usedPercent)}% headroom`;
    if (tight.paceStatus === "under" && tight.countdown) {
      reason = `${Math.round(100 - tight.usedPercent)}% left · under pace (${tight.countdown})`;
    } else if (tight.usedPercent === 0) {
      reason = "Fresh window · 100% left";
    }

    scored.push({
      accountKey: acct.key,
      providerId: acct.providerId,
      shortCode: acct.shortCode,
      label: acct.label,
      plan: acct.plan,
      score,
      tightestUsed: Math.round(tight.usedPercent),
      headroom: Math.round(100 - tight.usedPercent),
      reason,
    });
  }
  scored.sort((a, b) => b.score - a.score || a.tightestUsed - b.tightestUsed);
  return scored;
}
