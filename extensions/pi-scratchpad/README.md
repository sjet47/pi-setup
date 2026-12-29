# pi-scratchpad

Per-session **scratchpad directory** for pi (formerly `pi-note`).

> Project-level file-based memory, between-turn `MEMORY.md` refresh, and the
> `/memory` TUI browser moved to [`agent-mem`](https://github.com/sjet47/agent-mem)
> so Antigravity (`agy`), `pi`, and `dsh` share one memory implementation.

Three hooks, zero registered tools or commands — nothing appears in the UI
unless scratchpad init fails (one error notify).

| Hook | What it does |
|---|---|
| `session_start` | create `/tmp/pi-scratchpad-<uid>/<session-id>` with mode `0700` and set `PI_SCRATCHPAD_DIR` |
| `before_agent_start` | append the byte-stable `# Scratchpad` rules text to the system prompt |
| `tool_call` | rewrite a leading `$PI_SCRATCHPAD_DIR` / `${PI_SCRATCHPAD_DIR}` prefix in non-shell tool arguments |

## Design

- **Prefix-cache friendly**: the prompt always uses the literal
  `$PI_SCRATCHPAD_DIR` variable rather than the session's concrete path, so
  `/fork` and `/resume` keep the system prompt byte-identical while isolating
  each session in its own directory.
- **Per-user isolation**: lives under `${os.tmpdir()}/pi-scratchpad-<uid>/<session-id>`
  with mode `0700`.
- **Safe expansion**: `bash` expands `$PI_SCRATCHPAD_DIR` natively via
  `process.env`; non-shell tools rewrite only top-level string arguments that
  equal the variable or start with it followed by `/`.

## Tests

```bash
npm run test:scratchpad
```
