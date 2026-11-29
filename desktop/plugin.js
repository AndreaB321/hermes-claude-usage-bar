/**
 * claude-usage-bar — Claude subscription counters in the status bar.
 *
 * Shows every usage window Anthropic reports for the Claude login, side by
 * side: "5h 42% · 7d 18% · Opus 9% · $1.20". Data comes from the quota
 * plugin's cache (`hermes quota status --json --cached` over the gateway's
 * cli.exec), so this plugin never calls Anthropic itself. When the cache is
 * older than REFRESH_AFTER_S it asks quota to refresh; quota reuses a shared
 * payload per token, so this adds no extra Anthropic requests.
 *
 * Features:
 *  - colours: a continuous green → yellow → red scale (green up to 50 %,
 *    yellow at 70 %, red from 90 %), also used for the values in the popup;
 *  - pace projection in the tooltip (average burn since the window started);
 *  - extra-usage spend in the bar once anything is spent this month;
 *  - notifications when a window passes 90 % and when it resets;
 *  - click opens quota's detail page (/quota);
 *  - values fade when the data is older than STALE_AFTER_S.
 */

import { host, Tip, useQuery, useQueryClient } from "@hermes/plugin-sdk";
import { jsx } from "react/jsx-runtime";

const ID = "claude-usage-bar";
const POLL_MS = 60_000;
const REFRESH_AFTER_S = 300;
const STALE_AFTER_S = 900;
const ALERT_PCT = 90;
const CLI_TIMEOUT_MS = 20_000;
const QUERY_KEY = [ID, "usage"];
const NOTIFY_STORE = `${ID}:notified`;

const HOUR_MS = 3_600_000;
const WINDOW_MS = { session: 5 * HOUR_MS, week: 7 * 24 * HOUR_MS };

let refreshing = false;

function withTimeout(promise, ms) {
	let timer;
	return Promise.race([
		promise,
		new Promise((_, reject) => {
			timer = setTimeout(() => reject(new Error("timeout")), ms);
		}),
	]).finally(() => clearTimeout(timer));
}

async function cli(argv) {
	const result = await withTimeout(host.request("cli.exec", { argv }), CLI_TIMEOUT_MS);
	if (!result || result.blocked || result.code !== 0) {
		throw new Error(result?.hint || result?.output || "cli.exec failed");
	}
	return String(result.output || "");
}

/** cli.exec merges stdout and stderr: take the first parseable JSON object. */
function parseEnvelope(text) {
	for (let i = text.indexOf("{"); i !== -1; i = text.indexOf("{", i + 1)) {
		try {
			const value = JSON.parse(text.slice(i));
			if (value && typeof value === "object" && value.providers) return value;
		} catch {
			// keep scanning
		}
	}
	throw new Error("no quota JSON in output");
}

/** The Anthropic entry that actually has windows (primary or a claudeAccounts row). */
function pickClaude(providers) {
	const entries = Object.entries(providers || {}).filter(
		([pid, p]) => (pid === "anthropic" || pid.startsWith("anthropic:")) && p,
	);
	const withData = entries.filter(([, p]) => Array.isArray(p.windows) && p.windows.length);
	return (withData[0] || entries[0] || [null, null])[1];
}

function shortLabel(label) {
	const l = String(label || "").trim();
	if (/^current session$/i.test(l)) return "5h";
	if (/^current week$/i.test(l)) return "7d";
	return l.replace(/\s+week$/i, "") || "?";
}

function windowLength(label) {
	const l = String(label);
	if (/session/i.test(l)) return WINDOW_MS.session;
	if (/week/i.test(l)) return WINDOW_MS.week;
	return null;
}

// Continuous scale: pure green up to 50 %, blending to yellow at 70 % and to
// red at 90 %; pure red from 90 %. color-mix keeps the theme's own colours.
const TONE_STOPS = [
	[50, "var(--ui-green)"],
	[70, "var(--ui-yellow)"],
	[90, "var(--ui-red)"],
];

// Share of white blended into the colour on dark themes, so the values stay
// bright against a dark bar. Hermes sets `color-scheme` on the root element,
// so light-dark() follows a theme switch live; light themes are unchanged.
const DARK_LIFT = 25;

function tone(pct) {
	const c = baseTone(pct);
	return `light-dark(${c}, color-mix(in oklab, ${c} ${100 - DARK_LIFT}%, white))`;
}

function baseTone(pct) {
	const p = Number(pct) || 0;
	if (p <= TONE_STOPS[0][0]) return TONE_STOPS[0][1];
	for (let i = 1; i < TONE_STOPS.length; i++) {
		const [hi, hiColor] = TONE_STOPS[i];
		const [lo, loColor] = TONE_STOPS[i - 1];
		if (p < hi) {
			const t = Math.round(((p - lo) / (hi - lo)) * 100);
			return `color-mix(in oklab, ${hiColor} ${t}%, ${loColor})`;
		}
	}
	return TONE_STOPS[TONE_STOPS.length - 1][1];
}

function pctOf(w) {
	return Math.round(Number(w.used_percent) || 0);
}

function duration(ms) {
	const mins = Math.max(0, Math.round(ms / 60000));
	if (mins >= 1440) return `${Math.floor(mins / 1440)}d ${Math.floor((mins % 1440) / 60)}h`;
	if (mins >= 60) return `${Math.floor(mins / 60)}h ${mins % 60}m`;
	return `${mins}m`;
}

function resetText(iso, now) {
	const at = Date.parse(iso || "");
	if (!Number.isFinite(at)) return "";
	const abs = new Date(at).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });
	return `resets in ${duration(at - now)} (${abs})`;
}

/**
 * Average burn since the window opened (window start = reset - length).
 * Returns a short line, or "" when there is too little data to say anything.
 */
function paceText(w, now) {
	const len = windowLength(w.label);
	const reset = Date.parse(w.reset_at || "");
	const pct = Number(w.used_percent) || 0;
	if (pct >= 100) return "limit reached";
	if (!len || !Number.isFinite(reset) || pct <= 0) return "";
	const elapsed = now - (reset - len);
	if (elapsed < 10 * 60000) return "";
	const fullAt = now + ((100 - pct) / pct) * elapsed;
	if (fullAt < reset) return `⚠ at this pace full in ~${duration(fullAt - now)}, before the reset`;
	return `on pace: ~${Math.min(100, Math.round((pct / elapsed) * len))}% by the reset`;
}

/** "Extra usage: 66.00 / 2000.00 USD" -> { used, limit, currency }. */
function parseExtra(details) {
	for (const d of details || []) {
		const m = /extra usage:\s*([\d.,]+)\s*\/\s*([\d.,]+)\s*([A-Z]{3})?/i.exec(String(d));
		if (m) {
			return {
				used: Number(m[1].replace(/,/g, "")),
				limit: Number(m[2].replace(/,/g, "")),
				currency: (m[3] || "USD").toUpperCase(),
			};
		}
	}
	return null;
}

function money(n, currency) {
	const symbol = { USD: "$", EUR: "€", GBP: "£" }[currency] || `${currency} `;
	return `${symbol}${Number.isInteger(n) || n >= 100 ? Math.round(n) : n.toFixed(2)}`;
}

// ---- notifications ----------------------------------------------------------

function loadNotified() {
	try {
		return JSON.parse(localStorage.getItem(NOTIFY_STORE) || "{}") || {};
	} catch {
		return {};
	}
}

function saveNotified(state) {
	try {
		localStorage.setItem(NOTIFY_STORE, JSON.stringify(state));
	} catch {
		// storage unavailable: worst case a notification repeats after reload
	}
}

/**
 * Per window label we remember the reset_at we last saw and whether the ALERT_PCT
 * alert already fired for it. A new reset_at with a lower percentage means the
 * window rolled over. First sight arms silently, so reloads replay nothing.
 */
function checkAlerts(windows) {
	if (typeof host.notify !== "function") return;
	const state = loadNotified();
	const now = Date.now();
	let changed = false;
	for (const w of windows) {
		const key = String(w.label);
		const pct = pctOf(w);
		const prev = state[key];
		if (!prev) {
			state[key] = { reset: w.reset_at, pct, alerted: pct >= ALERT_PCT };
			changed = true;
			continue;
		}
		if (w.reset_at && prev.reset !== w.reset_at) {
			if (prev.pct > 0 && pct < prev.pct) {
				host.notify({ kind: "success", message: `Claude ${shortLabel(w.label)} limit has reset (now ${pct}%)` });
			}
			prev.reset = w.reset_at;
			prev.alerted = false;
			changed = true;
		}
		if (!prev.alerted && pct >= ALERT_PCT) {
			host.notify({ kind: "warning", message: `Claude ${shortLabel(w.label)} at ${pct}% — ${resetText(w.reset_at, now)}` });
			prev.alerted = true;
			changed = true;
		}
		if (prev.pct !== pct) {
			prev.pct = pct;
			changed = true;
		}
	}
	if (changed) saveNotified(state);
}

// ---- data -------------------------------------------------------------------

function useClaudeUsage() {
	const qc = useQueryClient();
	return useQuery({
		queryKey: QUERY_KEY,
		queryFn: async () => {
			const data = parseEnvelope(await cli(["quota", "status", "--json", "--cached"]));
			const age = Number(data.age_s);
			if ((!Number.isFinite(age) || age >= REFRESH_AFTER_S) && !refreshing) {
				refreshing = true;
				cli(["quota", "refresh"])
					.then(() => qc.invalidateQueries({ queryKey: QUERY_KEY }))
					.catch(() => {})
					.finally(() => {
						refreshing = false;
					});
			}
			const claude = pickClaude(data.providers);
			if (Array.isArray(claude?.windows) && claude.windows.length) checkAlerts(claude.windows);
			return { claude, age, fetchedAt: Date.now() };
		},
		refetchInterval: POLL_MS,
		refetchIntervalInBackground: true,
		staleTime: POLL_MS / 2,
		retry: 1,
	});
}

// ---- UI ---------------------------------------------------------------------

const CHIP = {
	display: "inline-flex",
	alignItems: "center",
	height: "100%",
	gap: 6,
	padding: "0 6px",
	fontSize: "0.6875rem",
	whiteSpace: "nowrap",
	flexShrink: 0,
	fontVariantNumeric: "tabular-nums",
	color: "var(--ui-text-tertiary)",
	background: "none",
	border: 0,
	cursor: "pointer",
};

function openQuota() {
	if (typeof host.navigate === "function") host.navigate("/quota");
}

// Hermes tooltips are inverted (bubble = theme text colour), so on a dark theme
// the popup turns light. The bubble and its arrow read --color-foreground /
// --foreground and the text --color-background; overriding them on the bubble
// alone keeps it dark on dark themes (theme popover colours) and leaves light
// themes on the standard look. light-dark() follows the root color-scheme.
const TIP_COLOURS = {
	"--color-foreground": "light-dark(var(--dt-foreground), var(--dt-popover))",
	"--foreground": "light-dark(var(--dt-foreground), var(--dt-popover))",
	"--color-background": "light-dark(var(--dt-background), var(--dt-popover-foreground))",
	border: "1px solid light-dark(transparent, var(--dt-border))",
};

function Chip({ children, tip, faded }) {
	return jsx(Tip, {
		side: "top",
		align: "end",
		boundary: "viewport",
		// Grow to fit the longest line; wrap only when the window is narrower.
		style: { maxWidth: "calc(100vw - 1.5rem)", width: "max-content", ...TIP_COLOURS },
		label: tip,
		children: jsx("button", {
			type: "button",
			onClick: openQuota,
			style: { ...CHIP, opacity: faded ? 0.45 : 1 },
			children,
		}),
	});
}

function sep(key) {
	return jsx("span", { style: { color: "var(--ui-text-quaternary)" }, children: "·" }, key);
}

function ClaudeUsageChip() {
	const { data, isError } = useClaudeUsage();
	const claude = data?.claude;
	const windows = Array.isArray(claude?.windows) ? claude.windows : [];

	if (!windows.length) {
		const why = isError ? "quota CLI unavailable" : claude?.unavailable_reason || "no data yet";
		return jsx(Chip, { tip: `Claude usage: ${why}`, faded: true, children: "Claude –" });
	}

	const now = Date.now();
	const ageS = Number.isFinite(data.age) ? data.age + (now - data.fetchedAt) / 1000 : null;
	const stale = isError || ageS == null || ageS > STALE_AFTER_S;
	const extra = parseExtra(claude.details);

	const parts = [];
	windows.forEach((w, i) => {
		const pct = pctOf(w);
		if (i > 0) parts.push(sep(`s${i}`));
		parts.push(
			// The whole "5h 76%" segment takes the utilisation colour.
			jsx("span", { style: { color: tone(pct), fontWeight: 600 }, children: `${shortLabel(w.label)} ${pct}%` }, `w${i}`),
		);
	});
	if (extra && extra.used > 0) {
		parts.push(sep("sx"));
		parts.push(
			jsx(
				"span",
				{
					style: { color: tone(extra.limit ? (extra.used / extra.limit) * 100 : 0), fontWeight: 600 },
					children: money(extra.used, extra.currency),
				},
				"x",
			),
		);
	}

	// A line is a string or an array of string / [text, pct] segments; a
	// [text, pct] segment is drawn in the utilisation colour for pct.
	const lines = [`Claude${claude.plan ? ` ${claude.plan}` : ""}`, ""];
	for (const w of windows) {
		const pct = pctOf(w);
		const reset = resetText(w.reset_at, now);
		lines.push([`${w.label}: `, [`${pct}% used`, pct], reset ? ` — ${reset}` : ""]);
		const pace = paceText(w, now);
		if (pace) {
			const m = /^(.*?~)(\d+)(%.*)$/.exec(pace);
			if (m) lines.push([`   ${m[1]}`, [`${m[2]}%`, Number(m[2])], m[3].slice(1)]);
			else lines.push([[`   ${pace}`, pace.startsWith("⚠") || pct >= 100 ? 100 : pct]]);
		}
	}
	if (extra) {
		const xpct = extra.limit ? (extra.used / extra.limit) * 100 : 0;
		lines.push("", [
			"Extra usage this month: ",
			[money(extra.used, extra.currency), xpct],
			` of ${money(extra.limit, extra.currency)}`,
		]);
	}
	// quota's "Observed <iso> · Ns old · shared cache" line is internal; keep
	// only the useful signal (Anthropic rate-limiting quota) in the age line.
	let limited = false;
	for (const raw of claude.details || []) {
		const d = String(raw);
		if (/^extra usage:/i.test(d)) continue;
		if (/^observed /i.test(d)) {
			limited = /429|cooldown/i.test(d);
			continue;
		}
		lines.push(d);
	}
	const mins = ageS == null ? null : Math.round(ageS / 60);
	const ago = mins == null ? "Data age unknown" : mins < 1 ? "Updated just now" : `Updated ${mins} min ago`;
	const notes = [stale && "stale", limited && "Anthropic is rate-limiting refreshes"].filter(Boolean);
	lines.push("", notes.length ? `${ago} (${notes.join(", ")})` : ago);
	lines.push("Click for the quota page");

	const tip = jsx("div", {
		style: { whiteSpace: "pre-wrap", maxWidth: "100%" },
		children: lines.map((line, i) =>
			jsx(
				"div",
				{
					children:
						line === ""
							? "\u00a0"
							: typeof line === "string"
								? line
								: line.map((seg, j) =>
										Array.isArray(seg)
											? jsx(
													"span",
													{
														// The popup has its own background; pulling the tone 40 %
														// towards the popup's text colour keeps the hue but
														// guarantees contrast (pure green was hard to read).
														style: { color: `color-mix(in oklab, ${tone(seg[1])} 60%, currentColor)`, fontWeight: 600 },
														children: seg[0],
													},
													j,
												)
											: seg,
									),
				},
				i,
			),
		),
	});
	return jsx(Chip, { tip, faded: stale, children: parts });
}

export default {
	id: ID,
	name: "Claude Usage Bar",
	register(ctx) {
		ctx.register({
			id: "chip",
			area: "statusBar.right",
			order: 126,
			render: () => jsx(ClaudeUsageChip, {}),
		});
	},
};
