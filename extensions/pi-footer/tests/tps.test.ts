import assert from "node:assert/strict";
import test from "node:test";

import { visibleWidth } from "@earendil-works/pi-tui";

import {
	buildStatsLine,
	composePhaseStatus,
	composeTopBorder,
	formatDuration,
	formatNum,
	formatPhaseLabel,
	STREAM_STALL_MS,
	TpsTracker,
	type PhaseSnapshot,
	type StatsColor,
	type TpsSnapshot,
} from "../tps.ts";

const plain: StatsColor = (_role, text) => text;

const T0 = 1_000_000;

function snapshot(overrides: Partial<TpsSnapshot> = {}): TpsSnapshot {
	return {
		tps: 42,
		inputTokens: 12_300,
		inputKnown: true,
		outputTokens: 4_500,
		toolCount: 3,
		ttftMs: 1_200,
		thinkTokens: 12,
		llmDurationMs: 2_100,
		...overrides,
	};
}

// ── formatting ───────────────────────────────────────────────────────────

test("formatNum scales k/M", () => {
	assert.equal(formatNum(0), "0");
	assert.equal(formatNum(999), "999");
	assert.equal(formatNum(1_000), "1.0k");
	assert.equal(formatNum(12_345), "12.3k");
	assert.equal(formatNum(2_000_000), "2.0M");
});

test("formatDuration switches to minutes past 60s", () => {
	assert.equal(formatDuration(0), "0.0s");
	assert.equal(formatDuration(1_200), "1.2s");
	assert.equal(formatDuration(59_900), "59.9s");
	assert.equal(formatDuration(65_000), "1m 5s");
});

// ── tracker ──────────────────────────────────────────────────────────────

test("tracker reports nothing until the first assistant message", () => {
	const tracker = new TpsTracker();
	assert.equal(tracker.snapshot(T0), null);

	tracker.agentStart();
	assert.equal(tracker.isWorking, true);
	assert.equal(tracker.snapshot(T0), null);
});

test("tracker derives ttft, think tokens and llm duration from the request time", () => {
	const tracker = new TpsTracker();
	tracker.agentStart();
	tracker.turnStart();
	tracker.beforeProviderRequest(T0 + 100);
	tracker.messageStart(T0 + 150, { input: 400 });

	assert.equal(tracker.snapshot(T0 + 150)?.tps, null);

	tracker.messageDelta(T0 + 250, { thinking: 80 });
	const s = tracker.snapshot(T0 + 250);
	assert.ok(s);
	assert.equal(s.ttftMs, 150); // T0+250 - requestSent(T0+100)
	assert.equal(s.llmDurationMs, 150);
	assert.equal(s.thinkTokens, 20); // 80 / 4
	assert.equal(s.outputTokens, 20);
	assert.equal(s.inputTokens, 400);
	assert.equal(s.inputKnown, true);
	assert.equal(s.toolCount, 0);
});

test("tracker ignores before_provider_request outside a turn", () => {
	const tracker = new TpsTracker();
	tracker.agentStart();
	tracker.turnStart();
	tracker.turnEnd();
	tracker.beforeProviderRequest(T0 + 500); // compaction-style request: ignored
	tracker.messageStart(T0 + 600);
	tracker.messageDelta(T0 + 700, { hasThinkingContent: true });

	// Falls back to the message start instead of the ignored request time.
	assert.equal(tracker.snapshot(T0 + 700)?.ttftMs, 100);
});

test("tracker smooths tps and settles once the window grows", () => {
	const tracker = new TpsTracker();
	tracker.agentStart();
	tracker.turnStart();
	tracker.beforeProviderRequest(T0);
	tracker.messageStart(T0 + 10);
	tracker.messageDelta(T0 + 20, { text: 35 });
	tracker.messageDelta(T0 + 520, { text: 315 });

	const first = tracker.snapshot(T0 + 520)?.tps;
	assert.ok(typeof first === "number" && first > 0);

	// Same character count, but one second of extra window: the estimate drops.
	tracker.messageDelta(T0 + 1_520, { text: 350 });
	const second = tracker.snapshot(T0 + 1_520)?.tps;
	assert.ok(typeof second === "number" && second > 0);
	assert.ok(second < first, `expected ${second} < ${first}`);
});

test("tracker keeps one generation window across thinking and text", () => {
	const tracker = new TpsTracker();
	tracker.agentStart();
	tracker.turnStart();
	tracker.beforeProviderRequest(T0);
	tracker.messageStart(T0 + 10);

	// 800 thinking characters (200 tokens) over the first second.
	tracker.messageDelta(T0 + 10, { thinking: 4 });
	tracker.messageDelta(T0 + 1_010, { thinking: 796 });
	assert.equal(tracker.snapshot(T0 + 1_010)?.tps, 200);

	// Thinking ends: 1400 text characters (400 more tokens) arrive two seconds into
	// the window. The clock keeps running from the first content, so the numerator
	// (600 tokens) and the denominator (2s) still cover the same span: a 300 t/s
	// sample. Restarting the window at the first text delta would put all 600
	// tokens back into the warm-up (no sample, the line stuck on 200) and, once
	// sampled, against a window that ignores the thinking time.
	tracker.messageDelta(T0 + 2_010, { text: 1_400 });
	assert.equal(tracker.snapshot(T0 + 2_010)?.tps, 215); // 0.15*300 + 0.85*200
});

test("tracker folds a finished message into the run totals and freezes it", () => {
	const tracker = new TpsTracker();
	tracker.agentStart();
	tracker.turnStart();
	tracker.beforeProviderRequest(T0);
	tracker.messageStart(T0 + 10, { input: 300 });
	tracker.messageDelta(T0 + 100, { text: 350 });
	tracker.messageEnd(T0 + 1_000, { input: 1_000, output: 120 });

	const done = tracker.snapshot(T0 + 5_000);
	assert.ok(done);
	assert.equal(done.inputTokens, 1_000);
	assert.equal(done.outputTokens, 120);
	// Frozen: advancing the clock does not inflate the numbers.
	assert.equal(done.llmDurationMs, 1_000);

	// A second message adds to the run totals instead of replacing them.
	tracker.messageStart(T0 + 6_000, { input: 1_500 });
	tracker.messageDelta(T0 + 6_100, { text: 70 });
	const second = tracker.snapshot(T0 + 6_100);
	assert.ok(second);
	assert.equal(second.inputTokens, 2_500); // 1_000 + 1_500
	assert.equal(second.outputTokens, 140); // 120 + 20
});

test("tracker fills a cold start's window with the previous rate", () => {
	const tracker = new TpsTracker();
	tracker.agentStart();
	tracker.turnStart();
	// Message 1 runs at 1000 t/s: 100 estimated tokens every 100ms for 2s.
	tracker.messageStart(T0);
	for (let dt = 0; dt <= 2_000; dt += 100) tracker.messageDelta(T0 + 500 + dt, { text: 350 });
	tracker.messageEnd(T0 + 2_500);
	assert.equal(tracker.snapshot(T0 + 2_500)?.tps, 1050);

	// Message 2 is ten times slower. Its first second is rated over a full window
	// filled in with message 1's rate (1000 t/s), so the line slides down to
	// message 2's own rate instead of jumping there.
	tracker.messageStart(T0 + 60_000);
	const start = T0 + 61_000;
	const seen: Record<number, number | null | undefined> = {};
	for (let dt = 0; dt <= 2_500; dt += 100) {
		tracker.messageDelta(start + dt, { text: 35 });
		if (dt === 0 || dt === 500 || dt === 1_000 || dt === 2_500) seen[dt] = tracker.snapshot(start + dt)?.tps;
	}
	assert.equal(seen[0], 1_010); // 10 tokens + 1000 t/s × the 1s still to fill
	assert.equal(seen[500], 560); // 60 + 1000 × 0.5
	// The window is full: the fill-in is worth nothing, so this is message 2's own
	// 110 tokens over 1s — the hand-off is seamless.
	assert.equal(seen[1_000], 110);

	// Past the window the EMA runs on message 2's own samples: 260 tokens over
	// 2.5s, so the frozen value is message 2's alone.
	assert.equal(seen[2_500], 105);
	tracker.messageEnd(start + 2_500);
	assert.equal(tracker.snapshot(start + 2_500)?.tps, 104);
});

test("tracker borrows only the generation of a short previous message", () => {
	const tracker = new TpsTracker();
	tracker.agentStart();
	tracker.turnStart();
	// 100 estimated tokens in 0.2s, but the provider reports 50 in the end.
	tracker.messageStart(T0);
	tracker.messageDelta(T0 + 100, { text: 350 });
	tracker.messageEnd(T0 + 300, { input: 10, output: 50 });
	assert.equal(tracker.snapshot(T0 + 300)?.tps, 250);

	// The tail is the whole 0.2s window (not a second that reaches back into the
	// prefill) and counts 50 tokens (scaled to the reported count), so the fill-in
	// starts next to the frozen 250. A flat 1s tail would read 52 here.
	tracker.messageStart(T0 + 1_000);
	tracker.messageDelta(T0 + 2_000, { text: 7 });
	assert.equal(tracker.snapshot(T0 + 2_000)?.tps, 252); // 2 tokens + 250 t/s × 1s
});

test("tracker reports tokens/s against upstream's 100ms window floor", () => {
	const tracker = new TpsTracker();
	tracker.agentStart();
	tracker.turnStart();
	tracker.beforeProviderRequest(T0);
	tracker.messageStart(T0 + 10);
	// First text delta defines the window start. A message that ends right there
	// is rated against the floor: 100 tokens / 0.1s = 1000 t/s (upstream clamps
	// to 0.1s, not 0.05s). Mid-stream samples never get this close — see WARMUP_MS.
	tracker.messageDelta(T0 + 20, { text: 350 });
	tracker.messageEnd(T0 + 20);
	assert.equal(tracker.snapshot(T0 + 20)?.tps, 1000);
});

test("tracker finalizes tps with the reported count even right after a delta", () => {
	const tracker = new TpsTracker();
	tracker.agentStart();
	tracker.turnStart();
	tracker.beforeProviderRequest(T0);
	tracker.messageStart(T0 + 10);
	tracker.messageDelta(T0 + 500, { text: 35 });
	tracker.messageDelta(T0 + 1_000, { text: 315 });
	const mid = tracker.snapshot(T0 + 1_000)?.tps;

	// 10ms later the message ends with a much smaller reported count: the final
	// sample must not be swallowed by the 80ms EMA throttle.
	tracker.messageEnd(T0 + 1_010, { input: 100, output: 10 });
	const done = tracker.snapshot(T0 + 1_010)?.tps;
	assert.ok(typeof done === "number" && typeof mid === "number");
	assert.ok(done < mid, `expected final ${done} < mid-flight ${mid}`);
});

test("tracker uses reported usage for display and tps alike", () => {
	const tracker = new TpsTracker();
	tracker.agentStart();
	tracker.turnStart();
	tracker.beforeProviderRequest(T0);
	tracker.messageStart(T0 + 10);
	// 350 characters (≈100 estimated tokens) but the provider reports 40.
	tracker.messageDelta(T0 + 500, { text: 35 });
	tracker.messageDelta(T0 + 1_000, { text: 315, usage: { output: 40 } });
	const s = tracker.snapshot(T0 + 1_000);
	assert.ok(s);
	assert.equal(s.outputTokens, 40, "display follows the reported count");
	// Same numerator for tps: 40 over the 0.5s window. Using the estimate (100
	// tokens) would give 200 here.
	assert.equal(s.tps, 80);
});

test("tracker does not let a stalled reported count pin the estimate", () => {
	const tracker = new TpsTracker();
	tracker.agentStart();
	tracker.turnStart();
	tracker.beforeProviderRequest(T0);
	// Anthropic opens the stream with a placeholder output count, and pi hands the
	// tracker that same unchanged usage object with every delta.
	tracker.messageStart(T0 + 10, { input: 400, output: 1 });
	tracker.messageDelta(T0 + 10, { text: 35, usage: { input: 400, output: 1 } });
	tracker.messageDelta(T0 + 1_010, { text: 315, usage: { input: 400, output: 1 } });
	const first = tracker.snapshot(T0 + 1_010);
	assert.equal(first?.outputTokens, 100, "the placeholder must not freeze the counter");
	assert.equal(first?.tps, 100);

	// Still 1 after another 350 characters: the count stopped advancing, so the
	// estimate keeps the line moving. A frozen 1 would leave the counter at 1 and
	// drag the rate towards zero.
	tracker.messageDelta(T0 + 2_010, { text: 350, usage: { input: 400, output: 1 } });
	const stalled = tracker.snapshot(T0 + 2_010);
	assert.equal(stalled?.outputTokens, 200);
	assert.equal(stalled?.tps, 100); // 200 tokens over 2s

	// The trailing revision is the provider's final word for the message: it wins
	// outright, and because the final sample is recomputed over the whole message
	// it becomes that message's real rate (250 tokens over 2s) rather than staying
	// on the 100 t/s mid-stream sample.
	tracker.messageEnd(T0 + 2_010, { input: 400, output: 250 });
	const done = tracker.snapshot(T0 + 3_000);
	assert.equal(done?.outputTokens, 250);
	assert.equal(done?.inputTokens, 400);
	assert.equal(done?.tps, 125);

	// A placeholder that never gets revised is not a final count either: the frozen
	// sample falls back to the estimate, while the run totals still take the
	// reported value — the estimate never enters them.
	const stuck = new TpsTracker();
	stuck.agentStart();
	stuck.turnStart();
	stuck.beforeProviderRequest(T0);
	stuck.messageStart(T0 + 10, { input: 400, output: 1 });
	stuck.messageDelta(T0 + 10, { text: 35, usage: { input: 400, output: 1 } });
	stuck.messageDelta(T0 + 1_010, { text: 315, usage: { input: 400, output: 1 } });
	stuck.messageDelta(T0 + 2_010, { text: 350, usage: { input: 400, output: 1 } });
	stuck.messageEnd(T0 + 2_010, { input: 400, output: 1 });
	const frozen = stuck.snapshot(T0 + 4_000);
	assert.equal(frozen?.tps, 100); // the estimate, over the whole 2s window
	assert.equal(frozen?.outputTokens, 200); // display uses the same estimate as tps
	assert.equal(frozen?.inputTokens, 400);
	stuck.messageStart(T0 + 5_000);
	assert.equal(stuck.snapshot(T0 + 5_000)?.outputTokens, 1); // only the reported count carries forward
});

test("tracker keeps estimates out of the run totals", () => {
	const tracker = new TpsTracker();
	tracker.agentStart();
	tracker.turnStart();
	tracker.messageStart(T0 + 10);
	tracker.messageDelta(T0 + 1_000, { text: 350 });
	// Aborted message: no usage at all.
	tracker.messageEnd(T0 + 1_000, undefined);

	// The frozen line still shows the estimate for this message…
	assert.equal(tracker.snapshot(T0 + 2_000)?.outputTokens, 100);

	// …but the next message starts from reported usage only.
	tracker.messageStart(T0 + 3_000, { input: 10 });
	tracker.messageDelta(T0 + 3_100, { text: 35 });
	tracker.messageEnd(T0 + 3_200, { input: 10, output: 20 });
	assert.equal(tracker.snapshot(T0 + 4_000)?.outputTokens, 20);
	// The aborted message reported no input either, so the run total is just the
	// second message's 10 — no silently accumulated guess.
	assert.equal(tracker.snapshot(T0 + 4_000)?.inputTokens, 10);
});

test("tracker counts tools and keeps the numbers after the run ends", () => {
	const tracker = new TpsTracker();
	tracker.agentStart();
	tracker.turnStart();
	tracker.messageStart(T0);
	tracker.messageDelta(T0 + 50, { text: 350 });
	tracker.messageEnd(T0 + 500, { input: 900, output: 100 });
	tracker.toolStart("t1", "bash", T0 + 500);
	tracker.toolStart("t2", "read", T0 + 600);
	tracker.toolEnd("t1", T0 + 700);
	tracker.toolEnd("t2", T0 + 800);
	tracker.agentEnd();

	assert.equal(tracker.isWorking, false);
	assert.equal(tracker.snapshot(T0 + 9_999)?.toolCount, 2);

	// New run: the previous run's numbers are gone, not shown as current.
	tracker.agentStart();
	assert.equal(tracker.snapshot(T0 + 10_000), null);
	assert.equal(tracker.isWorking, true);
});

test("tracker drops thinking tokens when the next message has none", () => {
	const tracker = new TpsTracker();
	tracker.agentStart();
	tracker.turnStart();
	tracker.messageStart(T0);
	tracker.messageDelta(T0 + 50, { thinking: 80 });
	assert.equal(tracker.snapshot(T0 + 50)?.thinkTokens, 20);
	tracker.messageEnd(T0 + 100, { input: 10, output: 20 });

	tracker.messageStart(T0 + 200);
	tracker.messageDelta(T0 + 250, { text: 35 });
	assert.equal(tracker.snapshot(T0 + 250)?.thinkTokens, null);
});

test("tracker keeps the previous message's numbers until the next one has its own", () => {
	const tracker = new TpsTracker();
	tracker.agentStart();
	tracker.turnStart();
	tracker.beforeProviderRequest(T0);
	tracker.messageStart(T0 + 10);
	tracker.messageDelta(T0 + 200, { thinking: 80 });
	tracker.messageDelta(T0 + 1_000, { text: 350 });
	tracker.messageEnd(T0 + 1_000, { input: 10, output: 120 });
	tracker.toolStart("t1", "bash", T0 + 1_000);
	tracker.toolEnd("t1", T0 + 2_000);
	const first = tracker.snapshot(T0 + 1_000);
	assert.equal(first?.tps, 150); // 120 tokens over the 0.8s since the first delta
	assert.equal(first?.ttftMs, 200);
	assert.equal(first?.thinkTokens, 20);

	// Tool ran, the next request is in prefill: nothing new yet, the line holds.
	tracker.beforeProviderRequest(T0 + 3_000);
	tracker.messageStart(T0 + 3_100);
	const prefill = tracker.snapshot(T0 + 4_000);
	assert.equal(prefill?.tps, 150);
	assert.equal(prefill?.ttftMs, 200);
	assert.equal(prefill?.thinkTokens, 20);
	assert.equal(prefill?.llmDurationMs, 1_000); // the clock is the new request's
	assert.equal(buildStatsLine(prefill!, { showTtft: true, maxWidth: 80, color: plain }).startsWith("⚡150t/s"), true);

	// A first delta too short to estimate a token reads as the previous message's
	// tail: its whole 0.8s window here, 120 tokens.
	tracker.messageDelta(T0 + 4_100, { text: 2 });
	const tiny = tracker.snapshot(T0 + 4_100);
	assert.equal(tiny?.tps, 150);
	assert.equal(tiny?.ttftMs, 1_100); // TTFT is the new message's as soon as content arrives
	assert.equal(tiny?.thinkTokens, null); // this message answers without thinking

	// Still filling the window: on its own this 10 tokens / 0.2s would read 50.
	tracker.messageDelta(T0 + 4_300, { text: 33 });
	assert.equal(tracker.snapshot(T0 + 4_300)?.tps, 130); // 10 + 150 × 0.8

	// The window is full: 140 characters → 40 tokens over 1s, this message's own rate.
	tracker.messageDelta(T0 + 5_100, { text: 105 });
	assert.equal(tracker.snapshot(T0 + 5_100)?.tps, 40);
});

test("tracker waits out the warm-up before a run's first rate", () => {
	const tracker = new TpsTracker();
	tracker.agentStart();
	tracker.turnStart();
	tracker.messageStart(T0);
	tracker.messageDelta(T0 + 100, { text: 350 });
	tracker.messageDelta(T0 + 400, { text: 350 });
	assert.equal(tracker.snapshot(T0 + 400)?.tps, null); // nothing to hold yet: ⚡…
	tracker.messageDelta(T0 + 600, { text: 350 });
	assert.equal(tracker.snapshot(T0 + 600)?.tps, 600); // 300 tokens over 0.5s
});

test("tracker holds the rate across a message that produced nothing", () => {
	const tracker = new TpsTracker();
	tracker.agentStart();
	tracker.turnStart();
	tracker.messageStart(T0);
	tracker.messageDelta(T0 + 100, { text: 350 });
	tracker.messageEnd(T0 + 1_100, { input: 10, output: 100 });

	tracker.messageStart(T0 + 2_000);
	tracker.messageEnd(T0 + 2_500); // aborted before any content
	tracker.messageStart(T0 + 3_000);
	assert.equal(tracker.snapshot(T0 + 3_000)?.tps, 100);
});

test("tracker counts streamed tool-call arguments as generated tokens", () => {
	const tracker = new TpsTracker();
	tracker.agentStart();
	tracker.turnStart();
	tracker.beforeProviderRequest(T0);
	tracker.messageStart(T0 + 10);
	tracker.messageDelta(T0 + 500, { toolCall: 35 });
	assert.equal(tracker.snapshot(T0 + 500)?.ttftMs, 500);
	tracker.messageDelta(T0 + 1_500, { toolCall: 350 });
	const live = tracker.snapshot(T0 + 1_500);
	assert.notEqual(live?.tps, null);
	assert.equal(live?.outputTokens, 110); // 385 chars / 3.5

	tracker.messageEnd(T0 + 1_500, { input: 10, output: 100 });
	assert.equal(tracker.snapshot(T0 + 1_500)?.tps, 100); // 100 tokens over 1s since the first delta
});

test("tracker starts every agent run without held numbers", () => {
	const tracker = new TpsTracker();
	tracker.agentStart();
	tracker.turnStart();
	tracker.messageStart(T0);
	tracker.messageDelta(T0 + 100, { thinking: 80, text: 350 });
	tracker.messageEnd(T0 + 1_100, { input: 10, output: 120 });
	tracker.agentEnd();

	tracker.agentStart();
	tracker.turnStart();
	tracker.messageStart(T0 + 5_000);
	const fresh = tracker.snapshot(T0 + 5_000);
	assert.equal(fresh?.tps, null);
	assert.equal(fresh?.ttftMs, null);
	assert.equal(fresh?.thinkTokens, null);
});

// ── stats line ───────────────────────────────────────────────────────────

const FULL_LINE = "⚡42t/s 🔧3 ⏱1.2s 🧠12 ⏳2.1s";
const FULL_WIDTH = visibleWidth(FULL_LINE); // 29

test("stats line renders every segment in a stable order", () => {
	assert.equal(FULL_WIDTH, 29);
	assert.equal(buildStatsLine(snapshot(), { showTtft: true, maxWidth: FULL_WIDTH, color: plain }), FULL_LINE);
});

test("stats line shows the TPS core instead of the token counts", () => {
	// The ↑/↓ run totals are computed by the tracker but never drawn here: pi's
	// own footer reports them one line below the border.
	const line = buildStatsLine(snapshot(), { showTtft: true, maxWidth: 200, color: plain });
	assert.ok(!line.includes("↑"), line);
	assert.ok(!line.includes("↓"), line);
});

test("stats line drops detail before the core", () => {
	const line = (maxWidth: number) =>
		buildStatsLine(snapshot(), { showTtft: true, maxWidth, color: plain });

	assert.equal(line(FULL_WIDTH - 1), "⚡42t/s 🔧3 ⏱1.2s 🧠12"); // ⏳ dropped
	assert.equal(line(21), "⚡42t/s 🔧3 ⏱1.2s"); // 🧠 dropped
	assert.equal(line(16), "⚡42t/s ⏱1.2s"); // 🔧 dropped
	assert.equal(line(12), "⚡42t/s"); // ⏱ dropped
	assert.equal(line(6), ""); // core alone does not fit either
	assert.equal(line(7), "⚡42t/s");
});

test("stats line omits ttft unless it is enabled", () => {
	const line = buildStatsLine(snapshot(), { showTtft: false, maxWidth: 100, color: plain });
	assert.equal(line, "⚡42t/s 🔧3 🧠12 ⏳2.1s");
});

test("stats line stays empty until there is something to show", () => {
	const empty = snapshot({ tps: null, inputTokens: 0, inputKnown: false, outputTokens: 0, toolCount: 0, ttftMs: null, thinkTokens: null, llmDurationMs: null });
	assert.equal(buildStatsLine(empty, { showTtft: true, maxWidth: 100, color: plain }), "");

	const starting = snapshot({ tps: null, inputTokens: 0, inputKnown: false, outputTokens: 0, thinkTokens: null, llmDurationMs: null, ttftMs: null, toolCount: 0 });
	assert.equal(buildStatsLine(starting, { showTtft: true, maxWidth: 100, color: plain }), "");
});

test("stats line needs the core segment before it reports anything", () => {
	// TTFT/thinking/duration are known before the first token — still no line.
	const ttftOnly = snapshot({ tps: null, inputTokens: 0, inputKnown: false, outputTokens: 0, toolCount: 0 });
	assert.equal(buildStatsLine(ttftOnly, { showTtft: true, maxWidth: 100, color: plain }), "");

	// A tool call alone is worth showing, with the TPS estimate still pending.
	const toolOnly = snapshot({ tps: null, inputTokens: 0, inputKnown: false, outputTokens: 0, toolCount: 2, ttftMs: null, thinkTokens: null, llmDurationMs: null });
	assert.equal(buildStatsLine(toolOnly, { showTtft: true, maxWidth: 100, color: plain }), "⚡… 🔧2");
});

test("stats line never degrades down to a lone placeholder", () => {
	const toolOnly = snapshot({ tps: null, inputTokens: 0, inputKnown: false, outputTokens: 0, toolCount: 2, ttftMs: null, thinkTokens: null, llmDurationMs: null });
	// Wide enough for the tool call…
	assert.equal(buildStatsLine(toolOnly, { showTtft: true, maxWidth: 20, color: plain }), "⚡… 🔧2");
	// …and narrow enough to force dropping it: give the slot back, don't show "⚡…".
	assert.equal(buildStatsLine(toolOnly, { showTtft: true, maxWidth: 3, color: plain }), "");
});

// ── phase label ──────────────────────────────────────────────────────────

test("tracker reports waiting for the model between request and first content", () => {
	const tracker = new TpsTracker();
	tracker.agentStart(T0);
	tracker.turnStart();
	tracker.beforeProviderRequest(T0 + 100);
	tracker.messageStart(T0 + 150);

	assert.deepEqual(tracker.phase(T0 + 1_250), { phase: "waiting-model", elapsedMs: 1_150 });
	assert.equal(formatPhaseLabel(tracker.phase(T0 + 1_250)!), "🌐 1.1s");

	// First content switches to streaming; a later delta refreshes the stall clock.
	tracker.messageDelta(T0 + 1_300, { text: 35 });
	assert.deepEqual(tracker.phase(T0 + 1_300), { phase: "streaming", elapsedMs: 0 });
	assert.equal(formatPhaseLabel(tracker.phase(T0 + 1_300)!), "✍");
	tracker.messageDelta(T0 + STREAM_STALL_MS + 2_500, { text: 35 });
	assert.equal(tracker.phase(T0 + STREAM_STALL_MS + 2_500)?.phase, "streaming");
	// A usage-only / snapshot update with no new characters must not refresh the
	// stall clock (index.ts forwards calls that carry only hasThinkingContent).
	tracker.messageDelta(T0 + STREAM_STALL_MS + 2_600, { hasThinkingContent: true });

	// A silent mid-stream gap is reported as stalled rather than healthy output.
	const stalledAt = T0 + STREAM_STALL_MS + 2_500 + STREAM_STALL_MS;
	assert.deepEqual(tracker.phase(stalledAt), { phase: "stalled", elapsedMs: STREAM_STALL_MS });
	assert.equal(formatPhaseLabel(tracker.phase(stalledAt)!), "⚠ 3.0s");
});

test("tracker reports waiting for tool results, including parallel calls", () => {
	const tracker = new TpsTracker();
	tracker.agentStart(T0);
	tracker.turnStart();
	tracker.beforeProviderRequest(T0 + 100);
	tracker.messageStart(T0 + 150);
	tracker.messageDelta(T0 + 200, { toolCall: 35 });
	tracker.messageEnd(T0 + 300, { input: 10, output: 10 });

	tracker.toolStart("t1", "bash", T0 + 400);
	assert.deepEqual(tracker.phase(T0 + 1_900), {
		phase: "waiting-tool",
		elapsedMs: 1_500,
		toolName: "bash",
		toolCount: 1,
	});
	assert.equal(formatPhaseLabel(tracker.phase(T0 + 1_900)!), "🛠 bash 1.5s");

	tracker.toolStart("t2", "read", T0 + 500);
	assert.equal(formatPhaseLabel(tracker.phase(T0 + 1_900)!), "🛠 bash+1 1.5s");
	tracker.toolEnd("t1", T0 + 2_000);
	assert.deepEqual(tracker.phase(T0 + 2_000), {
		phase: "waiting-tool",
		elapsedMs: 1_500,
		toolName: "read",
		toolCount: 1,
	});
	tracker.toolEnd("t2", T0 + 2_100);
	assert.deepEqual(tracker.phase(T0 + 2_600), { phase: "waiting-model", elapsedMs: 500 });
});

test("phase is null while idle and resets on a new run", () => {
	const tracker = new TpsTracker();
	assert.equal(tracker.phase(T0), null);
	tracker.agentStart(T0);
	tracker.turnStart();
	tracker.beforeProviderRequest(T0 + 100);
	tracker.messageStart(T0 + 150);
	tracker.messageDelta(T0 + 200, { text: 35 });
	tracker.agentEnd();
	assert.equal(tracker.phase(T0 + 999), null);

	tracker.agentStart(T0 + 1_000);
	assert.deepEqual(tracker.phase(T0 + 1_200), { phase: "waiting-model", elapsedMs: 200 });
});

test("phase label shortens long tool names", () => {
	assert.equal(
		formatPhaseLabel({ phase: "waiting-tool", elapsedMs: 1_200, toolName: "very_long_tool_name", toolCount: 1 }),
		"🛠 very_long_t… 1.2s",
	);
});

test("phase status colors the spinner and label as one block and degrades to the spinner", () => {
	const p: PhaseSnapshot = { phase: "stalled", elapsedMs: 3_200 };
	const paint = (_phase: PhaseSnapshot, text: string) => `\x1b[33m${text}\x1b[0m`;

	const full = composePhaseStatus(p, "⠼", 40, paint);
	assert.equal(full, "\x1b[33m⠼\x1b[0m \x1b[33m⚠ 3.2s\x1b[0m");
	assert.equal(visibleWidth(full!), 8);

	// Not enough room for the icon label: bare spinner, still painted.
	assert.equal(composePhaseStatus(p, "⠼", 2, paint), "\x1b[33m⠼\x1b[0m");
	assert.equal(composePhaseStatus(p, "⠼", 0, paint), undefined);
	// Hidden spinner (frames: []) still leaves the label.
	assert.equal(composePhaseStatus(p, "", 8, paint), "\x1b[33m⚠ 3.2s\x1b[0m");
});

// ── top border ───────────────────────────────────────────────────────────

const NAME_LABEL = " feat/auth ";
/** Same shape as pi's own degradation: full text, then spinner only. */
const statusRenderer = (allowance: number) => (allowance >= 9 ? "⠼ Working" : allowance >= 1 ? "⠼" : "");

function compose(options: {
	width: number;
	withName?: boolean;
	withStatus?: boolean;
	statsWidth?: number;
}): string {
	const { width, withName = true, withStatus = true, statsWidth = FULL_WIDTH } = options;
	return composeTopBorder({
		width,
		nameLabel: withName ? NAME_LABEL : "",
		border: (text) => text,
		renderStats: (maxWidth) =>
			buildStatsLine(snapshot(), { showTtft: true, maxWidth: Math.min(maxWidth, statsWidth), color: plain }),
		renderStatus: withStatus ? statusRenderer : () => "",
	});
}

test("border puts the stats left of the fill and the name at the right edge", () => {
	const wide = compose({ width: 130 });
	assert.ok(wide.includes("⠼ Working ⚡42t/s"), wide);
	assert.ok(wide.includes("⏳2.1s"), "wide border keeps the full stats line");
	assert.ok(wide.indexOf("⚡42t/s") < wide.indexOf(" feat/auth "), wide);
	assert.ok(wide.endsWith(" feat/auth ─"), wide);
	assert.equal(visibleWidth(wide), 130);

	// Narrower: the stats degrade, the status and the name stay.
	const narrow = compose({ width: 45 });
	assert.ok(narrow.includes("⠼ Working"), narrow);
	assert.ok(narrow.includes(" feat/auth "), narrow);
	assert.ok(narrow.includes("⚡42t/s"), narrow);
	assert.ok(!narrow.includes("⏳"), "duration is the first thing to go");

	const tiny = compose({ width: 30 });
	assert.ok(tiny.includes(" feat/auth "), "session name is the last thing to go");
	assert.equal(visibleWidth(tiny), 30);
});

test("every dash on the border goes through the border colorizer", () => {
	// pi sets `editor.borderColor` to the thinking-level color, and its own
	// renderer wraps the whole left block in it. The `──` in front of an
	// embedded status used to be emitted raw, which showed up as a white
	// prefix on a colored border.
	const RED = (text: string) => `\x1b[31m${text}\x1b[0m`;
	for (const withStatus of [true, false]) {
		for (const statsWidth of [0, 7, FULL_WIDTH]) {
			const line = composeTopBorder({
				width: 80,
				nameLabel: NAME_LABEL,
				border: RED,
				renderStats: (maxWidth) =>
					buildStatsLine(snapshot(), { showTtft: true, maxWidth: Math.min(maxWidth, statsWidth), color: plain }),
				renderStatus: withStatus ? statusRenderer : () => "",
			});
			const uncolored = line.replace(/\x1b\[31m[^\x1b]*\x1b\[0m/g, "");
			assert.ok(!uncolored.includes("─"), `uncolored dash in ${JSON.stringify(line)}`);
			assert.equal(visibleWidth(line), 80);
		}
	}
});

test("border gives the idle stats their own ── lead", () => {
	// No status to follow, so the stats get the same left margin a working
	// border has instead of starting flush at column 0.
	const idle = compose({ width: 80, withStatus: false });
	assert.ok(idle.startsWith("──⚡42t/s"), idle);
	assert.equal(visibleWidth(idle), 80);
});

test("border renders the stats line without a session name", () => {
	const line = compose({ width: 60, withName: false });
	assert.ok(line.includes("⚡42t/s"));
	assert.ok(!line.includes("feat/auth"));
	assert.equal(visibleWidth(line), 60);
});

test("border has no working status when the agent is idle", () => {
	const idle = compose({ width: 80, withStatus: false });
	assert.ok(!idle.includes("⠼"));
	assert.ok(idle.includes("⚡42t/s"));
	assert.ok(idle.endsWith(" feat/auth ─"), idle);
	assert.equal(visibleWidth(idle), 80);
});

test("border width is conserved across widths and content combinations", () => {
	for (const withName of [true, false]) {
		for (const withStatus of [true, false]) {
			for (const statsWidth of [0, 7, FULL_WIDTH]) {
				for (let width = 1; width <= 150; width++) {
					const line = compose({ width, withName, withStatus, statsWidth });
					assert.equal(
						visibleWidth(line),
						width,
						`width=${width} name=${withName} status=${withStatus} stats=${statsWidth} -> ${JSON.stringify(line)}`,
					);
				}
			}
		}
	}
});

test("border falls back to dashes when there is nothing to show", () => {
	assert.equal(compose({ width: 40, withName: false, withStatus: false, statsWidth: 0 }), "─".repeat(40));
});
