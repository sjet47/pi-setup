// Scratchpad rules-text assembly tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildPromptAppend, RULES_TEXT } from "../prompt.ts";

function readGolden(): string {
	return readFileSync(new URL("./rules-text.golden.txt", import.meta.url), "utf8");
}

test("RULES_TEXT is byte-locked to the golden text", () => {
	assert.equal(RULES_TEXT, readGolden());
});

test("rules text contains only scratchpad guidance and literal env var", () => {
	assert.ok(RULES_TEXT.startsWith("# Scratchpad"));
	assert.ok(RULES_TEXT.includes("$PI_NOTE_SCRATCHPAD_DIR"));
	assert.ok(!RULES_TEXT.includes("# Memory"));
	assert.ok(!RULES_TEXT.includes("MEMORY.md"));
});

test("buildPromptAppend is byte-stable with a leading blank line", () => {
	const a = buildPromptAppend();
	const b = buildPromptAppend();
	assert.equal(a, b);
	assert.equal(a, "\n\n" + RULES_TEXT);
});
