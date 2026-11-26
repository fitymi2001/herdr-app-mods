// Configuration, shared preferences, and multi-account discovery.
import * as fs from "fs/promises";
import { appHome, home, readTextFile, shared, setShared } from "herdr";

export const MOD_NAME = "allowance-bar";
export const PREFS_KEY = "allowance.prefs";
export const STATE_KEY = "allowance.state";
export const SNAPSHOT_KEY = "allowance.snapshot";

export const DEFAULT_PREFS = {
  countDirection: "used", // "used" | "remaining"
  barShowAllLimits: true, // true: "0% (27%)" style; false: tightest only
  notifyEnabled: true,
  warnAt: 60,
  critAt: 85,
  pollIntervalMs: 5 * 60 * 1000,
  hiddenProviders: {}, // { opencode: true }
  providerOrder: ["codex", "claude", "agy", "opencode"],
};

export function loadPrefs() {
  const saved = shared(PREFS_KEY);
  if (!saved || typeof saved !== "object") return { ...DEFAULT_PREFS, hiddenProviders: {} };
  return {
    ...DEFAULT_PREFS,
    ...saved,
    hiddenProviders: { ...(saved.hiddenProviders ?? {}) },
    providerOrder: Array.isArray(saved.providerOrder) ? saved.providerOrder : DEFAULT_PREFS.providerOrder,
  };
}

export function savePrefs(patch) {
  const next = { ...loadPrefs(), ...patch };
  setShared(PREFS_KEY, next);
  return next;
}

export function toggleProviderVisibility(providerId) {
  const prefs = loadPrefs();
  const hidden = { ...prefs.hiddenProviders };
  if (hidden[providerId]) delete hidden[providerId];
  else hidden[providerId] = true;
  return savePrefs({ hiddenProviders: hidden });
}

export function dataDir() {
  return `${appHome()}/data/${MOD_NAME}`;
}

export function configPath() {
  return `${dataDir()}/config.json`;
}

export function snapshotPath() {
  return `${dataDir()}/snapshot.json`;
}

export function helperPath(name) {
  return `${appHome()}/mods/${MOD_NAME}/helpers/${name}`;
}

function suffixTag(basePrefix, dirName) {
  const raw = dirName.slice(basePrefix.length).replace(/^[-_.\s]+/, "").trim();
  if (!raw) return "";
  return raw;
}

function makeShortCode(base, suffix, idx) {
  if (!suffix) return idx === 0 ? base : `${base}${idx + 1}`;
  const initial = suffix[0].toUpperCase();
  return `${base}${initial}`;
}

/**
 * Discovers accounts across ~/.codex*, ~/.claude*, plus explicit entries in
 * ~/.config/herdr-app/data/allowance-bar/config.json.
 */
export async function discoverAccounts() {
  const h = home();
  let userCfg = null;
  try {
    const raw = await readTextFile(configPath());
    if (raw) userCfg = JSON.parse(raw);
  } catch {}

  const codexAccounts = [];
  const claudeAccounts = [];
  const seenCodex = new Set();
  const seenClaude = new Set();

  const addCodex = (entry) => {
    const dir = String(entry.configDir || `${h}/.codex`).replace(/^~(?=\/|$)/, h).replace(/\/+$/, "");
    if (seenCodex.has(dir)) return;
    seenCodex.add(dir);
    const idx = codexAccounts.length;
    const isDefault = dir === `${h}/.codex`;
    const suffix = isDefault ? "" : suffixTag(".codex", dir.split("/").pop() ?? "");
    codexAccounts.push({
      key: `codex:${entry.id || (isDefault ? "default" : suffix || idx)}`,
      providerId: "codex",
      providerName: "Codex",
      kind: "quota",
      shortCode: entry.shortCode || makeShortCode("Cx", entry.alias || suffix, idx),
      alias: entry.alias || (isDefault ? null : suffix || `Account ${idx + 1}`),
      configDir: dir,
      isDefault,
    });
  };

  const addClaude = (entry) => {
    const dir = String(entry.configDir || `${h}/.claude`).replace(/^~(?=\/|$)/, h).replace(/\/+$/, "");
    if (seenClaude.has(dir)) return;
    seenClaude.add(dir);
    const idx = claudeAccounts.length;
    const isDefault = dir === `${h}/.claude`;
    const suffix = isDefault ? "" : suffixTag(".claude", dir.split("/").pop() ?? "");
    claudeAccounts.push({
      key: `claude:${entry.id || (isDefault ? "default" : suffix || idx)}`,
      providerId: "claude",
      providerName: "Claude",
      kind: "quota",
      shortCode: entry.shortCode || makeShortCode("Cl", entry.alias || suffix, idx),
      alias: entry.alias || (isDefault ? null : suffix || `Account ${idx + 1}`),
      configDir: dir,
      isDefault,
    });
  };

  // 1. User-declared accounts take priority & preserve order
  if (Array.isArray(userCfg?.codexAccounts)) {
    for (const a of userCfg.codexAccounts) if (a && typeof a === "object") addCodex(a);
  }
  if (Array.isArray(userCfg?.claudeAccounts)) {
    for (const a of userCfg.claudeAccounts) if (a && typeof a === "object") addClaude(a);
  }

  // 2. Auto-discover default & ~/.codex-* / ~/.claude-* directories
  addCodex({ id: "default", configDir: `${h}/.codex` });
  addClaude({ id: "default", configDir: `${h}/.claude` });

  try {
    const entries = await fs.readdir(h, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      if (/^\.codex[-_.]/.test(ent.name)) {
        addCodex({ configDir: `${h}/${ent.name}` });
      } else if (/^\.claude[-_.]/.test(ent.name)) {
        addClaude({ configDir: `${h}/${ent.name}` });
      }
    }
  } catch {}

  const agyAccounts = [
    {
      key: "agy:default",
      providerId: "agy",
      providerName: "Antigravity",
      kind: "quota",
      shortCode: "Ag",
      alias: userCfg?.agyAlias || null,
      configDir: `${h}/.gemini/antigravity-cli`,
      isDefault: true,
    },
  ];

  const opencodeAccounts = [
    {
      key: "opencode:default",
      providerId: "opencode",
      providerName: "OpenCode",
      kind: "spend",
      shortCode: "Oc",
      alias: userCfg?.opencodeAlias || "Local SQLite",
      configDir: `${h}/.local/share/opencode`,
      isDefault: true,
    },
  ];

  return {
    accounts: [...codexAccounts, ...claudeAccounts, ...agyAccounts, ...opencodeAccounts],
    userCfg,
  };
}
