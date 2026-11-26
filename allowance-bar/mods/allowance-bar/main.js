// Allowance Bar for Herdr App — multi-AI quota, pace tick & control tower mod.
import { View } from "gpui-kit";
import { checking, nextCommand, props, shared, theme, window } from "herdr";
import { STATE_KEY, loadPrefs, savePrefs, toggleProviderVisibility } from "./lib/config.js";
import { buildViewModel, refreshAll } from "./lib/providers.js";
import {
  launchAccountTab,
  focusTab,
  openFloatingView,
  closeFloatingWindow,
  copyWithToast,
} from "./lib/actions.js";
import {
  renderStatusBar,
  renderDetailsWindow,
  renderCompactWindow,
  renderNanoWindow,
  renderVerticalNanoWindow,
} from "./ui/views.js";

const CLOCK_TICK_MS = 60_000;

export default class AllowanceBar extends View {
  init(initialProps, cx) {
    this.open = false;
    this.settingsOpen = false;
    this.windowMode = initialProps?.windowMode ?? null;
    this.overlayId = initialProps?.overlay ?? null;
    this.pollPaused = false;
    this.lastPollAt = 0;

    if (checking()) return;

    // Only the status-bar instance drives background polling & palette commands;
    // floating windows share live data via shared(STATE_KEY).
    if (!this.windowMode) {
      this.startPolling(cx);
      this.listenCommands(cx);
      cx.spawn(async (cx) => {
        await refreshAll({ force: false });
        this.lastPollAt = Date.now();
        cx.notify();
      });
    } else {
      // Refresh countdowns every minute while a floating window is visible
      cx.timer.every(CLOCK_TICK_MS, (cx) => {
        if (window()?.visible === false) return;
        cx.notify();
      });
    }
  }

  startPolling(cx) {
    this.pollPaused = false;
    // 1-minute ticker: updates countdowns/pace ticks and triggers full provider refresh on pollIntervalMs
    cx.timer.every(CLOCK_TICK_MS, (cx) => {
      if (window()?.visible === false) {
        this.pollPaused = true;
        return;
      }
      const prefs = loadPrefs();
      const now = Date.now();
      if (now - this.lastPollAt >= prefs.pollIntervalMs) {
        this.lastPollAt = now;
        cx.spawn(async (cx) => {
          await refreshAll({ force: false });
          cx.notify();
        });
      }
      cx.notify();
    });
  }

  listenCommands(cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        const cmd = await nextCommand();
        if (cmd === "toggle") {
          this.open = !this.open;
          if (!this.open) this.settingsOpen = false;
          cx.notify();
        } else if (cmd === "details") {
          this.open = false;
          openFloatingView("details");
          cx.notify();
        } else if (cmd === "compact") {
          this.open = false;
          openFloatingView("compact");
          cx.notify();
        } else if (cmd === "nano") {
          this.open = false;
          openFloatingView("nano");
          cx.notify();
        } else if (cmd === "nano_v") {
          this.open = false;
          openFloatingView("nano-v");
          cx.notify();
        } else if (cmd === "settings") {
          this.open = true;
          this.settingsOpen = true;
          cx.notify();
        } else if (cmd === "close") {
          this.open = false;
          this.settingsOpen = false;
          closeFloatingWindow(null);
          cx.notify();
        } else if (cmd === "refresh") {
          this.lastPollAt = Date.now();
          cx.spawn(async (cx) => {
            await refreshAll({ force: true });
            cx.notify();
          });
        }
      }
    });
  }

  makeActions() {
    return {
      setOpen: (nextOpen, evCx) => {
        this.open = Boolean(nextOpen);
        if (!this.open) this.settingsOpen = false;
        evCx.notify();
      },
      setSettingsOpen: (nextOpen, evCx) => {
        this.settingsOpen = Boolean(nextOpen);
        evCx.notify();
      },
      refresh: (force, evCx) => {
        this.lastPollAt = Date.now();
        evCx.spawn(async (asyncCx) => {
          await refreshAll({ force });
          asyncCx.notify();
        });
      },
      launch: (acct, evCx) => {
        this.open = false;
        launchAccountTab(acct);
        evCx?.notify();
      },
      focusTab: (tabInfo, evCx) => {
        this.open = false;
        focusTab(tabInfo);
        evCx?.notify();
      },
      openFloating: (mode, evCx) => {
        this.open = false;
        this.settingsOpen = false;
        openFloatingView(mode);
        evCx?.notify();
      },
      closeWindow: (overlayId) => {
        closeFloatingWindow(overlayId);
      },
      toggleCountDirection: () => {
        const cur = loadPrefs().countDirection;
        savePrefs({ countDirection: cur === "remaining" ? "used" : "remaining" });
      },
      toggleBarShowAll: () => {
        const cur = loadPrefs().barShowAllLimits;
        savePrefs({ barShowAllLimits: !cur });
      },
      toggleNotify: () => {
        const cur = loadPrefs().notifyEnabled;
        savePrefs({ notifyEnabled: !cur });
      },
      toggleProvider: (pid, evCx) => {
        toggleProviderVisibility(pid);
        evCx.spawn(async (asyncCx) => {
          await refreshAll({ force: false });
          asyncCx.notify();
        });
      },
      copy: (evCx, text, title, body) => {
        copyWithToast(evCx, text, title, body);
      },
    };
  }

  render(cx) {
    const t = theme();
    const p = props() ?? {};
    const mode = p.windowMode ?? this.windowMode;
    const overlayId = p.overlay ?? this.overlayId;

    // Resume polling automatically when the window becomes visible again after hiding
    if (!mode && !checking() && this.pollPaused && window()?.visible === true) {
      this.pollPaused = false;
      const prefsNow = loadPrefs();
      if (Date.now() - this.lastPollAt >= prefsNow.pollIntervalMs) {
        this.lastPollAt = Date.now();
        cx.spawn(async (asyncCx) => {
          await refreshAll({ force: false });
          asyncCx.notify();
        });
      }
    }

    const prefs = loadPrefs();
    const rawState = shared(STATE_KEY) ?? {};
    const model = buildViewModel(rawState, prefs, Date.now());
    const actions = this.makeActions();

    if (mode === "details") {
      return renderDetailsWindow({ model, prefs, actions, overlayId }, t);
    }
    if (mode === "compact") {
      return renderCompactWindow({ model, prefs, actions, overlayId }, t);
    }
    if (mode === "nano") {
      return renderNanoWindow({ model, prefs, actions, overlayId }, t);
    }
    if (mode === "nano-v") {
      return renderVerticalNanoWindow({ model, actions, overlayId }, t);
    }

    return renderStatusBar(
      {
        model,
        prefs,
        open: this.open,
        settingsOpen: this.settingsOpen,
        actions,
      },
      t,
    );
  }
}
