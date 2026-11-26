// Actions: launch isolated provider/account tabs, focus active tabs, open Allowance Bar floating views.
import { spaces, run, openOverlay, closeOverlay, notify, shared, setShared } from "herdr";
import { MOD_NAME, STATE_KEY, loadPrefs, helperPath, snapshotPath, configPath } from "./config.js";
import { buildViewModel } from "./providers.js";

const WINDOW_KEY = "allowance-window";
const WINDOW_ID_SHARED = "allowance.windowOverlayId";

function shellQuote(s) {
  return `'${String(s).replace(/'/g, "'\\''")}'`;
}

/**
 * Starts a new Herdr tab in the active space for the chosen provider/account.
 * Uses CLAUDE_CONFIG_DIR / CODEX_HOME profile isolation for non-default accounts.
 */
export function launchAccountTab(account) {
  const space = spaces().find((s) => s.active);
  const spaceId = space?.id;
  let argv;
  let tabName = account.providerName;

  if (account.providerId === "codex") {
    if (account.isDefault) {
      argv = ["codex", "--no-daemon"];
    } else {
      argv = ["/bin/zsh", "-lic", `CODEX_HOME=${shellQuote(account.configDir)} exec codex --no-daemon`];
      tabName = `Codex (${account.shortCode})`;
    }
  } else if (account.providerId === "claude") {
    if (account.isDefault) {
      argv = ["claude"];
    } else {
      argv = ["/bin/zsh", "-lic", `CLAUDE_CONFIG_DIR=${shellQuote(account.configDir)} exec claude`];
      tabName = `Claude (${account.shortCode})`;
    }
  } else if (account.providerId === "agy") {
    argv = ["agy"];
    tabName = "Antigravity";
  } else if (account.providerId === "opencode") {
    argv = ["opencode"];
    tabName = "OpenCode";
  } else {
    return;
  }

  run("tab.new", {
    name: tabName,
    ...(spaceId ? { space: spaceId } : {}),
    argv,
  });
}

export function focusTab(tabInfo) {
  if (!tabInfo) return;
  if (tabInfo.pane) run("pane.focus", { pane: tabInfo.pane });
  else if (tabInfo.address) run("agent.focus", { terminal: tabInfo.address });
}

function computeWindowDims(mode) {
  const prefs = loadPrefs();
  const model = buildViewModel(shared(STATE_KEY) ?? {}, prefs, Date.now());
  const groups = model.groups;
  const accounts = groups.flatMap((g) => g.accounts);

  if (mode === "details") {
    const pairRows = Math.max(1, Math.ceil(groups.length / 2));
    // Estimate max card height per 2-col row cleanly so zero dead space remains
    let gridHeight = 0;
    for (let i = 0; i < groups.length; i += 2) {
      const pair = groups.slice(i, i + 2);
      const rowH = Math.max(
        ...pair.map((g) => {
          const perAcct = g.accounts.reduce((sum, a) => {
            const winRows = a.ok && a.windows?.length ? (a.windows.length === 3 ? 1 : Math.ceil(a.windows.length / 2)) : 1;
            return sum + 34 + winRows * 46 + (a.extraSpend ? 16 : 0);
          }, 0);
          return 46 + perAcct + Math.max(0, g.accounts.length - 1) * 18;
        }),
      );
      gridHeight += rowH + (i > 0 ? 12 : 0);
    }
    const height = Math.max(210, Math.min(640, 74 + gridHeight));
    return { width: 780, height };
  }

  if (mode === "compact") {
    let rowsH = 0;
    accounts.forEach((a, idx) => {
      const n = a.kind === "quota" && a.ok && a.windows?.length ? a.windows.length : 1;
      rowsH += n * 24 + Math.max(0, n - 1) * 4 + (idx > 0 ? 15 : 0);
    });
    const height = Math.max(120, Math.min(540, 64 + rowsH));
    return { width: 454, height };
  }

  if (mode === "nano") {
    const chipsW = accounts.reduce((sum, a) => {
      if (a.kind === "quota" && a.ok && a.windows?.length) {
        const extra = prefs.barShowAllLimits && a.windows.length > 1 ? 48 * Math.min(2, a.windows.length - 1) : 0;
        return sum + 58 + extra;
      }
      return sum + 68;
    }, 0);
    const width = Math.max(240, Math.min(760, chipsW + Math.max(0, accounts.length - 1) * 16 + 78));
    return { width, height: 40 };
  }

  // nano-v
  let colH = 0;
  accounts.forEach((a, idx) => {
    const hasBars = a.kind === "quota" && a.ok && a.windows?.length > 0;
    colH += (hasBars ? 98 : 54) + (idx > 0 ? 18 : 0);
  });
  const height = Math.max(168, Math.min(580, 74 + colH));
  return { width: 98, height };
}

export function openFloatingView(mode) {
  const prevId = shared(WINDOW_ID_SHARED);
  if (prevId) {
    try { closeOverlay(prevId); } catch {}
  }

  const dims = computeWindowDims(mode);

  const id = openOverlay({
    mod: MOD_NAME,
    kind: "window",
    key: WINDOW_KEY,
    keep: true,
    frame: "none",
    width: dims.width,
    height: dims.height,
    props: { windowMode: mode },
  });
  setShared(WINDOW_ID_SHARED, id);
  return id;
}

export function closeFloatingWindow(overlayId) {
  const id = overlayId || shared(WINDOW_ID_SHARED);
  if (id) {
    try { closeOverlay(id); } catch {}
  }
  setShared(WINDOW_ID_SHARED, null);
}

// One-time connect command: run in a terminal, it registers the collector in agy's settings.json.
// (The bare script path is not copyable on its own: pasted into a shell it used to wait on stdin forever.)
export function agyStatuslineCommand() {
  return `/bin/sh ${shellQuote(helperPath("agy-statusline.sh"))} --install`;
}

export function copyWithToast(cx, text, title, body) {
  cx.write_to_clipboard(text);
  notify({ title, body, level: "info", timeout: 3500 });
}

export function getHelpfulPaths() {
  return {
    agyStatusline: agyStatuslineCommand(),
    snapshot: snapshotPath(),
    config: configPath(),
  };
}
