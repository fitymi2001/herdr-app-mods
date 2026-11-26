// Provider fetcher, live Herdr tab mapper, notification guard, and snapshot publisher.
import * as fs from "fs/promises";
import { agents, terminals, exec, notify, shared, setShared, writeTextFile, readTextFile } from "herdr";
import {
  STATE_KEY,
  SNAPSHOT_KEY,
  dataDir,
  helperPath,
  snapshotPath,
  discoverAccounts,
  loadPrefs,
} from "./config.js";
import {
  STALE_AFTER_MS,
  enrichWindow,
  tightestWindow,
  rankAccounts,
} from "./pace.js";
import {
  parseClaudeOutput,
  parseCodexOutput,
  parseAgyOutput,
  parseOpenCodeOutput,
} from "./parsers.js";

const EXEC_TIMEOUT_MS = 18_000;
const NOT_INSTALLED_CODE = 127;

export function matchProviderOfAgent(a) {
  const key = String(a?.program?.key ?? "").toLowerCase();
  const app = String(a?.app ?? "").toLowerCase();
  const name = String(a?.program?.name ?? "").toLowerCase();
  const hay = `${key} ${app} ${name}`;
  if (hay.includes("claude")) return "claude";
  if (hay.includes("codex")) return "codex";
  if (hay.includes("antigravity") || hay.includes("agy")) return "agy";
  if (hay.includes("opencode")) return "opencode";
  return null;
}

/**
 * Returns live Herdr agents grouped by providerId so UI cards show which tabs
 * are actively consuming each provider's quota right now.
 */
export function collectActiveTabsByProvider() {
  const byProvider = { codex: [], claude: [], agy: [], opencode: [] };
  let list = [];
  try {
    list = agents() ?? [];
  } catch {
    list = [];
  }
  for (const a of list) {
    const pid = matchProviderOfAgent(a);
    if (!pid) continue;
    byProvider[pid].push({
      address: a.address,
      pane: a.pane,
      tab: a.tab,
      tabName: a.tab_name,
      spaceName: a.space_name,
      status: a.status,
      focused: Boolean(a.focused),
      title: a.title || a.tab_name || a.program?.name || a.address,
    });
  }
  return byProvider;
}

async function runHelper(scriptName, args = []) {
  const path = helperPath(scriptName);
  try {
    return await exec("/bin/sh", [path, ...args], { timeout: EXEC_TIMEOUT_MS });
  } catch (err) {
    return { code: 1, stdout: "", stderr: String(err?.message ?? err ?? "Helper failed") };
  }
}

async function fetchOneAccount(spec, prevAccount, nowMs) {
  let res;
  let parsed;

  if (spec.providerId === "codex") {
    const args = spec.isDefault ? [] : [spec.configDir];
    res = await runHelper("codex-limits.sh", args);
    if (res.code === NOT_INSTALLED_CODE) {
      return { ...spec, installed: false, ok: false, windows: [], fetchedAt: nowMs };
    }
    parsed = parseCodexOutput(res.stdout, nowMs);
  } else if (spec.providerId === "claude") {
    const args = spec.isDefault ? [] : [spec.configDir];
    res = await runHelper("claude-usage.sh", args);
    if (res.code === NOT_INSTALLED_CODE) {
      return { ...spec, installed: false, ok: false, windows: [], fetchedAt: nowMs };
    }
    parsed = parseClaudeOutput(res.stdout, nowMs);
  } else if (spec.providerId === "agy") {
    res = await runHelper("agy-limits.sh", []);
    if (res.code === NOT_INSTALLED_CODE) {
      return { ...spec, installed: false, ok: false, windows: [], fetchedAt: nowMs };
    }
    parsed = parseAgyOutput(res.stdout, nowMs);
  } else if (spec.providerId === "opencode") {
    res = await runHelper("opencode-spend.sh", []);
    if (res.code === NOT_INSTALLED_CODE) {
      return { ...spec, installed: false, ok: false, fetchedAt: nowMs };
    }
    parsed = parseOpenCodeOutput(res.stdout, nowMs);
  } else {
    return { ...spec, installed: false, ok: false, fetchedAt: nowMs };
  }

  // Calm error handling (Allowance Bar rule): keep last known good reading dimmed on hiccup
  if (!parsed.ok) {
    const hasPrevGood = prevAccount && prevAccount.ok && (prevAccount.windows?.length > 0 || prevAccount.todayTokens != null);
    if (hasPrevGood) {
      return {
        ...prevAccount,
        ...spec,
        installed: true,
        staleError: parsed.error || "Refresh failed",
        fetchedAt: nowMs,
      };
    }
    return {
      ...spec,
      installed: true,
      ok: false,
      needsStatusline: Boolean(parsed.needsStatusline),
      unavailable: Boolean(parsed.unavailable),
      error: parsed.error || "Unavailable",
      label: spec.alias || parsed.email || defaultAccountLabel(spec),
      email: parsed.email || null,
      plan: parsed.plan || null,
      windows: [],
      fetchedAt: nowMs,
      dataAt: null,
    };
  }

  const displayLabel = spec.alias || parsed.email || defaultAccountLabel(spec);
  return {
    ...spec,
    installed: true,
    ok: true,
    error: null,
    staleError: null,
    needsStatusline: false,
    source: parsed.source,
    label: displayLabel,
    email: parsed.email || null,
    workspaceName: parsed.workspaceName || null,
    plan: parsed.plan || null,
    resetCredits: parsed.resetCredits || 0,
    extraSpend: parsed.extraSpend || null,
    staleFallback: Boolean(parsed.staleFallback),
    windows: parsed.windows ?? [],
    todayTokens: parsed.todayTokens ?? null,
    weekTokens: parsed.weekTokens ?? null,
    fetchedAt: nowMs,
    dataAt: parsed.dataAt ?? nowMs,
  };
}

function defaultAccountLabel(spec) {
  if (spec.providerId === "codex") return spec.isDefault ? "Codex Local" : spec.alias || "Codex";
  if (spec.providerId === "claude") return spec.isDefault ? "Claude Local" : spec.alias || "Claude";
  if (spec.providerId === "agy") return "Antigravity";
  if (spec.providerId === "opencode") return "OpenCode";
  return spec.providerName;
}

/**
 * Fires a Herdr native notification once per reset window when an account crosses
 * warnAt (60%) or critAt (85%).
 */
function checkThresholdAlerts(accounts, prefs, alertedMap) {
  if (!prefs.notifyEnabled) return alertedMap;
  const nextAlerted = { ...(alertedMap ?? {}) };
  const nowSec = Math.floor(Date.now() / 1000);

  for (const acct of accounts) {
    if (!acct.ok || acct.kind !== "quota" || !acct.windows?.length) continue;
    for (const rawW of acct.windows) {
      const w = enrichWindow(rawW, nowSec, prefs);
      if (w.severity !== "warn" && w.severity !== "critical") continue;
      const alertKey = `${acct.key}:${w.id}:${w.resetsAt ?? "none"}:${w.severity}`;
      if (nextAlerted[alertKey]) continue;
      nextAlerted[alertKey] = Date.now();
      notify({
        title: `${acct.providerName} (${acct.label}) · ${w.short} at ${w.displayText}`,
        body: w.countdown ? `Resets in ${w.countdown} ${w.arrow}`.trim() : "Approaching subscription limit",
        level: w.severity === "critical" ? "error" : "warning",
        timeout: 6000,
      });
    }
  }
  return nextAlerted;
}

/**
 * Builds the view-ready model from raw persisted state + current clock + live Herdr tabs.
 * Pure & fast: called on every render so countdowns, pace ticks, and active tabs stay live.
 */
export function buildViewModel(rawState, prefs, nowMs = Date.now()) {
  const nowSec = Math.floor(nowMs / 1000);
  const activeByProvider = collectActiveTabsByProvider();
  const rawAccounts = Array.isArray(rawState?.accounts) ? rawState.accounts : [];

  const accounts = rawAccounts
    .filter((a) => a.installed !== false)
    .map((a) => {
      const enrichedWindows = (a.windows ?? []).map((w) => enrichWindow(w, nowSec, prefs));
      const tight = tightestWindow(enrichedWindows);
      const isStale = Boolean(a.staleError) || Boolean(a.staleFallback) || (a.dataAt != null && nowMs - a.dataAt > STALE_AFTER_MS);
      const providerTabs = activeByProvider[a.providerId] ?? [];
      // Attach tabs to the default/first account of each provider (or all when single account)
      const activeTabs = a.isDefault ? providerTabs : [];
      return {
        ...a,
        windows: enrichedWindows,
        tightest: tight,
        isStale,
        activeTabs,
        activeCount: activeTabs.length,
        hasFocusedTab: activeTabs.some((t) => t.focused),
      };
    });

  const ranked = rankAccounts(accounts, nowSec);
  const rankByKey = new Map(ranked.map((r, i) => [r.accountKey, { rank: i + 1, ...r }]));

  const annotated = accounts.map((a) => ({
    ...a,
    recommendation: rankByKey.get(a.key) ?? null,
  }));

  // Group into provider modules in configured order
  const order = prefs.providerOrder ?? ["codex", "claude", "agy", "opencode"];
  const groups = [];
  for (const pid of order) {
    if (prefs.hiddenProviders?.[pid]) continue;
    const members = annotated.filter((a) => a.providerId === pid);
    if (members.length === 0) continue;
    // Hide OpenCode if 0 tokens in last 7d and no active OpenCode tabs
    if (pid === "opencode") {
      const m = members[0];
      if (m.ok && m.weekTokens === 0 && m.activeCount === 0) continue;
    }
    groups.push({
      providerId: pid,
      providerName: members[0].providerName,
      kind: members[0].kind,
      accounts: members,
      activeTabs: activeByProvider[pid] ?? [],
    });
  }

  return {
    groups,
    accounts: annotated,
    recommended: ranked[0] ?? null,
    ranked,
    updatedAt: rawState?.updatedAt ?? null,
    refreshing: Boolean(rawState?.refreshing),
    activeByProvider,
  };
}

/**
 * Fetches all installed providers in parallel, updates shared state, and writes
 * a read-only snapshot JSON for external scripts & orchestrating agents.
 */
export async function refreshAll({ force = false } = {}) {
  const prev = shared(STATE_KEY) ?? {};
  if (prev.refreshing && !force && prev.refreshStartedAt && Date.now() - prev.refreshStartedAt < 15_000) {
    return prev;
  }

  const startedAt = Date.now();
  setShared(STATE_KEY, { ...prev, refreshing: true, refreshStartedAt: startedAt });

  const prefs = loadPrefs();
  const { accounts: specs } = await discoverAccounts();
  const prevByKey = new Map((prev.accounts ?? []).map((a) => [a.key, a]));

  const activeSpecs = specs.filter((s) => !prefs.hiddenProviders?.[s.providerId]);
  const results = await Promise.all(
    activeSpecs.map((spec) => fetchOneAccount(spec, prevByKey.get(spec.key), Date.now())),
  );

  // Keep hidden specs' prior records untouched so toggling them back shows immediately
  const hiddenPreserved = specs
    .filter((s) => prefs.hiddenProviders?.[s.providerId])
    .map((s) => prevByKey.get(s.key) ?? { ...s, installed: true, ok: false, windows: [] });

  const allAccounts = [...results, ...hiddenPreserved];
  const nowMs = Date.now();
  const alerted = checkThresholdAlerts(allAccounts, prefs, prev.alerted);

  const nextState = {
    accounts: allAccounts,
    updatedAt: nowMs,
    refreshing: false,
    refreshStartedAt: null,
    alerted,
  };

  setShared(STATE_KEY, nextState);

  // Publish clean machine-readable snapshot (zero secrets) for agents/scripts
  try {
    const model = buildViewModel(nextState, prefs, nowMs);
    const snapshot = {
      schemaVersion: 1,
      updatedAt: new Date(nowMs).toISOString(),
      recommended: model.recommended,
      accounts: model.accounts.map((a) => ({
        key: a.key,
        provider: a.providerId,
        shortCode: a.shortCode,
        label: a.label,
        plan: a.plan,
        ok: a.ok,
        stale: a.isStale,
        source: a.source ?? null,
        activeTabs: a.activeCount,
        recommendationRank: a.recommendation?.rank ?? null,
        windows: (a.windows ?? []).map((w) => ({
          id: w.id,
          label: w.short,
          usedPercent: w.usedPercent,
          remainingPercent: w.remainingPercent,
          paceStatus: w.paceStatus,
          paceArrow: w.arrow,
          resetsAt: w.resetsAt ? new Date(w.resetsAt * 1000).toISOString() : null,
          resetIn: w.countdown,
          severity: w.severity,
        })),
        todayTokens: a.todayTokens ?? null,
        weekTokens: a.weekTokens ?? null,
      })),
    };
    setShared(SNAPSHOT_KEY, snapshot);
    await fs.mkdir(dataDir(), { recursive: true });
    const path = snapshotPath();
    const existing = await readTextFile(path);
    await writeTextFile(path, JSON.stringify(snapshot, null, 2) + "\n", existing);
  } catch {}

  return nextState;
}
