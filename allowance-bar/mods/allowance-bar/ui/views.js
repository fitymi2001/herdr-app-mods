// All Allowance Bar UI surfaces: Status Strip, Dropdown, Usage Details, Compact, Nano, Vertical Nano, Settings.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Popover } from "gpui-base";
import {
  ICON,
  PROVIDER_META,
  palette,
  severityTextColor,
  providerBadge,
  statusDot,
  severityGlyph,
  meterBar,
  verticalMeterBar,
  softPill,
  circleIconBtn,
  viewSwitcherPill,
} from "./tokens.js";
import { formatClock, formatAge, formatTokens } from "../lib/pace.js";
import { getHelpfulPaths } from "../lib/actions.js";

const stopProp = (_e, cx) => cx.stop_propagation();

function shortAccountName(acct) {
  if (acct.alias) return acct.alias;
  if (acct.email) return acct.email.split("@")[0];
  if (acct.providerId === "agy") return "agy";
  return acct.providerName.toLowerCase();
}

// ============================================================================
// 1. STATUS BAR TRIGGER STRIP (sits in the 28px bottom status bar)
// ============================================================================
function statusAccountChip(acct, prefs, p, t) {
  const tight = acct.tightest;
  const sev = tight?.severity ?? "none";

  // Quota provider with live data
  if (acct.kind === "quota" && acct.ok && acct.windows?.length > 0) {
    const primary = acct.windows[0];
    const rest = acct.windows.slice(1);
    const primaryColor = severityTextColor(primary.severity, p, t);
    const glyph = severityGlyph(sev, p, 11);

    return h_flex()
      .gap(4)
      .items_center()
      .flex_none()
      .opacity(acct.isStale ? 0.55 : 1)
      .child(statusDot(acct.providerId, sev, p, 6.5))
      .child(div().font_semibold().text_color(t.foreground).child(acct.shortCode))
      .child(
        div()
          .font_medium()
          .text_color(primaryColor)
          .child(`${primary.displayText}${primary.arrow}`),
      )
      .when(prefs.barShowAllLimits && rest.length > 0, (el) => {
        const secondaryParts = rest.slice(0, 2).map((w) => `${w.displayText}${w.arrow}`).join(", ");
        const worstRest = rest.reduce(
          (acc, w) => (w.severity === "critical" ? "critical" : w.severity === "warn" && acc !== "critical" ? "warn" : acc),
          "normal",
        );
        const restColor = worstRest === "normal" ? t.muted : severityTextColor(worstRest, p, t);
        return el.child(div().text_size(11).text_color(restColor).child(`(${secondaryParts})`));
      })
      .when(Boolean(glyph), (el) => el.child(glyph));
  }

  // Antigravity passive statusline not wired yet, but active in Herdr
  if (acct.providerId === "agy" && acct.needsStatusline) {
    const hint = acct.activeCount > 0 ? `${acct.activeCount} live` : "setup";
    return h_flex()
      .gap(4)
      .items_center()
      .flex_none()
      .child(statusDot("agy", "normal", p, 6.5))
      .child(div().font_semibold().text_color(t.foreground).child(acct.shortCode))
      .child(div().text_size(11).text_color(t.dim).child(hint));
  }

  // OpenCode local spend
  if (acct.kind === "spend" && acct.ok) {
    return h_flex()
      .gap(4)
      .items_center()
      .flex_none()
      .child(statusDot(acct.providerId, "normal", p, 6.5))
      .child(div().font_semibold().text_color(t.foreground).child(acct.shortCode))
      .child(div().text_size(11).text_color(t.muted).child(formatTokens(acct.todayTokens)));
  }

  // Loading / fallback
  return h_flex()
    .gap(4)
    .items_center()
    .flex_none()
    .opacity(0.6)
    .child(statusDot(acct.providerId, "normal", p, 6.5))
    .child(div().font_semibold().text_color(t.muted).child(acct.shortCode))
    .child(div().text_size(11).text_color(t.dim).child(acct.error ? "!" : "…"));
}

export function renderStatusBar({ model, prefs, open, settingsOpen, actions }, t) {
  const p = palette(t);
  const visibleAccounts = model.groups.flatMap((g) => g.accounts);

  const triggerInner = h_flex()
    .id("ab-bar-trigger")
    .h(22)
    .px(8)
    .gap(8)
    .rounded(6)
    .items_center()
    .flex_none()
    .cursor_pointer()
    .bg(open ? p.pillActive : "#00000000")
    .hover((s) => s.bg(p.pillHover))
    .tooltip("Allowance Bar · Click to inspect AI quotas & switch views");

  if (visibleAccounts.length === 0) {
    triggerInner
      .child(svg(ICON("refresh")).size(12).text_color(t.muted).when(model.refreshing, (e) => e.spin(900)))
      .child(div().text_size(11.5).text_color(t.muted).child(model.refreshing ? "Checking quotas…" : "Allowance"));
  } else {
    visibleAccounts.forEach((acct, idx) => {
      if (idx > 0) triggerInner.child(div().text_size(10).text_color(t.dim).child("·"));
      triggerInner.child(statusAccountChip(acct, prefs, p, t));
    });
    if (model.refreshing) {
      triggerInner.child(svg(ICON("refresh")).size(11).text_color(t.dim).spin(900));
    }
  }

  const popoverContent = settingsOpen
    ? renderSettingsCard({ model, prefs, actions, width: 416 }, p, t)
    : renderDropdownCard({ model, prefs, actions }, p, t);

  return h_flex()
    .id("root")
    .size_full()
    .px(10)
    .items_center()
    .justify_end()
    .bg(t.chrome)
    .border_t(1)
    .border_color(t.border)
    .text_size(11.6)
    .text_color(t.muted)
    .child(
      Popover.new("ab-popover")
        .anchor("bottom_right")
        .open(open)
        .on_open_change((nextOpen, cx) => actions.setOpen(nextOpen, cx))
        .trigger(triggerInner)
        .content(popoverContent),
    );
}

// ============================================================================
// 2. SHARED PROVIDER MODULE CARD (used in Dropdown & Usage Details)
// ============================================================================
function renderMeterBlock(w, width, compactThreeCol, p, t) {
  const numColor = severityTextColor(w.severity, p, t);
  const glyph = severityGlyph(w.severity, p, 12);
  const resetText = [w.countdown, w.arrow].filter(Boolean).join(" ");

  if (compactThreeCol) {
    return v_flex()
      .w(width)
      .gap(3)
      .flex_none()
      .child(
        h_flex()
          .w_full()
          .items_center()
          .justify_between()
          .child(div().text_size(11.5).font_semibold().text_color(t.foreground).truncate().child(w.short))
          .child(
            h_flex()
              .gap(3)
              .items_center()
              .flex_none()
              .child(div().text_size(11.5).font_semibold().text_color(numColor).child(w.displayText))
              .when(Boolean(glyph), (el) => el.child(glyph)),
          ),
      )
      .child(meterBar({ width, fill: w.fill, tick: w.tick, severity: w.severity, tooltip: w.paceTooltip }, p, t))
      .child(div().text_size(10.5).text_color(t.dim).child(resetText || " "));
  }

  return v_flex()
    .w(width)
    .gap(3)
    .flex_none()
    .child(
      h_flex()
        .w_full()
        .items_center()
        .justify_between()
        .gap(6)
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .min_w(0)
            .child(div().text_size(12).font_semibold().text_color(t.foreground).child(w.short))
            .when(Boolean(resetText), (el) =>
              el.child(div().text_size(11).text_color(t.dim).truncate().child(resetText)),
            ),
        )
        .child(
          h_flex()
            .gap(4)
            .items_center()
            .flex_none()
            .child(div().text_size(12).font_semibold().text_color(numColor).child(w.displayText))
            .when(Boolean(glyph), (el) => el.child(glyph)),
        ),
    )
    .child(meterBar({ width, fill: w.fill, tick: w.tick, severity: w.severity, tooltip: w.paceTooltip }, p, t));
}

function renderAccountBlock(acct, innerWidth, actions, p, t, showDividerAbove = false, showLaunchPerAccount = false) {
  const paths = getHelpfulPaths();
  const block = v_flex()
    .w_full()
    .gap(7)
    .opacity(acct.isStale ? 0.62 : 1)
    .when(showDividerAbove, (el) => el.pt(9).border_t(1).border_color(p.hairline));

  // Account header row: avoid redundant "Antigravity" under "Antigravity" card header
  const displayLabel =
    acct.label === acct.providerName
      ? acct.needsStatusline
        ? "Local CLI"
        : "Default account"
      : acct.label;

  const header = h_flex()
    .w_full()
    .items_center()
    .justify_between()
    .gap(8)
    .child(
      h_flex()
        .gap(7)
        .items_center()
        .min_w(0)
        .child(div().text_size(12.2).font_semibold().text_color(t.foreground).truncate().child(displayLabel))
        .when(Boolean(acct.plan), (el) =>
          el.child(softPill(acct.plan, { bg: p.pillBg, fg: t.muted })),
        ),
    );

  const rightCluster = h_flex().gap(5).items_center().flex_none();

  if (acct.recommendation?.rank === 1) {
    rightCluster.child(
      softPill("Best now", {
        bg: p.bestBg,
        fg: p.bestFg,
        icon: svg(ICON("bolt")).size(10).text_color(p.bestFg),
        tooltip: acct.recommendation.reason,
      }),
    );
  } else if (acct.resetCredits > 0) {
    rightCluster.child(
      softPill(`${acct.resetCredits} resets`, {
        bg: p.pillBg,
        fg: t.dim,
        tooltip: `${acct.resetCredits} free monthly rate-limit resets available`,
      }),
    );
  }

  if (showLaunchPerAccount) {
    rightCluster.child(
      div()
        .id(`ab-launch-${acct.key}`)
        .h(19)
        .px(6)
        .rounded(9.5)
        .bg(p.pillBg)
        .flex()
        .items_center()
        .gap(3)
        .text_size(10.5)
        .text_color(t.muted)
        .cursor_pointer()
        .hover((s) => s.bg(p.pillHover).text_color(t.foreground))
        .tooltip(`Open new ${acct.providerName} tab (${acct.label})`)
        .on_mouse_down("left", stopProp)
        .on_click((_e, cx) => {
          cx.stop_propagation();
          actions.launch(acct, cx);
        })
        .child(svg(ICON("plus")).size(10))
        .child("Tab"),
    );
  }

  header.child(rightCluster);
  block.child(header);

  // Body by account state
  if (acct.kind === "quota" && acct.ok && acct.windows?.length > 0) {
    const wins = acct.windows.slice(0, 6);
    // Split into rows: 3-column if exactly 3, else chunks of 2
    const rows = wins.length === 3 ? [wins] : [];
    if (rows.length === 0) {
      for (let i = 0; i < wins.length; i += 2) rows.push(wins.slice(i, i + 2));
    }

    for (const row of rows) {
      const cols = row.length;
      const gap = cols === 3 ? 10 : 14;
      const colW = Math.floor((innerWidth - gap * (cols - 1)) / cols);
      block.child(
        h_flex()
          .w_full()
          .gap(gap)
          .items_start()
          .children(row.map((w) => renderMeterBlock(w, colW, cols === 3, p, t))),
      );
    }

    if (acct.extraSpend) {
      block.child(
        div()
          .text_size(10.5)
          .text_color(t.dim)
          .child(`Extra usage: $${acct.extraSpend.usedUsd.toFixed(2)} / $${acct.extraSpend.limitUsd.toFixed(2)}`),
      );
    }
  } else if (acct.providerId === "agy" && acct.needsStatusline) {
    block.child(
      h_flex()
        .w_full()
        .px(9)
        .py(7)
        .rounded(8)
        .bg(p.pillBg)
        .items_center()
        .justify_between()
        .gap(8)
        .child(
          v_flex()
            .flex_1()
            .min_w(0)
            .gap(2)
            .child(div().text_size(11).font_medium().text_color(t.muted).child("Passive quota via agy /statusline"))
            .child(div().text_size(10).text_color(t.dim).child("Zero agy -p calls · Safe read-only cache")),
        )
        .child(
          softPill("Copy hook", {
            id: `ab-copy-agy-${acct.key}`,
            bg: p.pillActive,
            fg: t.foreground,
            icon: svg(ICON("copy")).size(10).text_color(t.foreground),
            tooltip: "Copy the one-time connect command, then paste it into a terminal",
            onClick: (_e, cx) =>
              actions.copy(cx, paths.agyStatusline, "Copied agy connect command", "Paste it into a terminal (not into agy) and press Enter"),
          }),
        ),
    );
  } else if (acct.kind === "spend" && acct.ok) {
    block.child(
      h_flex()
        .w_full()
        .gap(12)
        .child(
          h_flex()
            .flex_1()
            .px(9)
            .py(6)
            .rounded(8)
            .bg(p.pillBg)
            .justify_between()
            .items_center()
            .child(div().text_size(11).text_color(t.dim).child("Today"))
            .child(div().text_size(12).font_semibold().text_color(t.foreground).child(`${formatTokens(acct.todayTokens)} tok`)),
        )
        .child(
          h_flex()
            .flex_1()
            .px(9)
            .py(6)
            .rounded(8)
            .bg(p.pillBg)
            .justify_between()
            .items_center()
            .child(div().text_size(11).text_color(t.dim).child("7 days"))
            .child(div().text_size(12).font_semibold().text_color(t.foreground).child(`${formatTokens(acct.weekTokens)} tok`)),
        ),
    );
  } else {
    block.child(
      div()
        .text_size(11)
        .text_color(t.dim)
        .child(acct.error || "Waiting for first reading…"),
    );
  }

  if (acct.staleError) {
    block.child(
      div()
        .text_size(10)
        .text_color(t.dim)
        .child(`Cached (${formatAge(acct.dataAt, Date.now())}) · ${acct.staleError}`),
    );
  }

  return block;
}

function renderProviderCard(group, cardWidth, actions, p, t, idPrefix = "card") {
  const innerWidth = cardWidth - 24; // p(12) on left & right
  const firstAcct = group.accounts[0];
  const multi = group.accounts.length > 1;

  const card = v_flex()
    .w(cardWidth)
    .p(12)
    .gap(10)
    .rounded(12)
    .bg(p.cardBg)
    .border(1)
    .border_color(p.cardBorder)
    .flex_none();

  // Provider Header: Badge + Name + active Herdr tabs pill + Launch button
  const headerRight = h_flex().gap(6).items_center().flex_none();

  if (group.activeTabs.length > 0) {
    const firstTab = group.activeTabs.find((x) => !x.focused) ?? group.activeTabs[0];
    const label = `${group.activeTabs.length} ${group.activeTabs.length === 1 ? "tab" : "tabs"}`;
    headerRight.child(
      softPill(label, {
        id: `${idPrefix}-tabs-${group.providerId}`,
        bg: p.pillBg,
        fg: t.muted,
        icon: div().size(6).rounded(3).bg(p.activeDot),
        tooltip: `Active in Herdr: ${group.activeTabs.map((x) => x.title).join(", ")} (click to focus)`,
        onClick: (_e, cx) => actions.focusTab(firstTab, cx),
      }),
    );
  }

  if (!multi && firstAcct) {
    headerRight.child(
      div()
        .id(`${idPrefix}-new-${group.providerId}`)
        .h(20)
        .px(7)
        .rounded(10)
        .bg(p.pillBg)
        .flex()
        .items_center()
        .gap(3)
        .text_size(10.5)
        .font_medium()
        .text_color(t.muted)
        .cursor_pointer()
        .hover((s) => s.bg(p.pillHover).text_color(t.foreground))
        .tooltip(`Launch new ${group.providerName} tab in current space`)
        .on_mouse_down("left", stopProp)
        .on_click((_e, cx) => {
          cx.stop_propagation();
          actions.launch(firstAcct, cx);
        })
        .child(svg(ICON("plus")).size(10.5))
        .child("Tab"),
    );
  }

  card.child(
    h_flex()
      .w_full()
      .items_center()
      .justify_between()
      .child(
        h_flex()
          .gap(8)
          .items_center()
          .child(providerBadge(group.providerId, null, 22))
          .child(div().text_size(13.5).font_semibold().text_color(t.foreground).child(group.providerName)),
      )
      .child(headerRight),
  );

  // Account blocks
  group.accounts.forEach((acct, i) => {
    card.child(renderAccountBlock(acct, innerWidth, actions, p, t, i > 0, multi));
  });

  return card;
}

// ============================================================================
// 3. DROPDOWN POPOVER CARD (Allowance Bar main dropdown look)
// ============================================================================
function renderDropdownCard({ model, prefs, actions }, p, t) {
  const cardWidth = 392; // 416 - 24 padding
  const rec = model.recommended;
  const recAcct = rec ? model.accounts.find((a) => a.key === rec.accountKey) : null;

  const list = v_flex().w_full().gap(10);
  if (model.groups.length === 0) {
    list.child(
      div()
        .p(14)
        .rounded(12)
        .bg(p.cardBg)
        .border(1)
        .border_color(p.cardBorder)
        .text_size(12)
        .text_color(t.muted)
        .child(model.refreshing ? "Reading local AI quotas…" : "No providers enabled. Open Settings to configure."),
    );
  } else {
    for (const g of model.groups) {
      list.child(renderProviderCard(g, cardWidth, actions, p, t, "dd"));
    }
  }

  const countLabel = prefs.countDirection === "remaining" ? "% Left" : "% Used";

  const needsScroll = model.groups.length > 4 || model.accounts.length > 5;

  return v_flex()
    .id("ab-dropdown")
    .w(416)
    .p(12)
    .gap(10)
    .rounded(14)
    .bg(p.shellBg)
    .border(1)
    .border_color(p.cardBorder)
    .shadow_lg()
    .text_color(t.foreground)
    .when(Boolean(rec && recAcct && model.ranked.length >= 2), (el) =>
      el.child(
        h_flex()
          .w_full()
          .px(10)
          .py(7)
          .rounded(10)
          .bg(p.bestBg)
          .items_center()
          .justify_between()
          .gap(8)
          .child(
            h_flex()
              .gap(6)
              .items_center()
              .min_w(0)
              .child(svg(ICON("bolt")).size(12).flex_none().text_color(p.bestFg))
              .child(
                div()
                  .text_size(11.5)
                  .font_medium()
                  .text_color(p.bestFg)
                  .truncate()
                  .child(`Best now: ${recAcct.providerName} · ${rec.reason}`),
              ),
          )
          .child(
            softPill("Launch", {
              id: "ab-dd-best-launch",
              bg: p.pillActive,
              fg: t.foreground,
              icon: svg(ICON("plus")).size(10).text_color(t.foreground),
              onClick: (_e, cx) => actions.launch(recAcct, cx),
            }),
          ),
      ),
    )
    .child(
      needsScroll
        ? v_flex().id("ab-dd-scroll").h(480).overflow_y_scrollbar().child(list)
        : list,
    )
    .child(
      h_flex()
        .w_full()
        .pt(2)
        .items_center()
        .justify_between()
        .gap(8)
        .child(
          v_flex()
            .gap(1)
            .flex_none()
            .child(div().text_size(9.5).text_color(t.dim).child("Updated"))
            .child(div().text_size(11.5).font_medium().text_color(t.muted).child(formatClock(model.updatedAt))),
        )
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .flex_none()
            .child(
              softPill(countLabel, {
                id: "ab-dd-dir",
                bg: p.pillBg,
                fg: t.muted,
                tooltip: "Toggle between % Used and % Remaining",
                onClick: () => actions.toggleCountDirection(),
              }),
            )
            .child(
              circleIconBtn(
                {
                  id: "ab-dd-refresh",
                  icon: "refresh",
                  label: model.refreshing ? "Refreshing…" : "Refresh now",
                  spin: model.refreshing,
                  onClick: (_e, cx) => actions.refresh(true, cx),
                },
                p,
                t,
              ),
            )
            .child(viewSwitcherPill(null, (m, cx) => actions.openFloating(m, cx), p, t, "dd-sw"))
            .child(
              circleIconBtn(
                {
                  id: "ab-dd-settings",
                  icon: "settings",
                  label: "Settings",
                  onClick: (_e, cx) => actions.setSettingsOpen(true, cx),
                },
                p,
                t,
              ),
            ),
        ),
    );
}

// ============================================================================
// 4. USAGE DETAILS FLOATING WINDOW (Allowance Bar 2-column grid)
// ============================================================================
export function renderDetailsWindow({ model, prefs, actions, overlayId }, t) {
  const p = palette(t);
  const cardWidth = 370; // 780 - 28 padding - 12 gap => 370 each
  const pairs = [];
  for (let i = 0; i < model.groups.length; i += 2) {
    pairs.push(model.groups.slice(i, i + 2));
  }
  const countLabel = prefs.countDirection === "remaining" ? "% Left" : "% Used";

  return v_flex()
    .id("root")
    .size_full()
    .p(14)
    .gap(12)
    .rounded(14)
    .bg(p.shellBg)
    .border(1)
    .border_color(p.cardBorder)
    .shadow_lg()
    .text_color(t.foreground)
    // Header / Drag bar
    .child(
      h_flex()
        .w_full()
        .items_center()
        .justify_between()
        .gap(10)
        .child(
          v_flex()
            .gap(1)
            .child(div().text_size(14).font_semibold().text_color(t.foreground).child("Usage Details"))
            .child(
              div()
                .text_size(11)
                .text_color(t.dim)
                .child(`Updated ${formatClock(model.updatedAt)} · Drag bar to move`),
            ),
        )
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .child(
              softPill(countLabel, {
                id: "ab-det-dir",
                bg: p.pillBg,
                fg: t.muted,
                tooltip: "Toggle between % Used and % Remaining",
                onClick: () => actions.toggleCountDirection(),
              }),
            )
            .child(
              circleIconBtn(
                {
                  id: "ab-det-refresh",
                  icon: "refresh",
                  label: "Refresh now",
                  spin: model.refreshing,
                  onClick: (_e, cx) => actions.refresh(true, cx),
                },
                p,
                t,
              ),
            )
            .child(viewSwitcherPill("details", (m, cx) => actions.openFloating(m, cx), p, t, "det-sw"))
            .child(
              circleIconBtn(
                {
                  id: "ab-det-close",
                  icon: "close",
                  label: "Close window",
                  onClick: () => actions.closeWindow(overlayId),
                },
                p,
                t,
              ),
            ),
        ),
    )
    // 2-column provider grid
    .child(
      v_flex()
        .id("ab-det-grid")
        .flex_1()
        .min_h(0)
        .gap(12)
        .overflow_y_scrollbar()
        .children(
          pairs.map((pair, ri) =>
            h_flex()
              .id(`ab-det-row-${ri}`)
              .w_full()
              .gap(12)
              .items_start()
              .children(pair.map((g) => renderProviderCard(g, cardWidth, actions, p, t, "det"))),
          ),
        ),
    );
}

// ============================================================================
// 5. COMPACT FLOATING WINDOW (Allowance Bar 1-row-per-limit table)
// ============================================================================
export function renderCompactWindow({ model, prefs, actions, overlayId }, t) {
  const p = palette(t);
  const visibleAccounts = model.groups.flatMap((g) => g.accounts);

  const accountSection = (acct, idx) => {
    const shortName = shortAccountName(acct);
    const subTag = acct.recommendation?.rank
      ? `#${acct.recommendation.rank}`
      : acct.activeCount > 0
        ? `● ${acct.activeCount}`
        : acct.plan ?? "";

    const rows = [];
    if (acct.kind === "quota" && acct.ok && acct.windows?.length > 0) {
      acct.windows.forEach((w, wi) => {
        const numColor = severityTextColor(w.severity, p, t);
        const glyph = severityGlyph(w.severity, p, 11);
        rows.push(
          h_flex()
            .id(`ab-cmp-${acct.key}-${w.id}`)
            .w_full()
            .h(22)
            .gap(8)
            .items_center()
            .child(
              h_flex()
                .w(94)
                .gap(7)
                .items_center()
                .flex_none()
                .when(wi === 0, (el) =>
                  el
                    .child(providerBadge(acct.providerId, acct.shortCode, 19))
                    .child(div().text_size(12).font_semibold().text_color(t.foreground).truncate().child(shortName)),
                )
                .when(wi === 1, (el) =>
                  el.pl(26).child(div().text_size(11).font_medium().text_color(t.dim).child(subTag)),
                ),
            )
            .child(div().w(44).flex_none().text_size(11.5).font_semibold().text_color(t.foreground).truncate().child(w.short))
            .child(meterBar({ width: 112, fill: w.fill, tick: w.tick, severity: w.severity, tooltip: w.paceTooltip }, p, t))
            .child(
              h_flex()
                .w(54)
                .gap(3)
                .items_center()
                .justify_end()
                .flex_none()
                .child(div().text_size(12).font_semibold().text_color(numColor).child(w.displayText))
                .when(Boolean(glyph), (el) => el.child(glyph)),
            )
            .child(div().w(14).flex_none().flex().justify_center().text_size(11).text_color(t.dim).child(w.arrow || " "))
            .child(div().flex_1().min_w(0).flex().justify_end().text_size(11).text_color(t.muted).child(w.countdown || "—")),
        );
      });
    } else {
      const statusText = acct.needsStatusline
        ? acct.activeCount > 0
          ? `${acct.activeCount} live tabs · hook /statusline`
          : "hook /statusline"
        : acct.kind === "spend" && acct.ok
          ? `${formatTokens(acct.todayTokens)} today · ${formatTokens(acct.weekTokens)} 7d`
          : acct.error || "—";
      rows.push(
        h_flex()
          .w_full()
          .h(24)
          .gap(8)
          .items_center()
          .child(
            h_flex()
              .w(94)
              .gap(7)
              .items_center()
              .flex_none()
              .child(providerBadge(acct.providerId, acct.shortCode, 19))
              .child(div().text_size(12).font_semibold().text_color(t.foreground).truncate().child(shortName)),
          )
          .child(div().flex_1().min_w(0).text_size(11).text_color(t.dim).truncate().child(statusText)),
      );
    }

    return v_flex()
      .w_full()
      .gap(4)
      .opacity(acct.isStale ? 0.6 : 1)
      .when(idx > 0, (el) => el.pt(7).border_t(1).border_color(p.hairline))
      .children(rows);
  };

  return v_flex()
    .id("root")
    .size_full()
    .p(12)
    .gap(8)
    .rounded(14)
    .bg(p.shellBg)
    .border(1)
    .border_color(p.cardBorder)
    .shadow_lg()
    .text_color(t.foreground)
    .child(
      h_flex()
        .w_full()
        .items_center()
        .justify_between()
        .pb(4)
        .border_b(1)
        .border_color(p.hairline)
        .child(div().text_size(11.5).font_semibold().text_color(t.muted).child(`Compact · ${formatClock(model.updatedAt)}`))
        .child(
          h_flex()
            .gap(5)
            .items_center()
            .child(
              circleIconBtn(
                { id: "ab-cmp-refresh", icon: "refresh", label: "Refresh", size: 22, iconSize: 11.5, spin: model.refreshing, onClick: (_e, cx) => actions.refresh(true, cx) },
                p,
                t,
              ),
            )
            .child(viewSwitcherPill("compact", (m, cx) => actions.openFloating(m, cx), p, t, "cmp-sw"))
            .child(
              circleIconBtn(
                { id: "ab-cmp-close", icon: "close", label: "Close", size: 22, iconSize: 11.5, onClick: () => actions.closeWindow(overlayId) },
                p,
                t,
              ),
            ),
        ),
    )
    .child(
      v_flex()
        .id("ab-cmp-list")
        .flex_1()
        .min_h(0)
        .gap(7)
        .overflow_y_scrollbar()
        .children(visibleAccounts.map(accountSection)),
    );
}

// ============================================================================
// 6. NANO CAPSULE FLOATING WINDOW (Allowance Bar slim pill)
// ============================================================================
export function renderNanoWindow({ model, prefs, actions, overlayId }, t) {
  const p = palette(t);
  const visibleAccounts = model.groups.flatMap((g) => g.accounts);

  const capsule = h_flex()
    .id("root")
    .size_full()
    .px(12)
    .gap(9)
    .rounded(22)
    .bg(p.shellBg)
    .border(1)
    .border_color(p.cardBorder)
    .shadow_lg()
    .items_center()
    .text_size(12)
    .text_color(t.foreground);

  const items = h_flex().flex_1().min_w(0).gap(9).items_center().overflow_hidden();
  visibleAccounts.forEach((acct, idx) => {
    if (idx > 0) items.child(div().text_size(10).text_color(t.dim).child("·"));
    items.child(statusAccountChip(acct, prefs, p, t));
  });

  return capsule
    .child(items)
    .child(
      circleIconBtn(
        { id: "ab-nano-det", icon: "view-details", label: "Switch to Usage Details", size: 22, iconSize: 11.5, onClick: (_e, cx) => actions.openFloating("details", cx) },
        p,
        t,
      ),
    )
    .child(
      circleIconBtn(
        { id: "ab-nano-close", icon: "close", label: "Close capsule", size: 22, iconSize: 11.5, onClick: () => actions.closeWindow(overlayId) },
        p,
        t,
      ),
    );
}

// ============================================================================
// 7. VERTICAL NANO FLOATING WINDOW (Allowance Bar vertical meters pill)
// ============================================================================
export function renderVerticalNanoWindow({ model, actions, overlayId }, t) {
  const p = palette(t);
  const visibleAccounts = model.groups.flatMap((g) => g.accounts);

  const col = v_flex()
    .id("ab-nv-list")
    .flex_1()
    .min_h(0)
    .gap(8)
    .items_center()
    .overflow_y_scrollbar();

  visibleAccounts.forEach((acct, idx) => {
    const tight = acct.tightest;
    const sev = tight?.severity ?? "none";
    const numColor = severityTextColor(sev, p, t);
    const glyph = severityGlyph(sev, p, 10.5);

    const block = v_flex()
      .w_full()
      .gap(5)
      .items_center()
      .opacity(acct.isStale ? 0.6 : 1)
      .when(idx > 0, (el) => el.pt(8).border_t(1).border_color(p.hairline))
      .child(
        h_flex()
          .gap(4)
          .items_center()
          .child(statusDot(acct.providerId, sev, p, 6.5))
          .child(div().text_size(11.5).font_semibold().text_color(t.foreground).child(acct.shortCode)),
      );

    if (acct.kind === "quota" && acct.ok && acct.windows?.length > 0) {
      const wins = acct.windows.slice(0, 3);
      block
        .child(
          h_flex()
            .gap(4)
            .items_center()
            .justify_center()
            .children(
              wins.map((w) =>
                verticalMeterBar(
                  { height: 34, fill: w.fill, tick: w.tick, severity: w.severity, tooltip: `${w.short}: ${w.displayText} ${w.arrow} (${w.countdown})` },
                  p,
                  t,
                ),
              ),
            ),
        )
        .child(
          h_flex()
            .gap(2)
            .items_center()
            .child(div().text_size(11).font_semibold().text_color(numColor).child(`${tight.displayText}${tight.arrow}`))
            .when(Boolean(glyph), (el) => el.child(glyph)),
        )
        .when(Boolean(acct.recommendation?.rank), (el) =>
          el.child(div().text_size(9.5).text_color(t.dim).child(`#${acct.recommendation.rank}`)),
        );
    } else {
      const short = acct.needsStatusline
        ? `${acct.activeCount} live`
        : acct.kind === "spend" && acct.ok
          ? formatTokens(acct.todayTokens)
          : "—";
      block.child(div().text_size(10.5).text_color(t.dim).child(short));
    }

    col.child(block);
  });

  return v_flex()
    .id("root")
    .size_full()
    .py(10)
    .px(8)
    .gap(8)
    .rounded(18)
    .bg(p.shellBg)
    .border(1)
    .border_color(p.cardBorder)
    .shadow_lg()
    .items_center()
    .text_color(t.foreground)
    .child(col)
    .child(
      h_flex()
        .gap(5)
        .pt(6)
        .border_t(1)
        .border_color(p.hairline)
        .items_center()
        .justify_center()
        .child(
          circleIconBtn(
            { id: "ab-nv-det", icon: "view-details", label: "Usage Details", size: 22, iconSize: 11, onClick: (_e, cx) => actions.openFloating("details", cx) },
            p,
            t,
          ),
        )
        .child(
          circleIconBtn(
            { id: "ab-nv-close", icon: "close", label: "Close", size: 22, iconSize: 11, onClick: () => actions.closeWindow(overlayId) },
            p,
            t,
          ),
        ),
    );
}

// ============================================================================
// 8. IN-PLACE SETTINGS CARD
// ============================================================================
function settingToggleRow({ id, label, desc, checked, onClick }, p, t) {
  return h_flex()
    .id(id)
    .w_full()
    .px(10)
    .py(8)
    .rounded(9)
    .bg(p.cardBg)
    .border(1)
    .border_color(p.hairline)
    .items_center()
    .justify_between()
    .gap(10)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_mouse_down("left", stopProp)
    .on_click((_e, cx) => {
      cx.stop_propagation();
      onClick(cx);
    })
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .gap(2)
        .child(div().text_size(12).font_medium().text_color(t.foreground).child(label))
        .when(Boolean(desc), (el) => el.child(div().text_size(10.5).text_color(t.dim).child(desc))),
    )
    .child(
      div()
        .w(34)
        .h(18)
        .rounded(9)
        .flex_none()
        .p(2)
        .bg(checked ? "#14b89a" : p.trackBg)
        .flex()
        .items_center()
        .when(checked, (el) => el.justify_end())
        .child(div().size(14).rounded(7).bg("#ffffff")),
    );
}

function renderSettingsCard({ prefs, actions, width = 416 }, p, t) {
  const paths = getHelpfulPaths();
  const providerList = [
    { id: "codex", name: "Codex (app-server JSON-RPC)" },
    { id: "claude", name: "Claude Code (CLI control_request)" },
    { id: "agy", name: "Antigravity (passive /statusline cache)" },
    { id: "opencode", name: "OpenCode (local SQLite spend)" },
  ];

  return v_flex()
    .id("ab-settings")
    .w(width)
    .p(12)
    .gap(10)
    .rounded(14)
    .bg(p.shellBg)
    .border(1)
    .border_color(p.cardBorder)
    .shadow_lg()
    .text_color(t.foreground)
    .child(
      h_flex()
        .w_full()
        .items_center()
        .justify_between()
        .child(
          h_flex()
            .gap(8)
            .items_center()
            .child(
              circleIconBtn(
                { id: "ab-set-back", icon: "back", label: "Back to quotas", size: 24, iconSize: 13, onClick: (_e, cx) => actions.setSettingsOpen(false, cx) },
                p,
                t,
              ),
            )
            .child(div().text_size(13).font_semibold().child("Allowance Bar Settings")),
        ),
    )
    .child(
      v_flex()
        .gap(6)
        .child(
          settingToggleRow(
            {
              id: "ab-opt-dir",
              label: "Count remaining instead of used",
              desc: prefs.countDirection === "remaining" ? "Showing % remaining" : "Showing % used (Allowance Bar default)",
              checked: prefs.countDirection === "remaining",
              onClick: () => actions.toggleCountDirection(),
            },
            p,
            t,
          ),
        )
        .child(
          settingToggleRow(
            {
              id: "ab-opt-all",
              label: "Show all limit windows in status bar",
              desc: "e.g. 0%→ (27%↘) instead of tightest limit only",
              checked: prefs.barShowAllLimits,
              onClick: () => actions.toggleBarShowAll(),
            },
            p,
            t,
          ),
        )
        .child(
          settingToggleRow(
            {
              id: "ab-opt-notif",
              label: "Low-quota toast notifications",
              desc: `Notify once per reset window at ${prefs.warnAt}% and ${prefs.critAt}%`,
              checked: prefs.notifyEnabled,
              onClick: () => actions.toggleNotify(),
            },
            p,
            t,
          ),
        ),
    )
    .child(div().pt(2).text_size(11).font_medium().text_color(t.dim).child("Providers"))
    .child(
      v_flex()
        .gap(5)
        .children(
          providerList.map((pr) =>
            settingToggleRow(
              {
                id: `ab-prov-${pr.id}`,
                label: pr.name,
                checked: !prefs.hiddenProviders?.[pr.id],
                onClick: (cx) => actions.toggleProvider(pr.id, cx),
              },
              p,
              t,
            ),
          ),
        ),
    )
    .child(div().pt(2).text_size(11).font_medium().text_color(t.dim).child("Agents & Multi-Account"))
    .child(
      h_flex()
        .w_full()
        .gap(6)
        .child(
          softPill("agy /statusline", {
            id: "ab-set-copy-agy",
            bg: p.pillBg,
            fg: t.foreground,
            icon: svg(ICON("copy")).size(10.5).text_color(t.muted),
            onClick: (_e, cx) =>
              actions.copy(cx, paths.agyStatusline, "Copied agy connect command", "Paste it into a terminal (not into agy) and press Enter"),
          }),
        )
        .child(
          softPill("snapshot.json", {
            id: "ab-set-copy-snap",
            bg: p.pillBg,
            fg: t.foreground,
            icon: svg(ICON("copy")).size(10.5).text_color(t.muted),
            onClick: (_e, cx) =>
              actions.copy(cx, paths.snapshot, "Copied snapshot path", "Read-only JSON for scripts & orchestrating agents"),
          }),
        )
        .child(
          softPill("config.json", {
            id: "ab-set-copy-cfg",
            bg: p.pillBg,
            fg: t.foreground,
            icon: svg(ICON("copy")).size(10.5).text_color(t.muted),
            onClick: (_e, cx) =>
              actions.copy(cx, paths.config, "Copied config path", "Add extra claudeAccounts / codexAccounts profiles here"),
          }),
        ),
    );
}
