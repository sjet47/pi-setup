// Pure path math for pi-scratchpad's per-session scratchpad. No fs, no pi imports.
import { tmpdir } from "node:os";
import { join } from "node:path";

/** env var name injected at session_start and expanded in non-shell tools */
export const SCRATCH_ENV_VAR = "PI_SCRATCHPAD_DIR";
/** prefix of the per-user scratchpad root under the tmpdir */
export const SCRATCHPAD_ROOT_PREFIX = "pi-scratchpad";

/** Numeric OS user id; 0 when the runtime does not expose it (non-POSIX). */
export function currentUid(): number {
	return typeof process.getuid === "function" ? process.getuid() : 0;
}

/**
 * Scratchpad root under the shared tmpdir. Layout is `/tmp/pi-scratchpad-<uid>/`
 * where `<uid>` is read as the numeric OS user id (process.getuid): the
 * scratchpad lives in the world-writable /tmp, so per-user isolation keeps
 * different users of one machine from colliding.
 */
export function scratchpadRoot(
	tmpDir: string = tmpdir(),
	uid: number = currentUid(),
): string {
	return join(tmpDir, `${SCRATCHPAD_ROOT_PREFIX}-${uid}`);
}

/** Session scratchpad dir: <root>/<session-id>. Session ids are global UUIDs. */
export function scratchpadDirFor(
	sessionId: string,
	opts: { root?: string; tmpDir?: string; uid?: number } = {},
): string {
	const root = opts.root ?? scratchpadRoot(opts.tmpDir, opts.uid);
	return join(root, sessionId);
}
