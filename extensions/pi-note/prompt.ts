// System-prompt material for pi-note's per-session scratchpad.
//
// Byte stability is the whole point: the scratchpad dir stays as the literal
// `$PI_NOTE_SCRATCHPAD_DIR` variable so the prompt never changes across turns
// or `/fork` / `/resume`, preserving pi's prompt-prefix caching.

/**
 * Scratchpad rules text aimed at the model. The directory stays as the literal
 * `$PI_NOTE_SCRATCHPAD_DIR` variable; bash expands it via process.env and
 * non-shell tools rewrite a leading variable prefix in `tool_call`.
 */
export const RULES_TEXT = `# Scratchpad

\`$PI_NOTE_SCRATCHPAD_DIR\` is this session's workspace for the artifacts it produces and reuses but that do not belong in the project — scripts, temporary files, intermediate results, debug output. Put any script longer than a one-liner, or one you may run more than once, in a file there instead of inline (heredoc, \`python -c\`, long command lines): when it needs a tweak, edit the file and run it again rather than rewriting it from scratch. Use it instead of \`/tmp\` or the working directory. It already exists and is session-specific; it does not carry over to later sessions. Write the path literally as \`$PI_NOTE_SCRATCHPAD_DIR/<file>\` in any tool; it is expanded for you. Only use \`/tmp\` if the user explicitly asks.`;

/**
 * Build the byte-exact block appended to the system prompt for this session.
 * Always returns the rules text with a leading blank line for separation.
 */
export function buildPromptAppend(): string {
	return "\n\n" + RULES_TEXT;
}
