// pi-scratchpad — per-session scratchpad directory for pi.
//
// Formerly `pi-note`: project-level file-based memory and the `/memory` TUI
// moved to `agent-mem` (https://github.com/sjet47/agent-mem). This extension
// owns only the session-scoped scratchpad:
//   session_start        create 0700 scratchpad dir, export PI_SCRATCHPAD_DIR
//   before_agent_start   append scratchpad rules text to the system prompt
//   tool_call            expand `$PI_SCRATCHPAD_DIR` in non-shell tool args
import type { BeforeAgentStartEventResult, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { expandInputStrings } from "./expand.ts";
import { SCRATCH_ENV_VAR, scratchpadDirFor } from "./paths.ts";
import { prepareScratchpad } from "./prepare.ts";
import { buildPromptAppend } from "./prompt.ts";

export default function piScratchpadExtension(pi: ExtensionAPI) {
	// Per-session state. session_start fires on startup/new/resume/fork/reload
	// (the extension instance is reloaded between sessions).
	let ready = false;
	let scratchDir = "";

	pi.on("session_start", (_event, ctx) => {
		try {
			const dir = scratchpadDirFor(ctx.sessionManager.getSessionId());
			prepareScratchpad(dir);
			scratchDir = dir;
			// Scratchpad goes through the environment. bash resolves process.env
			// on every spawn, so this is enough — no bash override.
			process.env[SCRATCH_ENV_VAR] = scratchDir;
			ready = true;
		} catch (err) {
			// One failure puts the extension out of service — no injection, no
			// expansion, and no stale env var left behind.
			ready = false;
			scratchDir = "";
			delete process.env[SCRATCH_ENV_VAR];
			ctx.ui.notify(
				`pi-scratchpad init failed — scratchpad disabled: ${err instanceof Error ? err.message : String(err)}`,
				"error",
			);
		}
	});

	pi.on("before_agent_start", (event) => {
		if (!ready) return undefined;
		// The system prompt is rebuilt from base every turn and extension changes
		// do not accumulate, so re-append each round. The block is byte-identical
		// across turns and forks, preserving pi's prompt-prefix caching.
		const result: BeforeAgentStartEventResult = {
			systemPrompt: event.systemPrompt + buildPromptAppend(),
		};
		return result;
	});

	pi.on("tool_call", (event) => {
		if (!ready || scratchDir === "") return;
		// bash (and user `!` commands) reach the shell, where the real env var
		// expands natively. Everything else — read/write/edit/grep/find/ls and
		// custom tools — gets the literal prefix rewritten in place.
		if (event.toolName === "bash") return;
		expandInputStrings(event.input as Record<string, unknown>, scratchDir);
	});
}
