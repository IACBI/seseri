# Production audit

Working record for the branch `audit/production-quality`, started from `87053f4`
(v4.2.25). It lists what was found, how each finding was confirmed, what was
done about it, and what was left alone and why.

## What the project is

| | |
| --- | --- |
| Product | Seseri: a podcast player with no account, shipped as a PWA and a Windows app |
| Client | Vite 8 + TypeScript 5.9, no UI framework. `src/ui/h.ts` builds DOM, `src/state/signals.ts` is the reactivity layer, `idb` is the only runtime dependency |
| Worker | Optional Cloudflare Worker (Hono, D1, a Durable Object rate limiter, a daily cron sweep). Proxies RSS, iTunes, chapters and transcripts, and stores encrypted sync blobs |
| Desktop | Tauri 2 shell around the same bundle |
| Public interfaces | `?rss=`, `?pod=`, `?ep=`, `?view=`, `?resume=1` links; OPML; JSON backup; Worker routes `/v1/feed`, `/v1/parse`, `/v1/sidecar`, `/v1/itunes`, `/v1/sync` |
| Deployment | A push to `main` deploys GitHub Pages once CI passes. A `v*` tag builds the installer and deploys the Worker |
| Critical flows | search → open show → play; resume; queue; download → offline playback; background sweep for new episodes; pair → sync → merge; backup → restore |

### Assumptions

- The public Worker serves clients older than this branch, so its responses have
  to stay compatible.
- The sync payload and the backup file are formats other devices already hold.
  Changing the meaning of their keys is a migration, not a fix.
- Element ids used by the smoke scripts are a contract.

## Baseline (before any change)

| Check | Command | Result |
| --- | --- | --- |
| Full gate | `npm run verify` | pass, 92 s |
| Client unit tests | `npm test` | 1564 passed in 108 files |
| Worker tests | `npm --prefix worker test` | 252 passed in 7 files |
| Smokes | `npm run smoke` | 125 / 125 |
| Dependency scan | `npm audit` (root, worker, desktop) | 0 vulnerabilities |
| Rust scan | `cargo audit` in `desktop/src-tauri` | 4 vulnerabilities (`serde_json` ×3, `url` ×1), 3 warnings |
| Secret scan | pattern search over the tree and history | nothing found |
| Bundle | `npm run build` | JS 233.34 kB (76.79 gzip), CSS 69.75 kB (12.57 gzip), precache 685.75 KiB |
| Screens | 16 screens × 3 widths × 3 themes | 144 captures, no page errors |

There were no failing checks to begin with.

## Reviewers

| Reviewer | Status |
| --- | --- |
| Author of this record | whole codebase, see Coverage |
| GPT-6.3 Astra Medium (Codex CLI) | completed, static reading only, 31 findings |
| Claude subagent A (playback, sync, storage, feeds, Worker) | pending |
| Claude subagent B (UI, accessibility, styles, CI) | pending |
| Gemini 4 Neon High (Antigravity CLI) | **unavailable**: `RESOURCE_EXHAUSTED (code 429): Individual quota reached`. No substitute was used |

## Findings

Severity is the one assigned here after checking the code; where a reviewer
rated it differently the text says so. Source: **S** own reading, **X** Codex.

### P0: security, data loss, crashes

| # | Finding | Source | Status |
| --- | --- | --- | --- |
| 1 | An `http://` address pasted into Search was not recognised as an address and was sent, token and all, as a search term to Apple, the Worker and the public proxies | X | open |
| 2 | A malformed backup (`{"pp_favs":"broken"}`) overwrote good data and reported success; a full disk left half a backup in place and also reported success | X, S | open |
| 3 | With storage blocked by the browser, `typeof localStorage` throws, and it ran outside the `try`, so the app died at boot | X | open |
| 4 | Downloads were filed under the bare episode id. Two shows that use the same `<guid>` overwrote or deleted each other's saved audio | X | open |

### P1: broken behaviour, races, error handling

| # | Finding | Source | Status |
| --- | --- | --- | --- |
| 5 | A queue item was removed before its audio was known to play; a dead enclosure ended the queue instead of moving on | X | open |
| 6 | An episode missing from a truncated listing was treated as gone and dropped from the queue | X | open |
| 7 | Clearing the queue while the next item was being looked up still started the cleared item | X | open |
| 8 | A new episode of a show that was already open said "not found" instead of refreshing the list | X | open |
| 9 | A self-closing `<title/>` (or any empty captured tag) swallowed the rest of the item, so the episode vanished | X | open |
| 10 | Automatic downloads ran inside the new-episode check; one stalled transfer kept "Checking…" on screen and blocked every later check | X | open |
| 11 | A finished download was written to whichever show was open by then, not the one it belonged to | X | open |
| 12 | Deleting downloads from Library or Settings, or through auto-delete, left "downloaded" marks on the open show | X, S | open |
| 13 | A downloaded episode could not be played once its show's cached feed was evicted or the publisher dropped the episode | X | open |
| 14 | A feed address containing `/id123456` opened an unrelated Apple show | X | open |
| 15 | Now Playing compared episode ids only, so moving between two shows with the same `<guid>` kept the old waveform, chapters and transcript | X | open |
| 16 | Backups left out the marker that says "oldest first" was chosen, so restoring turned the choice back into the automatic order | X | open |
| 17 | A synced "not played" mark did not reset the paused episode on the other device | X | open |
| 18 | The "resume when painted" request was not tied to a show; if it could not be honoured it later started playback in an unrelated show | S | open |
| 19 | Sync could send a blob the reading side refuses (over 1 MiB unpacked), or give up shrinking and send one the server refuses | X, S | open |

### P2: performance, accessibility, layout

| # | Finding | Source | Status |
| --- | --- | --- | --- |
| 20 | A sync snapshot could be pushed under a revision another tab had bumped meanwhile (Codex: P0; the next sync repairs it) | X | open |
| 21 | Theme, accent, text size, row height and language changed in another tab were stored but not applied | S | open |
| 22 | The Apple lookup's direct and proxy attempts had no time limit of their own | S | open |
| 23 | "Show more" was missing or stale when a list grew past the rendered window; rows kept stale positions, dates and lengths | X | open |
| 24 | Each step of a download repainted every row | X | open |
| 25 | `[` and `?` are single-key shortcuts with no way to turn them off (WCAG 2.1.4) | X | open |
| 26 | The dock's play button was relabelled "Play" by a language change while playing | X | open |
| 27 | In Arabic the waveform was mirrored twice, so its bars ran end to start | X | open |
| 28 | Grouped `-webkit-` and `-moz-` range selectors: browsers drop a rule with a pseudo-element they do not know, so the muted and high-contrast slider styles never applied | S | open |
| 29 | Buttons that change both their label and `aria-pressed` ("Mark as not played, pressed") announce the opposite of their state | S | open |
| 30 | Every `playing` update cleared and reloaded show notes, closing the panel being read | S | open |
| 31 | A transcript that failed to load could not be tried again | S | open |
| 32 | The installed app asks for the title-bar overlay but nothing keeps content clear of the window buttons | S | open |
| 33 | Focus rings drawn around headings that received focus from navigation, not from the keyboard | S | open |
| 34 | Page content showed between the dock and the tab bar | S | open |

### P3: maintainability

| # | Finding | Source | Status |
| --- | --- | --- | --- |
| 35 | `serde_json` and `url` in the desktop lockfile have published advisories with compatible fixes | S | open |
| 36 | The migration smoke's last step could pass without the saved copy ever being played | X | open |
| 37 | The privacy policy did not say that public proxies can see search terms | X | open |
| 38 | Retired `yt:` subscriptions showed as rows that do nothing | X | open |
| 39 | Four dialogs each carried their own copy of open, close and backdrop handling | S | open |
| 40 | Stale comments (`downloads.ts`, prune note, orphaned doc comment in `fatal.ts`) | S | open |

## Design direction

*Radio dial at night.* The identity is already there: warm charcoal, amber, a
frequency line. What weakens it is everything competing with it. So:

- **One amber thing per screen.** The primary action is a solid fill. Gradients,
  coloured glows and secondary buttons drawn as loudly as primary ones go.
- **Lists are lists.** Rows sit on the page, divided by space. Cards are for
  things that are separate objects, not for every row.
- **Three rooms, not three filters.** *Kor* (ember charcoal) for evenings, *Gece*
  (true black) for OLED, and *Gündüz* (paper) for daylight, each with its own
  surfaces, ink and elevation.
- **Motion answers a touch.** 130–240 ms, transform and opacity. The frequency
  line moves only while something is playing; the logo does not breathe.

## Coverage

| Area | Status |
| --- | --- |
| `src/` TypeScript, CSS, English dictionary | reviewed |
| The seven other dictionaries | partial: key completeness is enforced by types; wording not reviewed by a native speaker |
| `worker/` source, migrations, config | reviewed |
| `desktop/` own files | reviewed; the built shell was not run |
| CI workflows, Dependabot | reviewed |
| `scripts/` | reviewed: harness, screenshots, layout audit, migration; remaining smokes run, read in part |
| `docs/`, README, SECURITY, CONTRIBUTING, privacy policy | reviewed |
| Production site and Worker | skipped: no production access is needed for this work |

## Needs approval

- **Progress and played marks are keyed by the bare episode id** (Codex rated it
  P0). Two shows with the same `<guid>` share a position. The same keys are the
  sync payload and the backup file, so scoping them to a show changes a format
  other devices already hold. It needs a versioned migration across all paired
  devices.
- Major upgrades: TypeScript 7, Vitest 5, jsdom 31, `vite-plugin-pwa` 2,
  `@types/node` 26, and the rename of `@cloudflare/vitest-pool-workers`.
- Deploying the Worker. Worker fixes on this branch reach production with the
  next `v*` tag.
