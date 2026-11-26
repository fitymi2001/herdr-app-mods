import test from "node:test";
import assert from "node:assert/strict";
import {
  severityOf,
  paceFraction,
  computePace,
  formatDuration,
  formatTokens,
  enrichWindow,
  tightestWindow,
  rankAccounts,
} from "../lib/pace.js";
import {
  parseClaudeOutput,
  parseCodexOutput,
  parseAgyOutput,
  parseOpenCodeOutput,
} from "../lib/parsers.js";

test("severityOf follows Allowance Bar thresholds (60% warn, 85% critical)", () => {
  assert.equal(severityOf(0), "normal");
  assert.equal(severityOf(59.9), "normal");
  assert.equal(severityOf(60), "warn");
  assert.equal(severityOf(84.9), "warn");
  assert.equal(severityOf(85), "critical");
  assert.equal(severityOf(100), "critical");
});

test("computePace classifies ahead (↗), even (→), and under (↘)", () => {
  const now = 1_700_000_000;
  const dur = 5 * 3600;
  const resetsAt = now + Math.floor(dur * 0.5); // 50% elapsed

  const ahead = computePace(71, resetsAt, dur, now);
  assert.equal(ahead.arrow, "↗");
  assert.equal(ahead.status, "ahead");
  assert.ok(Math.abs(ahead.tick - 0.5) < 0.01);

  const even = computePace(52, resetsAt, dur, now);
  assert.equal(even.arrow, "→");
  assert.equal(even.status, "even");

  const under = computePace(27, resetsAt, dur, now);
  assert.equal(under.arrow, "↘");
  assert.equal(under.status, "under");
});

test("enrichWindow flips fill and tick cleanly in remaining mode while keeping consumption severity", () => {
  const now = 1_700_000_000;
  const dur = 7 * 86400;
  const resetsAt = now + 3 * 86400; // ~57% elapsed

  const usedView = enrichWindow({ id: "week", short: "Week", usedPercent: 72, resetsAt, durationSec: dur }, now, {
    countDirection: "used",
  });
  assert.equal(usedView.displayPercent, 72);
  assert.equal(usedView.severity, "warn");
  assert.equal(usedView.arrow, "↗");

  const remView = enrichWindow({ id: "week", short: "Week", usedPercent: 72, resetsAt, durationSec: dur }, now, {
    countDirection: "remaining",
  });
  assert.equal(remView.displayPercent, 28);
  assert.equal(remView.severity, "warn");
  assert.ok(Math.abs(remView.tick - (1 - usedView.tick)) < 0.001);
});

test("parseClaudeOutput parses real control_response payload", () => {
  const sample = JSON.stringify({
    type: "control_response",
    response: {
      subtype: "success",
      request_id: "allowance-bar",
      response: {
        subscription_type: "pro",
        rate_limits: {
          limits: [
            { kind: "session", percent: 0, resets_at: null },
            { kind: "weekly_all", percent: 27, resets_at: "2026-12-01T23:59:59.724040+00:00" },
            { kind: "weekly_scoped", percent: 38, resets_at: "2026-12-01T23:59:59+00:00", scope: { model: { display_name: "Sonnet" } } },
          ],
        },
      },
    },
  });
  const res = parseClaudeOutput(sample, 1795700000000);
  assert.equal(res.ok, true);
  assert.equal(res.plan, "Pro");
  assert.equal(res.windows.length, 3);
  assert.equal(res.windows[0].short, "5h");
  assert.equal(res.windows[1].short, "Week");
  assert.equal(res.windows[1].usedPercent, 27);
  assert.equal(res.windows[2].short, "Sonnet");
});

test("parseClaudeOutput prefers the profile cache over a stale login-time subscription_type", () => {
  const usage = JSON.stringify({
    type: "control_response",
    response: {
      subtype: "success",
      response: {
        subscription_type: "pro",
        rate_limits: { limits: [{ kind: "session", percent: 2, resets_at: null }] },
      },
    },
  });
  const withProfile = (profile) => `${usage}\n${JSON.stringify({ profile })}`;

  // Upgraded Pro -> Max after login: credential still says "pro", profile says claude_max.
  const upgraded = parseClaudeOutput(withProfile({ organizationType: "claude_max" }), 1795700000000);
  assert.equal(upgraded.ok, true);
  assert.equal(upgraded.plan, "Max");

  // Unknown or missing profile data falls back to what the CLI reported.
  assert.equal(parseClaudeOutput(withProfile({ organizationType: "something_new" }), 1795700000000).plan, "Pro");
  assert.equal(parseClaudeOutput(withProfile({ organizationType: null }), 1795700000000).plan, "Pro");
  assert.equal(parseClaudeOutput(usage, 1795700000000).plan, "Pro");
});

test("parseCodexOutput parses real app-server rateLimits + account email", () => {
  const sample = [
    JSON.stringify({
      id: 2,
      result: {
        rateLimits: {
          limitId: "codex",
          primary: { usedPercent: 34, windowDurationMins: 300, resetsAt: 1798205798 },
          secondary: { usedPercent: 58, windowDurationMins: 10080, resetsAt: 1798505798 },
          planType: "plus",
        },
        rateLimitResetCredits: { availableCount: 3 },
      },
    }),
    JSON.stringify({
      id: 3,
      result: {
        account: { type: "chatgpt", email: "alex@example.com", planType: "plus" },
      },
    }),
  ].join("\n");
  const res = parseCodexOutput(sample, 1795700000000);
  assert.equal(res.ok, true);
  assert.equal(res.email, "alex@example.com");
  assert.equal(res.plan, "Plus");
  assert.equal(res.resetCredits, 3);
  assert.equal(res.windows.length, 2);
  assert.equal(res.windows[0].short, "5h");
  assert.equal(res.windows[1].short, "Week");
});

test("parseAgyOutput parses passive statusLine quota cache", () => {
  const sample = JSON.stringify({
    at: 1795700000,
    plan: "Antigravity AI Pro Quota",
    quota: {
      "gemini-5h": { remaining_fraction: 0.78, reset_in_seconds: 12000 },
      "gemini-weekly": { remaining_fraction: 0.62, reset_in_seconds: 300000 },
      "3p-5h": { remaining_fraction: 0.9, reset_in_seconds: 12000 },
    },
  });
  const res = parseAgyOutput(sample, 1795700100000);
  assert.equal(res.ok, true);
  assert.equal(res.plan, "AI Pro");
  assert.equal(res.windows.length, 3);
  assert.equal(Math.round(res.windows[0].usedPercent), 22);
  assert.equal(res.windows[2].short, "3P 5h");
});

test("parseAgyOutput treats an epoch-zero reset_time as unknown, not as an expired window", () => {
  // Shape captured from agy 1.5.17: untouched pools report reset_time 1970-01-01 and reset_in_seconds 0.
  const sample = JSON.stringify({
    at: 1795706235,
    plan: "Google AI Pro",
    account: "alex@example.com",
    quota: {
      "gemini-5h": { remaining_fraction: 1, reset_time: "2026-11-26T20:14:26Z", reset_in_seconds: 17998 },
      "3p-5h": { remaining_fraction: 0.4, reset_time: "1970-01-01T00:00:00Z", reset_in_seconds: 0 },
    },
  });
  const res = parseAgyOutput(sample, 1795706235000);
  assert.equal(res.ok, true);
  assert.equal(res.plan, "Google AI Pro");
  assert.equal(res.email, "alex@example.com");
  assert.equal(res.windows[0].resetsAt, 1795724066);
  const thirdParty = res.windows[1];
  assert.equal(thirdParty.resetsAt, null);
  const view = enrichWindow(thirdParty, 1795706235, {});
  assert.equal(view.expired, false);
  assert.equal(Math.round(view.usedPercent), 60);
});

test("parseOpenCodeOutput sums input, output, reasoning, and cache tokens", () => {
  const sample = JSON.stringify({
    today: { tokens: { input: 10000, output: 5000, reasoning: 2000, cache: { read: 50000, write: 3000 } } },
    week: { tokens: { input: 100000, output: 40000, reasoning: 10000, cache: { read: 500000, write: 20000 } } },
  });
  const res = parseOpenCodeOutput(sample, Date.now());
  assert.equal(res.ok, true);
  assert.equal(res.todayTokens, 70000);
  assert.equal(res.weekTokens, 670000);
  assert.equal(formatTokens(res.todayTokens), "70k");
});

test("rankAccounts recommends freshest / highest-headroom account first", () => {
  const now = 1_700_000_000;
  const accts = [
    {
      key: "claude:work",
      providerId: "claude",
      shortCode: "ClW",
      label: "work",
      plan: "Pro",
      kind: "quota",
      windows: [enrichWindow({ id: "5h", short: "5h", usedPercent: 88, resetsAt: now + 3600, durationSec: 18000 }, now)],
    },
    {
      key: "codex:default",
      providerId: "codex",
      shortCode: "Cx",
      label: "personal",
      plan: "Plus",
      kind: "quota",
      windows: [enrichWindow({ id: "5h", short: "5h", usedPercent: 12, resetsAt: now + 7200, durationSec: 18000 }, now)],
    },
  ];
  const ranked = rankAccounts(accts, now);
  assert.equal(ranked[0].accountKey, "codex:default");
  assert.equal(ranked[0].headroom, 88);
  assert.equal(tightestWindow(accts[0].windows).usedPercent, 88);
  assert.equal(formatDuration(3660), "1h 1m");
  assert.ok(paceFraction(now + 9000, 18000, now) > 0.49);
});
