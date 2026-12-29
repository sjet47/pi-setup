# pi-setup

Personal Pi extension collection. Install everything at once from a single source.

```bash
pi install git:github.com/sjet47/pi-setup
```

`pi-intercom` is maintained as a separate fork. Install it as well when you need session-to-session messaging:

```bash
pi install git:github.com/sjet47/pi-intercom
```

Or pin a tag:

```bash
pi install git:github.com/sjet47/pi-setup@v0.1.0
```

## Included Extensions

| Directory | Description | Source |
|-----------|-------------|--------|
| `pi-shots/` | Capture Hyprland region, annotate with satty, attach to editor | [repo/pi-shots](https://github.com/sjet47/pi-shots) |
| `pi-stats/` | Record skill/tool usage and live provider/model TPS trends | [local] |
| `pi-execution-time/` | Show prompt execution time in the footer | [lukaspanni/pi-execution-time](https://github.com/lukaspanni/pi-execution-time) |
| `pi-search-prompts/` | Search current-project or global prompt history and prefill the editor | [local] |
| `pi-inline-skill/` | Highlight `$skill` aliases and route inline skill references via `/skill:name` | [pi-inline-skill-identifier](https://github.com/kaushikgopal/pi-kaush/tree/main/extensions/pi-inline-skill-identifier) |
| `pi-wakatime/` | Track Pi sessions, file activity and AI line changes with WakaTime | [ttttmr/pi-wakatime](https://github.com/ttttmr/pi-wakatime) |
| `pi-cache-graph/` | Inspect context-cache hit rates, token statistics, and export CSV data | [championswimmer/pi-cache-graph](https://github.com/championswimmer/pi-cache-graph) |
| `pi-footer/` | Input box top border: session name (`/name`) at the right edge plus a live TPS stats line, sharing the line with pi's native status spinners (absorbed `pi-tps`, no waterfall) | [local] + [summertime-wu/pi-tps](https://github.com/summertime-wu/pi-tps) |
| `pi-compact-calls/` | Fold consecutive built-in tool calls into one compact block (`Ctrl+O` expands per-tool result previews) | [local] |
| `pi-wordle/` | Play Wordle: `/wordle` activates the (hidden-by-default) wordle tools & the model plays the daily puzzle, tracking streak/stats | [local] |
| `pi-scratchpad/` | Per-session scratchpad directory (`$PI_SCRATCHPAD_DIR`) with automatic non-shell tool path expansion (project memory & `/memory` moved to [`agent-mem`](https://github.com/sjet47/agent-mem)) | [local] |
| `pi-recap/` | One-line session recap on demand, on resume, or after five idle minutes; preserves the existing model config | [tifandotme/pi-extensions](https://github.com/tifandotme/pi-extensions/tree/master/packages/pi-recap) |
| `pi-mr/` | Show the current branch's MR/PR in the bottom status line: state, `glab`/`gh` link, CI status, conflicts | [local] |

### Migrating pi-recap

After updating the installed pi-setup clone to a revision containing `extensions/pi-recap/src/index.ts`, remove the standalone package to avoid loading two copies:

```bash
pi remove npm:@tifan/pi-recap
```

Then run `/reload`. The existing `$PI_CODING_AGENT_DIR/extensions/pi-recap.json` (by default `~/.pi/agent/extensions/pi-recap.json`) and saved session recaps remain compatible. `/recap`, `/recap status`, `/recap config`, and automatic recap behavior are unchanged. See [pi-recap](extensions/pi-recap/README.md) for details.

### Migrating pi-tps

`pi-footer` absorbed [pi-tps](https://github.com/summertime-wu/pi-tps): the live TPS stats line now renders in the input box's top border, and the multi-line waterfall timeline was dropped. Remove the standalone package so two TPS displays don't run at once:

```bash
pi remove npm:pi-tps
```

Then run `/reload`. `~/.pi/agent/pi-tps.json` is no longer read — border settings live in `~/.pi/agent/pi-footer.json` and are edited with `/pi-footer` (`showStats` / `showTtft` / `colorPreset`). See [pi-footer](extensions/pi-footer/README.md) for the layout, the narrow-terminal degradation order and the stats definitions.

### Usage statistics

`pi-stats` stores config and data under `~/.pi/agent/pi-stats/`, using one `stats.sqlite` for skill/tool/TPS stats.

Commands:

| Command | What it shows |
|---------|---------------|
| `/skill-stats [all] [query]` | Skill usage, aggregated over the current project (or every project with `all`) |
| `/tool-stats [all] [query]` | Tool call counts, same scope rules |
| `/tps-stats` | Provider/model throughput, TTFT and thinking-token trends |
| `/skill-stats scan`, `/tool-stats scan` | Re-read `~/.pi/agent/sessions` into the database instead of showing stats |

Overlay keys — list: `↑/↓` select, `Enter` open the trend, type to filter, `Esc` close. Trend: `Tab`/`⇧Tab` cycle the bucket scale (`hour`/`4h`/`day`/`week`), `←`/`→` page through buckets, `↑`/`↓` scroll one bucket, `Enter`/`Esc` back (`0`-`3` also pick the TPS trend column).

## Selective Loading

Only want specific extensions? Filter in `settings.json`:

```json
{
  "packages": [{
    "source": "git:github.com/sjet47/pi-setup",
    "extensions": ["extensions/pi-shots/index.ts", "extensions/pi-stats/src/index.ts"],
    "skills": []
  }]
}
```

## Development

```bash
npm install
npm run typecheck
npm test
pi -e . -p "ping"
```
