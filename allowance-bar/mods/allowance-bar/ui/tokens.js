// Allowance Bar visual tokens and shared GPUI primitives.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { settings } from "herdr";
import { MOD_NAME } from "../lib/config.js";

export const ICON = (name) => `mods/${MOD_NAME}/icons/${name}.svg`;

export const PROVIDER_META = {
  codex: { name: "Codex", badge: "Cx", bg: "#14b89a", dot: "#14b89a", fg: "#ffffff" },
  claude: { name: "Claude", badge: "Cl", bg: "#d97742", dot: "#d97742", fg: "#ffffff" },
  agy: { name: "Antigravity", badge: "Ag", bg: "#3b82f6", dot: "#3b82f6", fg: "#ffffff" },
  opencode: { name: "OpenCode", badge: "Oc", bg: "#7c6af7", dot: "#7c6af7", fg: "#ffffff" },
};

export function palette(t) {
  const isDark = settings()?.dark !== false;
  return {
    dark: isDark,
    shellBg: t.popover,
    cardBg: t.surface,
    pillBg: isDark ? "#ffffff12" : "#0000000d",
    pillHover: isDark ? "#ffffff20" : "#00000018",
    pillActive: isDark ? "#ffffff28" : "#00000020",
    hairline: isDark ? "#ffffff14" : "#00000014",
    cardBorder: isDark ? "#ffffff1a" : "#00000018",
    trackBg: isDark ? "#ffffff1e" : "#00000018",
    normalFill: isDark ? "#e4e4e7" : "#27272a",
    warnColor: "#f59e0b",
    critColor: "#f04438",
    tickOutline: isDark ? "#111114" : "#ffffff",
    tickCore: isDark ? "#d4d4d8" : "#3f3f46",
    bestBg: isDark ? "#14b89a22" : "#14b89a1c",
    bestFg: isDark ? "#5eead4" : "#0f766e",
    activeDot: t.accent ?? "#60a5fa",
  };
}

export function severityColor(severity, p, t) {
  if (severity === "critical") return p.critColor;
  if (severity === "warn") return p.warnColor;
  if (severity === "none") return t.dim;
  return p.normalFill;
}

export function severityTextColor(severity, p, t) {
  if (severity === "critical") return p.critColor;
  if (severity === "warn") return p.warnColor;
  if (severity === "none") return t.dim;
  return t.foreground;
}

/**
 * Allowance Bar's signature colored rounded-square provider tile ("Cx", "Cl", "Ag", "Oc").
 */
export function providerBadge(providerId, codeOverride = null, size = 21) {
  const meta = PROVIDER_META[providerId] ?? { badge: "AI", bg: "#64748b", fg: "#ffffff" };
  const label = codeOverride || meta.badge;
  const fontSize = label.length >= 3 ? Math.max(8.5, size * 0.43) : Math.max(9.5, size * 0.5);
  return div()
    .size(size)
    .rounded(Math.round(size * 0.28))
    .bg(meta.bg)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .text_size(fontSize)
    .font_bold()
    .text_color(meta.fg)
    .child(label);
}

/**
 * Colored status dot (changes to red/amber when the account hits critical/warn,
 * matching Allowance Bar's Nano capsule).
 */
export function statusDot(providerId, severity, p, size = 7) {
  const meta = PROVIDER_META[providerId] ?? { dot: "#94a3b8" };
  const color =
    severity === "critical" ? p.critColor : severity === "warn" ? p.warnColor : meta.dot;
  return div().size(size).rounded(size / 2).bg(color).flex_none();
}

/**
 * Allowance Bar's warning triangle / critical octagon glyph beside percentages.
 */
export function severityGlyph(severity, p, size = 12) {
  if (severity === "critical") {
    return svg(ICON("crit")).size(size).flex_none().text_color(p.critColor);
  }
  if (severity === "warn") {
    return svg(ICON("warn")).size(size).flex_none().text_color(p.warnColor);
  }
  return null;
}

/**
 * Allowance Bar's signature horizontal progress bar with bordered vertical pace tick.
 */
export function meterBar({ width, fill, tick, severity, tooltip = null }, p, t) {
  const w = Math.max(36, Math.round(width));
  const fillPx = fill > 0 ? Math.min(w, Math.max(5, Math.round(w * fill))) : 0;
  const fillColor = severityColor(severity, p, t);
  const tickX = tick != null ? Math.max(0, Math.min(w - 5, Math.round(w * tick) - 2)) : null;

  return div()
    .relative()
    .w(w)
    .h(12)
    .flex_none()
    .flex()
    .items_center()
    .when(Boolean(tooltip), (el) => el.tooltip(tooltip))
    .child(
      div()
        .relative()
        .w(w)
        .h(6)
        .rounded(3)
        .bg(p.trackBg)
        .when(fillPx > 0, (tr) =>
          tr.child(div().absolute().left(0).top(0).h(6).w(fillPx).rounded(3).bg(fillColor)),
        ),
    )
    .when(tickX != null, (el) =>
      el.child(
        div()
          .absolute()
          .top(0)
          .left(tickX)
          .w(5)
          .h(12)
          .rounded(2.5)
          .bg(p.tickOutline)
          .flex()
          .items_center()
          .justify_center()
          .child(div().w(2.5).h(9).rounded(1.5).bg(p.tickCore)),
      ),
    );
}

/**
 * Allowance Bar's signature vertical progress bar with bordered horizontal pace tick
 * (for the Vertical Nano floating view).
 */
export function verticalMeterBar({ height = 36, fill, tick, severity, tooltip = null }, p, t) {
  const h = Math.max(24, Math.round(height));
  const fillPx = fill > 0 ? Math.min(h, Math.max(4, Math.round(h * fill))) : 0;
  const fillColor = severityColor(severity, p, t);
  const tickBottom = tick != null ? Math.max(0, Math.min(h - 5, Math.round(h * tick) - 2)) : null;

  return div()
    .relative()
    .w(14)
    .h(h)
    .flex_none()
    .flex()
    .justify_center()
    .when(Boolean(tooltip), (el) => el.tooltip(tooltip))
    .child(
      div()
        .relative()
        .w(6)
        .h(h)
        .rounded(3)
        .bg(p.trackBg)
        .when(fillPx > 0, (tr) =>
          tr.child(div().absolute().left(0).bottom(0).w(6).h(fillPx).rounded(3).bg(fillColor)),
        ),
    )
    .when(tickBottom != null, (el) =>
      el.child(
        div()
          .absolute()
          .bottom(tickBottom)
          .left(1)
          .w(12)
          .h(5)
          .rounded(2.5)
          .bg(p.tickOutline)
          .flex()
          .items_center()
          .justify_center()
          .child(div().w(9).h(2.5).rounded(1.5).bg(p.tickCore)),
      ),
    );
}

/**
 * Soft rounded pill badge ("Pro", "Max", "Free", "● 2 tabs", "Best").
 */
export function softPill(text, { bg, fg, icon = null, id = null, onClick = null, tooltip = null }) {
  return h_flex()
    .when(Boolean(id), (el) => el.id(id))
    .h(19)
    .px(7)
    .gap(4)
    .rounded(9.5)
    .bg(bg)
    .items_center()
    .flex_none()
    .text_size(10.5)
    .font_medium()
    .text_color(fg)
    .when(Boolean(tooltip), (el) => el.tooltip(tooltip))
    .when(Boolean(onClick), (el) =>
      el
        .cursor_pointer()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((e, cx) => {
          cx.stop_propagation();
          onClick(e, cx);
        }),
    )
    .when(Boolean(icon), (el) => el.child(icon))
    .child(text);
}

/**
 * Circular icon button matching Allowance Bar's bottom/top pill toolbars.
 */
export function circleIconBtn({ id, icon, label, active = false, spin = false, size = 26, iconSize = 13, onClick }, p, t) {
  return div()
    .id(id)
    .size(size)
    .rounded(size / 2)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .bg(active ? p.pillActive : p.pillBg)
    .text_color(active ? t.foreground : t.muted)
    .cursor_pointer()
    .hover((s) => s.bg(p.pillHover).text_color(t.foreground))
    .tooltip(label)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((e, cx) => {
      cx.stop_propagation();
      onClick(e, cx);
    })
    .child(svg(ICON(icon)).size(iconSize).when(spin, (el) => el.spin(900)));
}

/**
 * Segmented view switcher pill (Details | Compact | Nano | V-Nano) matching Allowance Bar's toolbar.
 */
export function viewSwitcherPill(activeMode, onSelect, p, t, idPrefix = "sw") {
  const items = [
    { mode: "details", icon: "view-details", label: "Usage Details window" },
    { mode: "compact", icon: "view-compact", label: "Compact window" },
    { mode: "nano", icon: "view-nano", label: "Nano capsule" },
    { mode: "nano-v", icon: "view-nano-v", label: "Vertical Nano" },
  ];
  return h_flex()
    .h(26)
    .px(3)
    .gap(2)
    .rounded(13)
    .bg(p.pillBg)
    .border(1)
    .border_color(p.hairline)
    .items_center()
    .flex_none()
    .children(
      items.map((it) => {
        const on = activeMode === it.mode;
        return div()
          .id(`${idPrefix}-${it.mode}`)
          .h(20)
          .w(24)
          .rounded(10)
          .flex()
          .items_center()
          .justify_center()
          .bg(on ? p.pillActive : "#00000000")
          .text_color(on ? t.foreground : t.muted)
          .cursor_pointer()
          .hover((s) => s.bg(p.pillHover).text_color(t.foreground))
          .tooltip(it.label)
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => {
            cx.stop_propagation();
            onSelect(it.mode, cx);
          })
          .child(svg(ICON(it.icon)).size(12.5));
      }),
    );
}
