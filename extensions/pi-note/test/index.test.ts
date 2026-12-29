// Extension lifecycle tests for scratchpad-only pi-note.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, rmSync, statSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import piNoteExtension from "../index.ts";
import { SCRATCH_ENV_VAR, scratchpadDirFor } from "../paths.ts";

test("pi-note sets up scratchpad, expands non-shell tool args, and registers no memory hooks or /memory", () => {
	const prevEnv = process.env[SCRATCH_ENV_VAR];
	const sessionId = `pi-note-test-${Date.now()}-${Math.random().toString(16).slice(2)}`;
	const expectedDir = scratchpadDirFor(sessionId);

	try {
		const handlers = new Map<string, (...args: any[]) => any>();
		const commands = new Map<string, any>();
		const fakePi = {
			on(event: string, fn: (...args: any[]) => any) {
				handlers.set(event, fn);
			},
			registerCommand(name: string, def: any) {
				commands.set(name, def);
			},
		} as unknown as ExtensionAPI;

		piNoteExtension(fakePi);

		assert.equal(commands.has("memory"), false);
		assert.equal(handlers.has("agent_end"), false);
		assert.ok(handlers.has("session_start"));
		assert.ok(handlers.has("before_agent_start"));
		assert.ok(handlers.has("tool_call"));

		const notifications: Array<{ msg: string; level: string }> = [];
		handlers.get("session_start")!(
			{},
			{
				sessionManager: { getSessionId: () => sessionId },
				ui: { notify: (msg: string, level: string) => notifications.push({ msg, level }) },
			},
		);

		assert.equal(notifications.length, 0);
		assert.equal(process.env[SCRATCH_ENV_VAR], expectedDir);
		assert.equal(existsSync(expectedDir), true);
		assert.equal(statSync(expectedDir).mode & 0o777, 0o700);

		const promptRes = handlers.get("before_agent_start")!({ systemPrompt: "BASE" });
		assert.ok(promptRes.systemPrompt.startsWith("BASE\n\n# Scratchpad"));
		assert.ok(!promptRes.systemPrompt.includes("# Memory"));
		assert.equal(promptRes.message, undefined);

		const readInput = { path: "$PI_NOTE_SCRATCHPAD_DIR/out.txt" };
		handlers.get("tool_call")!({ toolName: "read", input: readInput });
		assert.equal(readInput.path, `${expectedDir}/out.txt`);

		const bashInput = { command: "ls $PI_NOTE_SCRATCHPAD_DIR" };
		handlers.get("tool_call")!({ toolName: "bash", input: bashInput });
		assert.equal(bashInput.command, "ls $PI_NOTE_SCRATCHPAD_DIR");
	} finally {
		if (prevEnv === undefined) delete process.env[SCRATCH_ENV_VAR];
		else process.env[SCRATCH_ENV_VAR] = prevEnv;
		rmSync(expectedDir, { recursive: true, force: true });
	}
});
