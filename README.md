# pi-setup

Entry point for my personal Pi extensions. The plugins used to live in this repo and have been split into two collections:

| Repository | Contents |
|------------|----------|
| [sjet47/pi-ui](https://github.com/sjet47/pi-ui) | Appearance/UI extensions: `pi-footer`, `pi-mr`, `pi-execution-time`, `pi-compact-calls`, `pi-inline-skill`, `pi-wordle`, `pi-recap` |
| [sjet47/pi-utils](https://github.com/sjet47/pi-utils) | Utility extensions: `pi-stats`, `pi-shots`, `pi-search-prompts`, `pi-wakatime`, `pi-cache-graph`, `pi-scratchpad` |

Install both:

```bash
pi install git:github.com/sjet47/pi-ui
pi install git:github.com/sjet47/pi-utils
```

Or pin a tag:

```bash
pi install git:github.com/sjet47/pi-ui@v0.1.0
pi install git:github.com/sjet47/pi-utils@v0.1.0
```

## Migrating from the monorepo

If `packages` in `settings.json` still points at `sjet47/pi-setup`, replace it with the two new repositories:

```json
{
  "packages": [
    "https://github.com/sjet47/pi-ui",
    "https://github.com/sjet47/pi-utils"
  ]
}
```

Then run `/reload`. Extension sources are no longer in this repository; their git history up to the split remains here.
