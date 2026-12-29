// Scratchpad directory-preparation tests against throwaway temp dirs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scratchpadDirFor } from "../paths.ts";
import { prepareScratchpad } from "../prepare.ts";

const SESSION_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

test("first run creates a 0700 scratchpad dir", () => {
	const tmpBase = mkdtempSync(join(tmpdir(), "pi-scratchpad-tmp-"));
	try {
		const scratchDir = scratchpadDirFor(SESSION_ID, { tmpDir: tmpBase, uid: 1000 });
		prepareScratchpad(scratchDir);

		const scratchStat = statSync(scratchDir);
		assert.ok(scratchStat.isDirectory());
		assert.equal(scratchStat.mode & 0o777, 0o700);
	} finally {
		rmSync(tmpBase, { recursive: true, force: true });
	}
});

test("two sessions keep separate scratchpads", () => {
	const tmpBase = mkdtempSync(join(tmpdir(), "pi-scratchpad-tmp-"));
	try {
		const d1 = scratchpadDirFor(SESSION_ID, { tmpDir: tmpBase, uid: 1000 });
		const d2 = scratchpadDirFor("99999999-0000-4000-8000-000000000000", {
			tmpDir: tmpBase,
			uid: 1000,
		});
		prepareScratchpad(d1);
		prepareScratchpad(d2);

		writeFileSync(join(d1, "output.json"), "one", "utf8");
		writeFileSync(join(d2, "output.json"), "two", "utf8");
		assert.notEqual(d1, d2);
	} finally {
		rmSync(tmpBase, { recursive: true, force: true });
	}
});

test("init fails when the scratchpad path is blocked by a regular file", () => {
	const tmpBase = mkdtempSync(join(tmpdir(), "pi-scratchpad-tmp-"));
	try {
		const blocker = join(tmpBase, "pi-scratchpad-1000");
		writeFileSync(blocker, "not a directory", "utf8");
		const scratchDir = scratchpadDirFor(SESSION_ID, { tmpDir: tmpBase, uid: 1000 });
		assert.throws(() => prepareScratchpad(scratchDir));
	} finally {
		rmSync(tmpBase, { recursive: true, force: true });
	}
});

test("re-running prepareScratchpad is idempotent", () => {
	const tmpBase = mkdtempSync(join(tmpdir(), "pi-scratchpad-tmp-"));
	try {
		const scratchDir = scratchpadDirFor(SESSION_ID, { tmpDir: tmpBase, uid: 1000 });
		prepareScratchpad(scratchDir);
		prepareScratchpad(scratchDir);
		assert.equal(statSync(scratchDir).mode & 0o777, 0o700);
	} finally {
		rmSync(tmpBase, { recursive: true, force: true });
	}
});
