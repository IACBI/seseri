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
| Public interfaces | `?rss=`, `?podcast=`, `?ep=`, `?view=`, `?resume=1` links; OPML; JSON backup; Worker routes `/v1/feed`, `/v1/parse`, `/v1/sidecar`, `/v1/itunes`, `/v1/sync` |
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
| GPT-6.3 Astra Medium (Codex CLI) | round 1: completed, static reading only, 31 findings. Round 2, the full diff: completed, 19 new findings, 21 of its first 31 resolved, 9 not, 1 deferred. Round 3, the changes since: completed, 13 findings |
| Claude subagent A (whole codebase, focus on playback, sync, storage, feeds, Worker) | round 1: completed, static reading only, 30 findings (4 P1, 15 P2, 11 P3). Round 2: 7 new findings, 28 of 30 resolved. Round 3: 5 new findings, no P0 or P1 |
| Claude subagent B (whole codebase, focus on UI, accessibility, styles, CI) | round 1: completed, static reading only, 50 findings (2 P1, 20 P2, 28 P3). Round 2: 8 new findings, 42 of 50 resolved, 7 in part, 1 not. Round 3: 5 new findings, no P0 or P1 |
| Gemini 4 Neon High (Antigravity CLI) | **unavailable** in all three rounds: `RESOURCE_EXHAUSTED (code 429): Individual quota reached`, resetting in 39 h, 37 h and 36 h 54 min. An earlier try failed with `a tool required the "read_file" permission that headless mode cannot prompt for, so it was auto-denied`. No substitute was used |

## Findings

Severity is the one assigned here after checking the code; where a reviewer
rated it differently the text says so. Source: **S** own reading, **X** Codex,
**A** and **B** the two Claude reviewers.

### P0: security, data loss, crashes

| # | Finding | Source | Status |
| --- | --- | --- | --- |
| 1 | An `http://` address pasted into Search was not recognised as an address and was sent, token and all, as a search term to Apple, the Worker and the public proxies | X | fixed |
| 2 | A malformed backup (`{"pp_favs":"broken"}`) overwrote good data and reported success; a full disk left half a backup in place and also reported success | X, S, A | fixed |
| 3 | With storage blocked by the browser, `typeof localStorage` throws, and it ran outside the `try`, so the app died at boot | X | fixed |
| 4 | Downloads were filed under the bare episode id. Two shows that use the same `<guid>` overwrote or deleted each other's saved audio | X | fixed |

### P1: broken behaviour, races, error handling

| # | Finding | Source | Status |
| --- | --- | --- | --- |
| 5 | A queue item was removed before its audio was known to play; a dead enclosure ended the queue instead of moving on | X | fixed |
| 6 | An episode missing from a truncated listing was treated as gone and dropped from the queue | X | fixed |
| 7 | Clearing the queue while the next item was being looked up still started the cleared item | X | fixed |
| 8 | A new episode of a show that was already open said "not found" instead of refreshing the list | X, A, B | fixed |
| 9 | A self-closing `<title/>` (or any empty captured tag) swallowed the rest of the item, so the episode vanished | X | fixed |
| 10 | Automatic downloads ran inside the new-episode check; one stalled transfer kept "Checking…" on screen and blocked every later check | X, A, B | fixed |
| 11 | A finished download was written to whichever show was open by then, not the one it belonged to | X | fixed |
| 12 | Deleting downloads from Library or Settings, or through auto-delete, left "downloaded" marks on the open show | X, S, A | fixed |
| 13 | A downloaded episode could not be played once its show's cached feed was evicted or the publisher dropped the episode | X | fixed |
| 14 | A feed address containing `/id123456` opened an unrelated Apple show | X | fixed |
| 15 | Now Playing compared episode ids only, so moving between two shows with the same `<guid>` kept the old waveform, chapters and transcript | X | fixed |
| 16 | Backups left out the marker that says "oldest first" was chosen, so restoring turned the choice back into the automatic order | X | fixed |
| 17 | A synced "not played" mark did not reset the paused episode on the other device | X | fixed |
| 18 | The "resume when painted" request was not tied to a show; if it could not be honoured it later started playback in an unrelated show | S, A, B | fixed |
| 19 | Sync could send a blob the reading side refuses (over 1 MiB unpacked), or give up shrinking and send one the server refuses | X, S | fixed |
| 41 | Opening an Apple show had one 10 s budget that its first attempt could use up, so the direct request and the archive fallback never ran, and a slow archive threw away Apple's list that had already arrived | A, B | fixed |
| 42 | Topic chips did nothing while the search box had text in it, and a topic that had failed to load reopened as a blank list | B, A | fixed |
| 43 | A finished automatic download never marked its row, and a tap fetched the whole file again | A | fixed |
| 44 | A playback failure was written on whichever show was being browsed and stayed there | A | fixed |
| 45 | A stored copy that will not decode was preferred over the working stream every time | A | fixed |
| 46 | A failed show-notes request was remembered as "no notes" for the session, and a refresh erased notes saved for offline reading | B | fixed |
| 47 | "Stop on this device" deleted the only local copy of the pairing code without asking | B | fixed |

### P2: performance, accessibility, layout

| # | Finding | Source | Status |
| --- | --- | --- | --- |
| 20 | A sync snapshot could be pushed under a revision another tab had bumped meanwhile (Codex: P0; the next sync repairs it) | X | fixed |
| 21 | Theme, accent, text size, row height and language changed in another tab were stored but not applied | S | fixed |
| 22 | The Apple lookup's direct and proxy attempts had no time limit of their own | S, B | fixed |
| 23 | "Show more" was missing or stale when a list grew past the rendered window; rows kept stale positions, dates and lengths | X, A | fixed |
| 24 | Each step of a download repainted every row | X | fixed |
| 25 | `[` and `?` are single-key shortcuts with no way to turn them off (WCAG 2.1.4) | X, A, B | fixed |
| 26 | The dock's play button was relabelled "Play" by a language change while playing | X | fixed |
| 27 | In Arabic the waveform was mirrored twice, so its bars ran end to start | X | fixed |
| 28 | Grouped `-webkit-` and `-moz-` range selectors: browsers drop a rule with a pseudo-element they do not know, so the muted and high-contrast slider styles never applied | S, B | fixed |
| 29 | Buttons that change both their label and `aria-pressed` ("Mark as not played, pressed") announce the opposite of their state | S, A, B | fixed |
| 30 | Every `playing` update cleared and reloaded show notes, closing the panel being read | S, A, B | fixed |
| 31 | A transcript that failed to load could not be tried again | S | fixed |
| 32 | The installed app asks for the title-bar overlay but nothing keeps content clear of the window buttons | S, B | fixed |
| 33 | Focus rings drawn around headings that received focus from navigation, not from the keyboard | S | fixed |
| 34 | Page content showed between the dock and the tab bar | S | fixed |
| 48 | Installed on iOS, every view started under the status bar; the wide layout dropped the side and bottom insets | B | fixed |
| 49 | The high-contrast rules never applied: the theme writes the same tokens inline | B | fixed |
| 50 | Contrast below 4.5:1: `--text3` on `--surface2` in the dark theme (4.44), the show name on the artwork wash (down to 2.8) | B | fixed |
| 51 | Focused and playing rows could land behind the dock and tab bar (WCAG 2.4.11) | B | fixed |
| 52 | Going back to Search focused a row that was scrolled out of sight | B | fixed |
| 53 | Every settings write, each step of the volume slider included, sampled the cover art again | A, B | fixed |
| 54 | Right and middle clicks on a seek bar moved playback | B | fixed |
| 55 | The title drift and the logo animation ran for ever (WCAG 2.2.2) | S, B | fixed |
| 56 | Settings buttons hid or disabled themselves while focused, dropping the keyboard position | B | fixed |
| 57 | Sync status and filter results were not announced (WCAG 4.1.3) | B | fixed |
| 58 | Arrow keys skipped episodes while show notes or the transcript had focus | B | fixed |
| 59 | Text fields under 16px make iOS Safari zoom in | B | fixed |
| 60 | The new-episode check had no pacing and ignored `Retry-After`, so a large library could spend the Worker's rate limit | A | fixed |
| 61 | OPML import kept `http://` feed addresses that the router then refused | A | fixed |
| 62 | The share button's label went stale while the episode played | A | fixed |
| 63 | "Continue listening" followed subscription order, not recency | A, B | fixed |
| 64 | Unsubscribing left the show's finds in the New rail, and its old mark announced the backlog on re-subscribing | S, B | fixed |
| 65 | Sync rewrote the row on every hide and, on a device with a wrong clock, on every sync | A | fixed |
| 66 | Smaller gaps: unnamed listbox and topic groups, a "Cancel" button that closes, unstyled primary buttons in two dialogs, right-to-left padding, stale labels after a language change, Enter in the pairing field, "0 B / 0 B", 0:00 total while paused | B | fixed |

### P3: maintainability

| # | Finding | Source | Status |
| --- | --- | --- | --- |
| 35 | `serde_json` and `url` in the desktop lockfile have published advisories with compatible fixes | S | fixed |
| 36 | The migration smoke's last step could pass without the saved copy ever being played | X | fixed |
| 37 | The privacy policy did not say that public proxies can see search terms | X, B | fixed |
| 38 | Retired `yt:` subscriptions showed as rows that do nothing | X | fixed |
| 39 | Four dialogs each carried their own copy of open, close and backdrop handling | S | fixed |
| 40 | Stale comments (`downloads.ts`, prune note, orphaned doc comment in `fatal.ts`) | S, A, B | fixed |
| 67 | Duplicate components that had drifted: two selects, two text inputs, two buttons, four chip-like controls | S, B | fixed |
| 68 | Exports with no caller outside tests or their own module | A | fixed, except `sleepTimerActive` and `local.clear`, which tests use |
| 69 | The list's early-load margin is measured against the viewport, not the scroller | A | fixed |
| 70 | SECURITY.md and the CSP comment contradict the code (stored tokens, framing) | A, B | fixed |

## Second round: the full diff

The same reviewers read the whole diff without seeing each other's reports. Every
claim was checked in the code. Each fix for behaviour has a test that fails on the
code before it, unless the row says otherwise. Source as above; the number in the
first column continues the list.

| # | Level | Finding | Source | Status |
| --- | --- | --- | --- | --- |
| 71 | P0 | Two tabs downloading the same episode id for two shows could write one file over the other: the claim on a key was per tab | X | fixed with a Web Lock per episode id |
| 72 | P0 | A backup whose positions, marks or skips were all unreadable replaced good history with nothing | X | fixed |
| 73 | P3 | An episode id containing a line break could spell another show's download key (rated P0; no real feed does this) | X | fixed |
| 74 | P3 | Id migration merged two histories when one episode's new id was another's old one (rated P1; Apple's ids and feed ids do not overlap in practice) | X | fixed: such pairs are skipped |
| 75 | P1 | A download cancelled in its first moments went on | X | fixed |
| 76 | P1 | "Open and play" still waiting for its show took over from an episode chosen after it | X, A | fixed |
| 77 | P1 | Offline, a new episode already stored by the background check was "not found", and a show with only downloads left could not be opened | X | fixed |
| 78 | P1 | A queued episode its show had dropped was removed from the queue although it was downloaded | X | fixed |
| 79 | P1 | A queued show that answered and then went quiet held up the queue for good | X | fixed: 25 s |
| 80 | P2 | A queued episode that never plays stayed queued, as intended, but ended auto-next after every episode | A | fixed |
| 81 | P3 | Pressing play offline sent the queued episode to the end of the queue | A | fixed |
| 82 | P1 | After one oversized sync, every later one was cut to the same smaller size | X | fixed |
| 83 | P2 | Unfollowing a show while it was being checked brought its episodes and its mark back | X, A | fixed |
| 84 | P2 | The Worker's "slow down" was heeded only by the lane that got it | X | fixed |
| 85 | P2 | The play button in Now Playing had no name until playback first changed | X, B | fixed |
| 86 | P2 | In forced colours the selected tab, filter, chapter and language lost to later styles; on a phone the playing row had no mark at all | X, B | fixed, checked on screen |
| 87 | P2 | The desktop dock was 84px tall where the page reserved 64px | X, B | fixed, checked on screen |
| 88 | P2 | A transcript that loaded on retry dropped the keyboard focus; Home sent it to a heading instead of a control | X | fixed |
| 89 | P3 | After Back, the next visit to Search focused an old result | A, B | fixed |
| 90 | P3 | The large cover was requested at the old size; the show name on the artwork wash was 4.1–4.3:1 with dark covers in the light theme | B | fixed |
| 91 | P3 | Without `color-mix` (Chrome before 111, Safari before 16.2) the bars had no background, and older `::backdrop` had no dimming | B | fixed; not run on those versions |
| 92 | P3 | Queue and download rows did not say the show, size or date to a screen reader | B | fixed |
| 93 | P3 | A sync that brought nothing still rewrote every list on the device | B | fixed |
| 94 | P3 | In Safari the language button reopened the menu it should close | B | fixed; not run in Safari |
| 95 | P3 | No test reached the merge after a sync conflict, and the migration smoke could pass on network audio | X, A | fixed |
| 96 | P3 | Documents that did not match the code | X, A, B | fixed |

Looked at and left:

- *A queued episode is removed before playback succeeds* (X, rated P1). It stays
  loaded in the dock, goes back into the queue if it fails, and is the episode its
  show resumes on after the app is closed.
- *Coming back from a pasted address shows an empty list* (B). The address stays in
  the box so that a typo can be corrected.

## Third round: the changes since the second

The last of the three rounds. All three reviewers that could run read the new
changes. Codex still rated three items P0; they are in the list of what was left,
with the reason.

| # | Level | Finding | Source | Status |
| --- | --- | --- | --- | --- |
| 97 | P2 | Two new tests used the lock manager of the newest Node, which CI's Node 22 lacks | A, X | fixed: the tests bring their own; run with and without one |
| 98 | P2 | A show listed from its downloads alone counted as loaded: no Retry, and opening it again did nothing | A, B | fixed |
| 99 | P2 | Offline, a queued episode that failed no longer gave way to a downloaded one (from the fix for 81) | A, B, X | fixed |
| 100 | P2 | A queued episode taken off the queue during the new download lookup started anyway | X | fixed |
| 101 | P2 | With its show already on screen and nothing else stored, a downloaded episode could not be opened offline | X | fixed |
| 102 | P3 | Where the browser refuses the download lock, the button did nothing | A | fixed |
| 103 | P3 | "Check now" queued behind a running check, and a waiting automatic download, ignored an unfollow | A, X | fixed |
| 104 | P3 | Backups with empty skips or a reserved show name still passed as readable | X | fixed |
| 105 | P3 | Forced colours: no visible focus on the chosen accent and in the language menu; the muted slider kept its theme colours | B, X | fixed; focus checked on screen |
| 106 | P3 | Hovering a primary button without `color-mix` removed its background | B | fixed; not run on those versions |
| 107 | P3 | The search button on an empty Home lost the focus when Home was drawn again | X | fixed |
| 108 | P3 | The migration smoke could read the time of the episode before | X | fixed: it reads the player itself |
| 109 | P3 | README promised a minimum of five cached feeds that the age limit does not keep | X | fixed |
| 110 | P3 | On a phone, a resume badge that wraps (Turkish, German, Russian up to 375 px) lay on the progress line under it | S | fixed: 3 px clear |

Looked at and left:

- *Without Web Locks two tabs can still race for a download key* (X, P0). Every
  browser the build targets has them on a secure page, and the offline store does
  not exist on any other.
- *An old download whose id happens to spell another show's key can be overwritten*
  (X, P0). The id would have to be that show's feed address, a line break and one of
  its episode ids.
- *Skipping overlapping ids leaves old marks on another episode* (X, P1). It needs a
  feed whose own ids are Apple's ids for different episodes of the same show.
- *A backup with some broken entries restores the rest* (X, P0). Restoring replaces
  what is on the device; one unreadable entry is no reason to refuse the others.
- *A feed refused with "slow down" still tries the Worker's second route* (X). One
  extra request per feed; the next feeds wait.

## Result

Same machine and commands as the baseline, on the last state of the branch.

| Check | Before | After |
| --- | --- | --- |
| `npm run verify` | pass | pass |
| Client unit tests | 1564 in 108 files | 1701 in 113 files |
| Worker tests | 252 | 252 |
| Smokes | 125 / 125 | 125 / 125 |
| Client against a local Worker, `node scripts/smoke-p4-worker.cjs` | not run | 8 / 8 |
| `npm audit` (root, worker, desktop) | 0 | 0 |
| `cargo audit` | 4 vulnerabilities, 3 warnings | 0 and 0 |
| `node scripts/audit-layout.cjs --quick` | 0 errors, 36 warnings | 0 errors, 36 warnings |
| Main script | 233.34 kB (76.79 gzip) | 245.58 kB (81.50 gzip) |
| Styles | 69.75 kB (12.57 gzip) | 69.94 kB (12.70 gzip) |
| Precache | 685.75 KiB | 704.24 KiB |
| Screens, 16 × 3 widths × 3 themes | 144, no page errors | 144, no page errors |

The smokes ran just before the last change, which is one padding value (110). The
script grew by 5 % with the code for these fixes.

Measured afterwards in headless Chrome: 4.2.25 against `main` with the upgrades
below, same made-up feeds, same machine.

| Measure | 4.2.25 | After |
| --- | --- | --- |
| Main thread while Now Playing is open and playing, two runs | 303 and 310 ms per second | 43 and 50 ms per second |
| Animations that never end on that screen | 144 | 0 |
| Episode row updates during one download of 40 chunks | 1032 | 112 |
| Cover art samples while the volume moves 50 steps, two runs | 39 and 49 | 0 |
| Start-up, CPU slowed 4×, median of 12: first paint / largest paint | 880 / 1440 ms | 868 / 1444 ms |
| Start-up, the same runs: layout and style time | 848 ms | 583 ms |

Start-up is not faster to the eye.

Changed with the behaviour they test: the sync smoke makes a real change before it
forces a conflict, the migration smoke reads the player and blocks the audio host,
the marquee test expects one pass, and the Home focus test expects the search
button. No test was removed or skipped.

Not verified: real Safari and iOS, Firefox, browsers without `color-mix`, a screen
reader, the built Windows app, and the deployed site and Worker (`smoke-live`).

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
- **Motion answers a touch.** 150–300 ms, transform and opacity. The frequency
  line moves only while something is playing, apart from one ripple when it
  appears; the logo does not breathe.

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

- **Progress and played marks were keyed by the bare episode id** (Codex rated it
  P0). Approved and fixed after 4.2.26, without the format change expected here:
  `src/storage/history-key.ts` puts the show on ids that are only unique within
  it, decided from the id alone so every device agrees, and sync and backups carry
  the result as one more opaque id. What is stored under a plain id is read until
  the show has its own, and never deleted.
- Major upgrades. Approved and merged after 4.2.26: Vitest 5 with
  `@cloudflare/vitest-plugin`, `vite-plugin-pwa` 2, and Node 24 in CI with its
  types. Held: jsdom 31 (19 tests fail, most of them about focus; cause not
  known), TypeScript 7 (`typescript-eslint` supports versions below 6.1) and
  `@types/node` 26 (the types follow the Node version CI runs).
- Deploying the Worker. Approved; deployed with `v4.2.26`.
