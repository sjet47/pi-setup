// Scratchpad path-resolution tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { SCRATCH_ENV_VAR, scratchpadDirFor, scratchpadRoot } from "../paths.ts";

const SESSION_ID = "11111111-2222-4333-8444-555555555555";

test("scratchpadRoot / scratchpadDirFor honor the per-user tmp root", () => {
	assert.equal(SCRATCH_ENV_VAR, "PI_SCRATCHPAD_DIR");
	const root = scratchpadRoot("/scratchbase", 1000);
	assert.equal(root, join("/scratchbase", "pi-scratchpad-1000"));
	const dir = scratchpadDirFor(SESSION_ID, { root });
	assert.equal(dir, join(root, SESSION_ID));
	assert.equal(
		scratchpadDirFor(SESSION_ID, { tmpDir: "/scratchbase", uid: 1000 }),
		join("/scratchbase", "pi-scratchpad-1000", SESSION_ID),
	);
});

test("different session ids get separate scratchpads", () => {
	const a = scratchpadDirFor(SESSION_ID, { tmpDir: "/s", uid: 1 });
	const b = scratchpadDirFor("99999999-0000-4000-8000-000000000000", { tmpDir: "/s", uid: 1 });
	assert.notEqual(a, b);
});
