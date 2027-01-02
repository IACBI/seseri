# Changelog

> **Versioning.** The patch number moves one step at a time and runs up to 99;
> reaching 100 rolls into the minor instead — `4.1.99` → `4.2.0`. Releases are
> not semver-major-bumped for feature work.

## 4.2.27 — 2027-01-02

- **Two shows that number their episodes alike no longer share a position or a
  "played" mark.** An id that only means something within its show ("1",
  "episode-12", a date) is now kept with the show. Addresses, UUIDs and Apple's
  numbers stay as they are. Positions and marks you already have are still read;
  nothing is deleted, and sync and backup files keep their format.
- The site, the Worker and the installer are built on Node 24, and the tests run on
  Vitest 5. `vite-plugin-pwa` 2 builds the same files as version 1 did.

## 4.2.26 — 2027-01-02

A full audit of the app, the Worker and the Windows shell. `AUDIT.md` lists every
finding and how it was checked.

### Your data

- **Two shows that number their episodes alike no longer share a download.** One
  show's file could play for the other, and deleting one deleted both.
- **A backup is written in full or not at all.** One that ran out of storage
  half-way left a mix of old and new. A damaged one could empty your history: a
  file whose lists or history cannot be read is now refused, and single broken
  entries are skipped.
- **A browser that blocks storage shows the app,** not a blank page.
- **Sync writes only when something changed,** and a device with a wrong clock no
  longer rewrites the copy on every visit. Stopping sync on a device asks first:
  it deletes the only local copy of the pairing code.
- Clearing the queue asks first.

### Playback and feeds

- A slow or refusing server no longer uses up the time meant for the next route,
  so more shows open when one source is down.
- A feed with an empty tag such as `<title/>` is read correctly. What followed the
  tag used to be lost.
- Checking many shows for new episodes waits when the Worker asks it to, instead
  of reporting the rest as unreachable.
- A downloaded file that will not play falls back to the stream.
- A playback error stays with the show it belongs to.
- Offline, a show opens with the episodes you downloaded even when nothing else of
  it is stored, and a queued episode plays from its download.
- A queued episode that will not play no longer stops auto-play; the show you were
  on goes on.
- "Continue listening" lists what you heard last first.
- A transcript or show notes that failed to load can be tried again.
- Unfollowing a show also clears its episodes from the new-episode list.

### Look

- **Three themes with their own palettes:** warm charcoal, paper, and true black.
  Text meets 4.5:1 on every surface in all of them.
- One solid button per screen. Buttons have no gradients or glows, only the two
  bars over a list still blur what is behind them, and queue rows and settings
  are plain lists. Now Playing keeps its tint from the artwork.
- The dock sits flush with the edge, its seek line along the top.
- Empty screens say what to do next. A show without artwork gets a plain tile.
- Motion ends: a long title drifts once, and the brand mark stands still. The
  frequency line above the dock was decoration and is gone.

### Accessibility

- **Keyboard shortcuts can be switched off** in Settings → Playback.
- Back returns to where you were on the page, with focus on the row you opened.
- Arrow keys scroll show notes, chapters and the transcript instead of changing
  the episode.
- Focused rows no longer hide behind the dock. High-contrast
  settings apply, and Windows contrast themes show what is selected and playing.
- Right-to-left: the waveform runs the right way.
- On iOS the installed app starts below the status bar, and text fields no longer
  make Safari zoom in.
- The installed app no longer draws under the window buttons on desktop.

### Privacy

- **An `http://` feed address pasted into Search is no longer sent out as a search
  term.** It went to Apple, the Worker and any public proxies you allow, with the
  subscriber's key if it held one.
- The privacy policy and the setting now say that public proxies, when you allow
  them, can see what you search for as well as the feeds you open.

### Windows app

- Updated `serde_json`, `url` and `tokio`, which had published advisories.

## 4.2.25 — 2026-12-26

Privacy, automatic downloads and languages. The website, and with it the Windows
app, already runs these changes.

### Privacy

- **A paid feed's address no longer shows in the address bar.** It holds the
  subscriber's key, and it stayed in the browser's history and went to the web
  host on every reload. A random key stands in for it now, which opens the show
  only in this browser. Entries already in the history stay until you clear them.
- **The Worker keeps no log of requests.** Cloudflare recorded the listener's IP
  address and the sync id with each one. What the Worker itself reports is still
  kept.

### Fixed: new episodes

- **Automatic downloads take the newest episodes.** With more than five new ones,
  the oldest were downloaded. A serial still gets its earliest new episodes, the
  ones heard first.
- The new-episode list on Home follows the same order, and drops the oldest when
  it is full, not the newest.

### Fixed: languages

- **A browser in a language Seseri lacks gets English, not Turkish,** unless its
  list holds another language Seseri has. If you got Turkish this way before, it
  is saved as your language; change it in Settings.
- A first visit no longer shows Turkish until its own language has loaded.
- Texts corrected in Arabic, French, German, Japanese, Russian and Spanish. Error
  messages there now also say what to do. In Japanese, the question before
  clearing progress could be read as sparing this device.

### Running your own Worker

- **New pairings stop at 250 MiB of sync data, not 1 GiB.** A free D1 database is
  full at 500 MB, before the old limit was reached. `SYNC_MAX_BYTES` raises it on
  a paid plan.
- No D1 migration is needed.

## 4.2.24 — 2026-12-25

An independent review of the code, and the fixes it led to. The website, and with
it the Windows app, already runs them.

### Fixed: playback

- **What plays next no longer changes when you go back to the show.** Opening the
  page of the show that is playing put its list back in the default order, with
  any filter typed for another show still applied, and next followed that list.
- **An episode the system paused stays paused.** After unplugged headphones or a
  call it could start out loud by itself: on returning to the app, when a copy
  made in the background was ready, or when the stream stalled.
- Changing the order of a list while its stored copy is being refreshed is no
  longer undone.

### Fixed: downloads

- **Deleting a download deletes the one you chose.** If the list changed while the
  question was open, another episode's file was deleted.

### Fixed: sync

- **Deleted server data stays deleted.** Another device still paired used to upload
  its own copy again. Now it stops syncing, says why, and keeps what it has; the
  old code pairs with nothing. The server remembers the deletion for 180 days, so
  a device away for longer can still upload its copy.
- **"Delete server data" says so when it fails,** and keeps the code for another
  try. It used to report success either way.
- Deleting waits for an upload under way, which could store the data again
  afterwards.
- An answer that arrives after pairing with a new code no longer counts for the new
  pairing, which could leave it on "Sync failed".

### Interface

- The blur behind the tab bar and the dock is back in Chrome. The site had lost it
  with the move to Vite 8.

### Release tooling

- **The site is published only after every check has passed.** It used to go out
  beside them, and twice did so with failing tests.
- The app is built with Vite 8, for the same browsers as before, and linted with
  ESLint 10. The Worker runs on Hono 5. The patched `glob` and `minimatch` close
  the two open advisories in the build tools.
- The Worker change needs no D1 migration.

## 4.2.23 — 2026-12-25

A review of the whole app: security, stored data, playback, the Worker and the
interface.

### Privacy

- **A link to a private feed asks before it is shared.** Paid services put the
  subscriber's own key in the feed address, and a share link carries it. The
  app now says so first. Substack's form, where the key follows `/private/`, is
  recognised too, so such a feed is never sent to a public proxy or kept in the
  shared cache.
- The crash report no longer contains the address of the feed that was open.
- The privacy policy says that chapters and transcripts may come through
  Seseri's server, and that some services write a key in a form the app cannot
  recognise.

### Fixed: your data

- **"Clear all data" clears everything.** The page used to save its old state on
  the way out and put it back. The question now names all that is deleted:
  subscriptions, queue, downloads, progress and settings.
- **"Clear all progress" stays cleared,** and reaches your paired devices instead
  of coming back from them; the question says so. A history of more than 1,500
  episodes can still partly return.
- **Two open windows no longer overwrite each other.** Subscriptions, queue,
  marks, settings and pairing follow a change made in the other one. A new
  theme or language shows there after a reload.
- **Sync keeps the change you made last.** Something undone within a minute used
  to come back. Large histories are trimmed to fit the server's limit instead
  of being refused, and a blank name or cover no longer replaces a filled one.
- **Marks and the new-episode list follow** when a show moves from Apple's episode
  list to its own feed. When a long show's feed is down, the archive already on
  the device stays instead of shrinking to Apple's part of it.
- Episodes whose addresses differ only after the `?` are no longer taken for one
  another.
- Backups include the last episode played in each show.

### Fixed: playback

- **Play brings back an episode that failed to load,** in the app and on the lock
  screen, from where it stopped.
- **The buttons do what they show while a stream reconnects.** Pause, stop, next
  and speed were lost or reversed at that moment. A regained connection now
  restarts only audio that was waiting for it.
- **A queued episode that cannot be reached is passed over and stays queued,** and
  the queue no longer replaces something you have just started.
- An ending counts for the episode that ended, not for the one started just
  after it. Replaying an episode that ended at its skipped outro starts from the
  beginning.
- An audio file that cannot be decoded gives an error message instead of
  silence.
- The sleep timer does not count time the page spent frozen while paused.

### Fixed: offline and downloads

- **The app opens offline after a single visit.** The first visit used to leave
  nothing stored. An update downloads only the files that changed.
- A download reuses the copy made while playing. If the connection drops, the
  message says so and no new tab opens.
- A download belongs to the show it came from, so another show that happens to use
  the same episode id no longer plays it.
- Downloads from hosts that do not state a size count towards the storage shown
  in Settings.

### Fixed: shows and episodes

- **Chapters and transcripts load from hosts that used to block them,** through a
  new Worker route, `/v1/sidecar`, that returns nothing else.
- **A few closed tabs no longer leave everyone with "busy" errors.** They could use
  up the Worker's shared budget until it restarted.
- Episodes released on the same date follow the feed's own numbering, and one
  dated in the future no longer hides newer ones on Home. One slow host no longer
  holds up the check for new episodes.
- Show notes load for shows opened through Apple. Feeds encoded in UTF-16 open.

### Interface

- **Library:** pressing a downloaded episode plays it, deleting one asks first,
  and the play queue opens from a button beside the title, even when nothing is
  playing.
- **Phones and small screens:** filter and topic chips are 44px to the touch, and
  Settings, the play button and the dock title fit at 320px.
- **Right-to-left:** titles read in their own direction in every language, and in
  Arabic the playhead and chapter marks sit where they belong.
- **Wording:** counts use the right plural in every language, and accent colours
  have translated names.
- A custom sleep time left empty is marked as invalid; it used to stop playback
  a minute later.

### Performance

- **Less work while something plays.** A title drifting across the dock no longer
  repaints on every frame. The wordmark shines twice and then rests, instead of
  for as long as the page is open. Nothing drifts on a closed Now Playing sheet
  or in a hidden tab.
- **Scrolling a long show does less work.** The list adds rows as you go; each batch
  used to rebuild every row before it.

### Accessibility

- Marking, queueing, downloading, dismissing or searching keeps keyboard focus in
  place instead of sending it to the top of the page.
- A running download is announced as a button that cancels it, with its progress.
  Search says how many shows it found, and a queued episode's button says it
  will remove it.
- Dialogs return focus to where it was, and a second dialog opened right after
  another no longer answers itself.

### Security

- **The Windows app grants its page no Tauri permissions.** The page is the live
  site and never needed any.
- **Reset and updates touch only Seseri's own storage.** Other apps on
  `iacbi.github.io` share the same browser storage and used to lose theirs.
- The Worker refuses private addresses written in other forms (a trailing dot,
  6to4, local-use NAT64, `198.18/15`). A hostile feed that kept the parser busy
  for 35 seconds now takes under 0.2.
- Both npm lockfiles and the desktop one are past the advisories that had a
  usable fix. Four moderate ones remain, in build tools only.

### Release tooling

- The Windows installer is built without a token that can write releases; a
  separate job drafts the release.
- Dependabot also watches npm and cargo, once a month. The sync smoke runs beside
  the others in CI.
- The Worker deploy applies a new D1 migration, `0002_sync_size_index.sql`, which
  only adds an index. The rate limiter no longer holds a busy client far below
  its budget, and its pairing records are deleted when their hour ends.
- `npm run format` is gone: it rewrote files nobody had touched.

## 4.2.22 — 2026-10-31

### Fixed

- **A serial opened from Search starts at episode one again.** Apple's
  listing says nothing about whether a show is a serial, and the app read the
  show's own feed only when Apple's list was cut short — so a serial of up to
  300 episodes opened newest-first under the new "by podcast" order. Its feed
  is now read for the show type and description whenever Apple gives one,
  with a four-second limit so a slow host never holds the page. The background
  check for new episodes skips that read and keeps what opening the show
  learned.
- **A topic opened from Home is not overwritten by an earlier search.** A
  slow search left running when a topic was tapped could finish afterwards and
  replace the topic's shows with its own "no results" or error.

## 4.2.21 — 2026-10-31

### Changed

- **The waveform is the episode's real sound.** The Now Playing line used to
  be a random shape seeded by the episode id. It now measures the audio: one
  short window per bar, spread through the file and decoded on the device, so
  loud and quiet stretches show where they are. A downloaded episode is read
  from the device; a streamed one costs under a megabyte of ranged requests,
  and only when the sheet is open and the "prefetch audio" setting allows a
  transfer on this connection. Cover art embedded in the file (one real
  episode carried 5.6 MB of it) is skipped. Audio that cannot be decoded in
  pieces, such as AAC, keeps a flat line rather than an invented shape.
  Measurements are kept, so a second visit draws at once.
- **Each show opens in its own order.** The default sort is now "by podcast":
  a serial (`<itunes:type>serial`) starts at episode one, everything else at
  the newest. An oldest-first default saved by an earlier version, which was
  only the old default, moves to the new one once; choosing oldest-first again
  sticks. The scanner and the Worker now read the show type and description.
- **The podcast page.** The header shows what the screen that opened it
  already knew (name, artwork, episode count) while the feed loads, instead of
  "—" and "0 episodes". Subscribe is a labelled button ("Subscribe" /
  "Subscribed") rather than a bare star. The show's description sits under the
  header, three lines with "Show more". The status strip only appears when it
  has something to say.
- **Episode rows on phones.** The title takes the full width and the actions
  sit on the date line, so titles are no longer two clipped lines of three
  words.
- **Home always offers a way in.** Until something is subscribed, Home shows a
  search button and the topic chips; a topic opens Search on that topic.
- **Copy.** Turkish uses one word for a show ("podcast"), "Başlıklar" for
  chapters, and error messages say what to do next. English uses sentence
  case. New strings are translated into all eight languages.

### Fixed

- **Elements marked hidden stay hidden.** Any CSS rule that set `display` beat
  the browser's own `[hidden]` rule, so the Library showed the Downloads panel
  under Subscriptions, and an unpaired device showed "Sync now" and "Delete
  server data". Fixed once for the whole app; the shell and sync smokes check
  every view.
- Disabled buttons look disabled.

### Accessibility

- Search, filter and sync-code fields are labelled; settings selects name
  their row and description; settings and Home sections are headings.
- A Library row is one button plus the star, instead of a button inside a
  button.
- Chapter and transcript lists mark the current item; skip buttons say how
  many seconds they skip; the sleep timer's "+5" is labelled.
- Removing from the queue keeps keyboard focus in the list; the language menu
  closes when focus leaves it; error toasts are announced.

## 4.2.20 — 2026-10-31

### Fixed

- **The sidebar no longer moves the page.** Pointing at the collapsed rail
  opened it over the page, but clicking it to pin it open pushed everything to
  the right, and the icons and destinations jumped a few pixels as well. On any
  window wide enough for both, the page now keeps one place whether the rail is
  collapsed, peeking or pinned, and the icons sit still in every state. Only a
  narrow window still slides the content when collapsing, since making room is
  what collapsing is for there. The shell smoke checks it.

## 4.2.19 — 2026-10-31

### Privacy

- **Private feed tokens no longer reach the Worker's logs.** The app asks the
  Worker for a feed with the feed's address in the query string, and a paid
  feed's address carries the subscriber's token. With logging on, Cloudflare
  kept that full URL. The Worker now redacts query strings from its logs, which
  keep only the path and status of each request.
- **The privacy policy describes the app as it is today.** It said the
  typefaces load from Google Fonts (they are self-hosted) and that feeds go
  through public proxies by default (those are off unless switched on, and
  feeds go through Seseri's own server). It now also covers what the server
  sees and logs, the rate-limit counter, the encrypted optional sync, and
  IndexedDB and downloads on the device.

### Fixes

- The intro and outro dialog's two selects are 44px tall on desktop as well,
  the project's minimum for a target; they were 36px there.

### Docs

- README, CONTRIBUTING, SECURITY and the release notes for maintainers were
  checked against the code and corrected: the smoke count, the files a release
  bumps, what fails on an `innerHTML` slip, when CI runs, the frames wording in
  the CSP summary, and the `tests/` folder in the layout tree. The layout audit
  now also measures the intro and outro dialog.

## 4.2.18 — 2026-10-31

### Fixes

- **Scrubbing near the end no longer skips the credits by mistake.** With an
  outro skip set, a short scrub or a drag on the waveform across the start of
  the credits was read as playback reaching them: the episode ended, was
  marked heard and the queue moved on. A seek is now told apart from playback,
  so going into the credits by hand always plays them.

## 4.2.17 — 2026-10-31

### New

- **Skip a show's intro and outro.** The scissors on a show's page sets how
  much of the opening and the closing to skip, from 5 seconds to 3 minutes, and
  it applies to every episode of that show. A new episode starts past the
  jingle; one resumed further in starts where it was left. Playing into the
  credits ends the episode as running out of audio does — marked heard, then
  the queue, auto-next or the end-of-episode sleep timer — and when nothing
  comes next the credits stop instead of playing on. Skipping into the credits
  on purpose plays them, and an episode too short for the trims (a trailer)
  plays whole. Settings counts the shows that skip and resets them; the JSON
  backup carries them.

### Fixes

- On phones narrower than 404px the show's action buttons move to their own
  row, so the title is no longer cut mid-word next to them.

### Release tooling

- The Worker deploy secrets now live on the `worker-production` environment,
  which only `main` and release tags can use. A new headless check plays real
  audio through the intro and outro skip on every push.

## 4.2.16 — 2026-10-31

### Security

- **Sync pairing is capped per IPv6 /48, not only per /64.** A server rented
  with a /56 or /48 counted as hundreds or thousands of addresses, enough to
  fill the sync table and lock everyone out of new pairings. One /48 now gets
  twenty new pairings an hour between all of its addresses.
- **The browser-enforced HTML check reads markup as the browser does.** The
  Trusted Types policy matched text patterns, which `<svg/onload=…>` and an
  entity-encoded `javascript:` slipped past. It now parses the markup and
  refuses any handler attribute or script URL in what was actually built. No
  feed data reaches that check today; it is the net under future mistakes.

### Speed

- **Show notes on long archives come back in a fraction of the time.** The
  Worker found one episode's notes by reading the whole cached list — 13 ms
  per request on a 20,000-episode archive, over Cloudflare's free CPU
  allowance. It now keeps a small index and answers in 3 ms.
- **When the Worker has dropped a show's notes from its cache,** it rebuilds
  them once instead of on every request for the next quarter hour, and never
  attaches one episode's notes to another.
- **Opening a very large feed without the Worker stutters less:** two
  full-page stalls during the first render are gone (measured on an 18 MB
  feed: long-task time down a third, the longest frozen frame from 159 to
  99 ms).

### Release tooling

- Release tags now deploy the Worker too, after its tests, and check the live
  URL afterwards. Until now a Worker fix waited for someone to deploy it by
  hand.

## 4.2.15 — 2026-10-31

### The dock

- **The frequency line no longer runs through the transport buttons.** The
  mini player's animated line sat on top of the back, play, forward and expand
  buttons; the dock now reserves its own strip for it, at every width.

### Fixes

- **A restored backup survives the reload.** The page's exit-time write put the
  old settings and positions back over the restored ones.
- **Feeds and searches that never answer end in an error** with a retry,
  instead of "Loading…" for ever, and the reason is shown in your language.
- **Playback:** a failed recovery no longer restarts from 0; the sleep timer's
  pause is not "recovered"; the wake lock is released when playback stops;
  a quick next-then-previous keeps the right title; the show's own speed is
  not overridden when the default speed changes; Space on a `<summary>` and
  shortcut keys inside a dialog no longer act on playback.
- **Keyboard:** Alt/Cmd+arrow stays the browser's Back/Forward in lists, tabs
  and the seek bars; the new-episode dismiss button takes its own Enter/Space.
- Episode rows relabel when the language changes; episodes with unreadable
  dates no longer scramble the list; a pasted feed URL containing "guid…" is
  not read as an Apple id; a shared link to an episode newer than the cached
  feed still plays; the tab title returns after leaving a show; "Check now"
  waits for a sweep that is already running instead of saying "nothing new";
  unsubscribing from the confirm dialog acts on the show it was opened for.
- Corrupt stored values of the right JSON type but the wrong shape (positions,
  sleep timer, subscription stamps) no longer stop saving or arm a bad timer.

### Layout and readability

- Controls that were 36–40 px are 44 px under a finger; the queue buttons,
  settings labels, colour swatches and volume slider reach their promised
  targets.
- At 320 px: a long word in a Home tile, a bare URL in show notes, the podcast
  header actions, the sort/filter bar and episode dates no longer get cut off
  or push the page sideways. The offline banner no longer covers the top of
  the page.
- Accent text stays readable on tinted washes and on the primary button's
  gradient; skip and sidebar glyphs mirror in right-to-left; the closed
  sheet's waveform stops animating; an episode that cannot be played says so.

### Tooling

- `scripts/audit-layout.cjs` measures overlaps, clipping, small targets, text
  under 12 px and sideways scroll across 9 viewports, 3 themes, 2 font sizes
  and 6 languages. Dead helpers and the unused Android, iOS and Microsoft
  Store icon sets were removed.

## 4.2.14 — 2026-10-30

### Sync resumes where the other device stopped

"Sometimes the other device is wrong" had several causes, all fixed:

- **A device left open never pulled.** A tab or desktop window that sat in the
  background while the phone played kept the old position until it had
  something of its own to push. Returning to the app now syncs.
- **A paused, loaded episode ignored the newer position** and, on play, pushed
  its older one over it everywhere. It now moves to the other device's
  position.
- **Switching episodes saved the old episode's position under the new one,**
  and a seek or a resume restamped an unchanged position as new, beating the
  other device's real progress.
- "Mark unplayed" is no longer undone by the other device's copy of the
  position; finishing an episode with an empty queue no longer wipes the
  queue the other device built; a pause syncs in 3 s instead of 30 s; a second
  tab no longer writes stale positions back on hide.
- The server's clock is trusted only within ±24 h, a replayed older copy of
  the row is detected and left alone, and decompression is capped.

### Readability and contrast

- **Every accent colour now reads on its own buttons and on the light theme.**
  Button text is chosen by measured contrast, and text, links, focus rings and
  toggles use an accent "ink" that is darkened where the accent is too light
  for the page — all seven accents reach 4.5:1 in Light, Dark and OLED (unit
  tested). The pairing code, unreadable in the dark themes, is plain text now.
- Inputs, selects, buttons and toggles have edges that reach 3:1; green, red
  and yellow messages are themed for the light page; listened episodes keep
  readable dates.
- The smallest text is 12 px (was 10.5), the skip seconds are larger, and
  `prefers-contrast` and Windows High Contrast are supported.

### Controls, layout and the player

- Touch targets are 44 px across the dock, the sheet, episode rows, Home and
  Settings, and the mini progress bar is easier to hit.
- A downloaded episode has its own icon instead of a second green tick, and
  removing the file asks first. The subscribe star is outlined or filled, and
  announces its state. "Add to queue" and "open queue" have different icons.
  Destructive settings sit apart from the frequent ones.
- **Back closes the Now Playing sheet** instead of leaving the page, and Esc
  closes it even after a click on its artwork. The sleep and speed controls
  are labelled. The sheet's first opening no longer stutters (worst frame
  111 ms → 14 ms, median of headless runs). Long titles in the dock fade at
  the edge rather than cutting a letter.
- Landscape notches are respected; Arabic gets mirrored seeking keys and
  padding.

### Faster, smaller, stricter

- Six of the eight languages load on demand: the main bundle is 199 kB
  instead of 269 kB (67 kB gzip instead of 87). The first-visit install
  download halves (1228 → 622 KiB), and the first-paint fonts are preloaded.
- The Worker's `/v1/parse` no longer parses every episode's show notes to
  serve a page or one episode's notes.
- **Trusted Types are enforced**: the rule that `innerHTML` only ever gets
  constant markup is now checked by the browser. A framed copy of the app only
  offers a link to open itself.
- The Worker limits how many sync pairings one address can create (5 an
  hour), drops copies never updated after 7 days, caps the table, allows only
  ports 80/443 and pins iTunes redirects, and sends a sandboxing CSP with every
  proxied response.
- Dead code removed: unused exports, i18n keys, CSS properties and icons.

## 4.2.13 — 2026-10-23

### Security review follow-ups

An outside review of the repository raised two medium findings and three
hardening items. One finding held, one did not reproduce, and all three
hardening items are done:

- **The Worker's `Origin` check was described as more than it is.** Any
  client can send `Origin: https://iacbi.github.io`, so the header never stopped
  `curl` from using `/v1/feed` as a general fetcher. The check stays as browser
  CORS policy, and `SECURITY.md` no longer calls it a limit. What narrows the
  endpoint now is the body itself: `/v1/feed` answers 415 unless the document
  begins with an `rss`, `feed` or `rdf:RDF` root (after a BOM, declaration,
  comments and DOCTYPE), and a refused body is never edge-cached.
- **Show notes do not fetch what they point at, and now a smoke proves it.**
  The review expected `DOMParser` to load images and frames in an episode
  description before they are filtered out. Measured in Chromium, it loads
  none, as the HTML spec says for a document with no browsing context.
  `smoke:shownotes` serves a description full of load-bearing elements aimed
  at a probe host and fails on a single request to it.
- **The Pages build no longer holds write tokens.** `npm ci` and the build run
  in a job with read-only permissions, and only the deploy step gets
  `pages: write` and `id-token: write`.
- **The dependency audit blocks.** High and critical runtime advisories now fail
  CI instead of being logged.
- Vite 7.3.6 → 7.3.7 and Hono 4.13.7 → 4.13.13, both for advisories. The Hono
  one is in `serveStatic`, which the Worker does not use.
- Dev-only dependencies brought past their advisories (vitest 4.1.12,
  brace-expansion, source-map-js). The Worker's `package.json` now carries
  `overrides` for `undici` and `sharp`: miniflare, even at its latest, pins
  versions with known advisories. Neither ships in the deployed Worker; drop the
  overrides once miniflare moves past them.

## 4.2.12 — 2026-09-28

### Three layout faults the new screenshots showed

Regenerating the screenshots — the three in the manifest are what people see
when they install the app — turned up three faults, all older than this
release:

- **A gap in the phone's tab bar.** The spacer that exists to push Settings to
  the bottom of the desktop rail was an empty fifth slot on a phone, and
  `space-around` gave it a share of the bar. The tabs were also as wide as
  their labels, so their centres drifted with the language. They are four equal
  columns now (98 px apart at 390 px, in all eight languages; "Einstellungen"
  still fits at 320 px).
- **Settings was never at the bottom of the desktop rail.** The same spacer had
  no room to grow, because the list it sits in was only as tall as its items;
  Settings sat straight under Library. It is pinned to the bottom now, expanded
  and collapsed, and a window too short for the list still scrolls instead of
  overlapping.
- **The resume badge was cut to two letters on a phone.** "15.06.2026 · 52dk ·
  kaldığın yer" does not fit one line on a phone, and the badge was the part
  that got clipped — in 14 of 20 language × width combinations measured. The
  line now wraps and the badge moves under the date when it has to.

## 4.2.11 — 2026-09-27

### iTunes stops taking the long way round while Apple refuses the Worker

Apple is refusing iTunes requests from Cloudflare's egress — `403` on
lookups, `429` on search — and has been since at least 4.2.10's release; the
4.2.9 Worker code gets the same answer, so it is not anything the Worker does.
The app already fell back to asking Apple directly from the browser, so search
and opening a show kept working, but every one of those calls went to the
Worker first, waited for its refusal, and only then went to Apple.

When the Worker reports that Apple refused it (or that its own rate limit is
spent), the app now goes straight to Apple for the next 30 minutes, then tries
the Worker again — so its edge cache comes back as soon as Apple relents. A
Worker that cannot be reached, or an error that is not Apple's refusal, is not
remembered. Checked in a real browser against a Worker giving exactly the
deployed one's answer: three searches used to reach it three times, and now
reach it once.

## 4.2.10 — 2026-09-27

An audit of the whole codebase. The playback, transcript, sync, archive,
download and feed-cache fixes below each have a test that fails against 4.2.9
and passes now; the storage and sync ones were also checked by breaking the fix
on purpose and watching the test catch it. Of the hardening items only the
sync-upload cap has a test of its own, and it passes against 4.2.9 too: what
changed there is memory, which a status code cannot show.

### An episode could start at another episode's saved position

Loading an episode attaches a one-shot `canplay` listener that restores its
saved position. Moving on before that event arrived left the listener attached,
and it then ran on the *next* episode's `canplay` — seeking it to the previous
one's position. Tapping a second episode while the first was still loading was
enough. The recovery/prefetch source swap had the same shape with
`loadedmetadata`, and could start the next episode playing. Both listeners now
check that the element still holds the source they were attached for.

### The background copy restarted a paused episode

When the prefetched local copy finished downloading, playback was switched over
to it and always resumed — so pausing during a long download meant the episode
started playing again on its own minutes later. The switch now keeps playing
only if the listener still wants playback.

### The transcript panel stuck on "loading"

Every episode with a transcript added its own listener to the panel and none
was removed. Opening the panel on the second such episode ran the first one's
loader, which claimed the panel, fetched the wrong transcript and threw it
away; the right one never loaded. Separately, a track-change check that could
never be true re-prepared the panel on every playback-state write, so a refresh
of the playing feed closed an open transcript and discarded its text.

### Archives longer than 5000 episodes were cut off without a word

The Worker answers at most 5000 episodes per `/v1/parse` response, and it also
cut the document it caches at 5000 — so the rest of a longer archive could not
be asked for at all, and the app showed the first 5000 as if that were the
show. The Worker now keeps the whole archive (up to 20 000 episodes) and the app
fetches it a page at a time. If a page cannot be fetched, the list says it is
partial ("5000 episodes · of 6200 in the archive") instead of looking complete.
**Needs the Worker redeployed**; against the old Worker the app now says
"partial" where it used to say nothing.

### Marking an episode heard reaches your other devices at once

A mark set by hand waited for the next pause or for the tab to close before it
synced, so the other device kept offering an episode you had just finished. It
now syncs on the same 30-second debounce as subscribing and the queue.

### A stalled sync could block every sync after it

The sync request's 10-second deadline stopped at the response headers. A server
that sent headers and then stalled mid-body held the sync open indefinitely, and
every later sync queued behind it. The deadline now covers reading the body.

### "Nothing new" for a check that could not reach anything

A feed that could not be fetched was counted as checked, so "Check now" said
"Nothing new." while offline. Failures are counted now: when nothing could be
reached the toast says how many shows could not be reached, and a partial check
says both.

### A web page could be saved as an episode

A paywall, captive portal or CDN error page answers 200 with HTML, and that page
was stored as the episode's audio: the row said "downloaded" and played nothing.
Downloads that are plainly documents (`text/*`, JSON, XML) are refused now.
Real audio labelled loosely — `application/octet-stream`, no type at all — is
still accepted.

### OPML that other apps can read, and no duplicates on import

A show followed through Apple was exported as an Apple link only, which no other
podcast app can import. The app now remembers each Apple show's own feed address
(learned when the show loads or on the next new-episode check) and exports it as
`xmlUrl`, keeping the Apple id beside it so Seseri reads the file back as the
same subscription. Importing another app's OPML no longer subscribes a second
time to a show you follow by its Apple id, or to one whose address differs only
by `http`/`https`, `www.` or a trailing slash.

### Lighter on long libraries

- Pruning the feed cache read every cached archive back out of IndexedDB to
  learn three numbers per feed — and the new-episode sweep pruned after every
  feed it wrote, so a sweep read the whole store once per subscription. The
  sizes now live in a small store of their own (IndexedDB schema 3, migrated
  once on first start), and pruning runs once, after the last write of a burst.
- Upgrading the database waits for every other tab to close its connection, and
  a tab still running the old version never does; everything that waited on the
  database waited with it — opening a feed included. The app now carries on
  without the cache until the other tab lets go, then picks the database up.
- A download from a host that sends no `Content-Length` re-rendered the episode
  list on every network chunk; it now publishes once, since nothing visible
  changes. The podcast view also rendered every download step and played mark
  twice.
- When the public proxies are raced, the two that lose are now cancelled
  instead of downloading the whole feed for nothing.
- Home no longer re-renders (one IndexedDB read per subscription) while it is
  hidden; it renders when shown, as it already did.
- OPML import adds all subscriptions in one write instead of one write and one
  Home/Library re-render per entry.

### Hardening

- The Worker's sync upload is read against its 128 KiB cap as it streams,
  rather than buffered whole first — an upload without `Content-Length` could
  make it hold any size of body in memory before refusing it. **The Worker has
  to be redeployed for this.**
- The Worker releases the body of each redirect hop it follows.
- The service worker no longer stores an error response as a page's offline
  copy.
- The "Resume" shortcut validates the stored feed before opening it (a retired
  `yt` entry used to reach the loader).
- CI runs with a read-only token, and every GitHub Action is pinned to a commit
  rather than a movable tag; Dependabot keeps the pins current.

### Smaller fixes

- The episode filter chips were announced to screen readers as "Sort"; they
  now have their own label in all eight languages.
- Reaching "show more" with the keyboard grows the list — focusing the button
  scrolls it into the observer's margin — and the rebuild removed the focused
  button, dropping focus to the top of the page. Focus now moves to the first
  of the new episodes.
- `smoke-longlist.cjs` clicked "show more" by coordinates, and on Windows the
  list grew under the pointer first, so the click landed on an episode and
  started it — which then failed the window-reset check for an unrelated
  reason. It clicks the button itself now.
- A duplicated block of proxy tests is gone, and the list-order rule shared by
  the episode list and the new-episode sweep lives in one place
  (`src/feeds/order.ts`).

### Tooling

- Vitest 3 → 4 (clears the `@vitest/mocker` advisory) in the app and the Worker.
- The Worker's test pool 0.8 → 0.22 and Wrangler 4.107 → 4.142. The pool no
  longer ships `fetchMock`; `worker/test/upstream.ts` provides the part of it
  the tests used, on top of `globalThis.fetch`, so no test changed. Storage is
  reset between tests explicitly, since the pool now isolates per file.
  What `npm audit` still reports in `worker/` is inside the pool's own pinned
  Wrangler — a local test runtime, not anything deployed — and clears when the
  pool next updates it.
- `fake-indexeddb` runs the database layer, migration included, against a real
  IndexedDB implementation in the unit tests.
- The desktop shell drops two Rust crates it never used (`serde`, `serde_json`).

## 4.2.9 — 2026-09-13

### Downloads looked gone on the one load that mattered

4.2.7 moves a show's episodes from Apple's ids to its feed's, and carries
positions, queued items and downloaded files across with them. The carrying
works. What did not was the screen: the browsed feed's set of downloaded
episode ids is read at the start of a load, and the migration re-keys the
download records later in the same load, while the feed is being resolved. So
on the single load where a show migrated — the first time each Apple-sourced
show was opened after upgrading — every downloaded episode showed as not
downloaded, the **Downloaded** filter came up empty, and tapping the button
would have fetched a file already sitting on the device. Opening the show again
was enough to fix it, which is why nothing reported it.

The set is now read again once the feed has resolved, and the Downloaded filter
re-runs when it changes.

### The migration has a test that runs it, not one that describes it

The remap has had unit tests since 4.2.7, and they were not what was needed
here: the failure was in the order two correct pieces ran, which no test of
either piece can see. `smoke-migrate.cjs` drives the whole upgrade in a real
browser, in two stages against one intercepted catalogue:

- **Stage one** answers Apple's lookup with a `trackCount` equal to the
  episodes it returns, so the app has no reason to look for an archive. The
  episode that will be played, the one that will be queued and the one that
  will be downloaded all get their state written *by the app*, keyed on Apple's
  ids — nothing here hand-seeds storage, so the fixture cannot drift away from
  the layout the app actually uses.
- **Stage two** answers the same lookup with the real count and the feed's URL.
  The archive loads, the ids move, and fifteen assertions check what a listener
  would: the position keeps its value *and* its sync stamp, the queue chip and
  the resume badge stay on the episodes they belong to, the download is still
  there and still plays, nothing is left behind under an Apple id, and playing
  the migrated episode resumes at 0:07 of 0:30 where 7.4 seconds were saved.

The enclosure URLs differ between the two sources by a tracking query string,
because real feeds do that and it is the case the join key exists for.

It found the bug above on its first run. It runs in CI on every push, seventh in
the chain of seven.

## 4.2.8 — 2026-09-13

### "Download link not found" for a download that had already started

Found by measuring a real download in production rather than by a report. A
podcast whose audio sits behind a tracking redirect — podtrac fronts a great
many large shows — cannot be fetched into the offline cache, because one hop of
the redirect chain answers without CORS headers. The app has always handled
that: it hands the URL to the browser instead, which downloads the file with its
own controls. What it also did was tell the listener **"Download link not
found."** at that exact moment, in an error toast, while the browser was
already fetching the episode.

The cause is one line and one specification detail:

```js
const w = window.open(src, '_blank', 'noopener,noreferrer');
if (!w) return 'no-url'; // popup blocked — nothing reached the user
```

With `noopener` set, `window.open` returns `null` — per spec, on success as
surely as on failure. So the check never detected a blocked popup; it turned
every successful handoff into a failure. Dropping `noopener` would make the
handle readable again at the price of giving a cross-origin page a reference to
ours, which is not a trade worth making to word a toast. The outcome is now
what can honestly be claimed — the URL was handed over — and the message still
says "opened in a new tab" rather than "saved", because a popup blocker can
still swallow it.

The path had no test at all, which is how it survived since 4.2.0. It has six
now, and they fail against the old line.

### Version numbers that agreed by luck

`desktop/src-tauri/Cargo.toml` had been left on `4.1.27` since the 4.1 line.
Nothing was broken by it: Tauri reads the version from `tauri.conf.json` when
that field is present. It falls back to `Cargo.toml` when it is not — so
deleting one line would have shipped an installer claiming to be four minor
versions old. The crate and its lockfile are now on the app's version, and a
test asserts that all seven copies of the number agree, so the next drift fails
a run instead of waiting for someone to notice.

### A smoke assertion that was allowed to miss

`smoke-longlist` checked that changing the sort order starts the render window
over by polling from outside the page for an exact row count. The reset is a
single render, and the sentinel for the next batch can come back into view in
the same frame, so the count it was waiting for was an instant the poll was
free to miss — and missed about one run in eight, reported as a failure of the
app. Attempts to instrument the cause changed it: reading layout inside the
observer callback forces layout, which produced the very extra growth being
investigated.

The check now watches from inside the page with a `MutationObserver`, which
sees every rebuild, and asserts what it always meant: that the window went back
to one batch when the new order rendered. It also asserts, for the first time,
that the list returns to its top — the 4.2.7 behaviour that nothing covered.
Both fail against a disabled reset, which is how they were verified.

### CI would have stopped working on 23 September

Every GitHub-published action the workflows pin declared `runs.using: node20`,
and Node 20 is removed from the Actions runner on 23 September 2026 — eleven
days after 4.2.7 shipped. That would have taken the Pages deployment, the whole
of CI and the tag-built installer with it, on a date nobody was watching for.

Seven pins moved to releases that run on Node 24: `checkout`, `setup-node` and
`upload-artifact` to v7, `configure-pages` to v6, `deploy-pages` to v5,
`upload-pages-artifact` to v5 and `action-gh-release` to v3. The last of those
matters more than it looks: `upload-pages-artifact@v3` is a composite action
that pins its *own* copy of `upload-artifact@v4` internally, so bumping ours
would not have saved the deployment.

Checked rather than assumed, because three of those majors carry real changes.
`setup-node@v5` caches automatically when `package.json` declares a
`packageManager` — none of the three here does, and every job that wants a cache
already asks for one. `upload-pages-artifact@v4` stopped including dotfiles in
the artifact — the site has none, and no `.nojekyll`. `checkout@v7` refuses to
check out a fork's head for `pull_request_target` and `workflow_run` — neither
trigger appears in any workflow. `setup-chrome` and `rust-cache`, the two
third-party actions the smokes and the Rust build depend on, were already on
Node 24.

## 4.2.7 — 2026-09-12

### The whole archive, and enough state to find your way through it

The biggest release so far, and most of it follows from one change. Episode
lists came from Apple, and Apple returns at most the 200 most recent episodes.
They now come from the show's own RSS feed, which is the entire back catalogue:
Radiolab went from 200 episodes to 670, Today Explained from 200 to 2 259, The
Journal from 200 to 1 844. A show found through Apple search keeps its Apple
identity — subscriptions, saved positions, queue entries and downloads made
before this release are migrated onto the feed's ids as the feed loads, so
nothing that was already on the device is lost or duplicated.

Parsing moved to the Worker, because the archive is large. The Daily's feed is
19.95 MB of XML; the Worker turns it into 2.28 MB of lean JSON, and 0.28 MB over
the wire once brotli has had it — the phone no longer downloads twenty megabytes
and no longer builds a DOM out of it. Show notes are the bulk of that, so they
are left out of the list response and fetched for one episode at a time when the
episode is opened. The Worker's parser and the browser's are the same file, kept
byte-identical in two places with a test that fails if they drift: a build with
no Worker configured still gets the full archive, just on the device.

Two thousand episodes need more than a list. Every episode now carries a played
state — set by finishing it, or by hand from the row — and the list can be
filtered to **All**, **Unplayed**, **In progress** or **Downloaded**, with a
count of what the filter is hiding. Marking an episode unplayed clears its
saved position too, which is what the words mean. Played state syncs between
paired devices, and an unplayed mark wins over a played one inside the
simultaneity window, because undoing is the deliberate act.

**New episodes** collects what has appeared since you last looked, across every
show you follow, on the home screen — with an app badge where the platform
supports one. The list is computed from the subscriptions and the played state
rather than stored, so a second device shows the same inbox without anything
extra being synced.

### Chapters, transcripts, and the rest of the playing surface

Feeds that publish Podcasting 2.0 chapters get a chapter list in Now Playing,
markers on the scrubber where the chapters fall, and a highlight that follows
the audio. Feeds that publish a transcript get the transcript, cue by cue, with
the current line highlighted and every line seekable — VTT and SRT both. Neither
is fetched until you open it. Episodes that publish neither show neither panel.

Alongside them: an episode link you can share that opens on that episode and, if
you share it from Now Playing, at that moment; per-show playback speed that
overrides the default and is listed (and resettable) in Settings; downloads that
show a real percentage and can be cancelled, where before they were a spinner
you could not stop; and optional auto-download of new episodes from the shows
you follow, with an equally optional cleanup that deletes a download once the
episode is finished — only finished, so nothing you are part-way through
disappears. Search opens on eight topics instead of an empty box.

### A first play used to download episodes nobody had heard

While an episode streams, the app pulls its own copy into the offline cache, so
playback survives a locked screen or an expiring URL. Measured: a 4.80 MB
episode cost 9 600 088 bytes off the host — exactly 2.00× — and the copy started
the instant you pressed play. Browse a show, sample five episodes for ten seconds
each, and five complete episodes had been downloaded.

The duplication itself cannot be removed here, and it is worth saying why rather
than leaving it as a to-do. Feeding both the element and the cache from one
transfer means the service worker answering the element's own range request and
teeing the body into the cache — and a tee buffers for whichever side reads
slower. The element reads at playback rate and the cache at line rate, so the
worker would hold the rest of the episode in memory: tens to hundreds of
megabytes on a phone. Answering `bytes=0-` with a plain 200 instead would avoid
the tee and break seeking for the whole of the first play.

What could go is the copies nobody listens to. The copy now waits until you have
actually stayed with the episode — sixty seconds of credited playback, where a
pause stops the clock and dragging the scrubber earns nothing — and is skipped
outright for an episode with less than two minutes left, which used to mean
downloading ninety minutes to hear the last two. Measured after: twenty-five and
fifty-five seconds of listening leave the cache empty and cost one transfer; the
copy begins at 69.7 s.

### Two thousand rows, and what they cost

The Daily's full archive rebuilt the episode list in 511 ms across 44 595 DOM
nodes. It now renders a window of 200 rows at a time, grown by a button or by
scrolling — 26 ms and 3 001 nodes, about twenty times faster — while sorting and
filtering still run over the whole archive rather than the visible window.
Changing the order or the filter starts the list at the top again, which is both
what a new list should do and the end of a loop where the browser clamped you
onto the grow sentinel and it immediately asked for another batch.

The list also became keyboard-operable: one tab stop instead of 2 973, with the
arrow keys moving between rows and across each row's buttons. The cached feeds
that back all of this are now bounded: anything older than 30 days goes, then
the oldest until the cache is under 80 MB, never dropping below five feeds.
Settings reports what it is holding.

### Failing visibly, and asking nobody for fonts

If start-up throws, the app now says so on a screen with a reload button and a
two-tap data wipe, instead of leaving a blank page. Settings has a **Copy
Diagnostics** button that puts version, platform, storage and feature-support
details on the clipboard and sends them nowhere.

The three typefaces are served from the app's own origin instead of Google
Fonts. No third-party request is made to render the interface, and the page's
own policy is tighter for it: `style-src` no longer needs a remote host and
`font-src` is `'self'` alone.

### Verification

Six headless browser smokes now run in CI on every push, not just on the
machine they were written on: the app shell, offline download and playback, the
mini transport, chapters and transcripts, the long-archive window, and
cross-device sync — 73 assertions between them. The unit suites stand at 818
frontend and 136 Worker tests.

**Needs a manual Worker deploy** (`npm --prefix worker run deploy`): `/v1/parse`
is new, and without it a client falls back to parsing raw XML on the device.

**Not in this release: code signing.** The Windows installer is still unsigned,
so SmartScreen still warns on first run. It needs a code-signing certificate —
an identity-verified purchase, not a code change; `docs/STORE.md` records the
options and their cost.

## 4.2.6 — 2026-09-10

### A rate limit that actually counts

Backend only, and a direct follow-up to 4.2.5: that release moved the limiter
off KV onto Cloudflare's rate limiting binding, and the release notes said
plainly that the new one is documented as permissive — a counter per location
*and* per machine. Measured against the deployed Worker, 200 requests from one
address drew no refusal at all, because the colo spread them across machines
that each stayed under 60. A limit nobody reaches is not a limit.

Counting now happens in a Durable Object: one instance per key, globally,
single-threaded, so the count is simply correct. The 61st request of a minute
is refused, and the tests assert exactly that against a real object rather than
a mock.

Three things keep it cheap. The instance is addressed by the client's own key,
so Cloudflare places it next to whoever created it and a caller's requests reach
their own counter over a short hop. A refusal is remembered in the isolate that
received it, so a flood stops touching the object at all until its window rolls
over — the expensive path is the legitimate request, and there are sixty of
those a minute. And the counter lives in memory, never in storage: an instance
only goes idle once the traffic it was counting has stopped, which is exactly
when forgetting is the right answer.

The window slides instead of resetting on the minute, so the old trick of
spending a full budget at 0:59 and another at 1:01 is gone. Sync's two budgets
moved to the same limiter. The platform limiter stays wired up as the fallback
for when the object cannot be reached — unreachable must not mean unlimited,
which is precisely how the KV counter failed.

**Needs a manual Worker deploy** (`npm --prefix worker run deploy`); the deploy
also applies the Durable Object migration.

## 4.2.5 — 2026-09-10

### The Worker's limits bounded one request each, never the sum

Backend-only release from an external vulnerability report. Nothing in the app
changes; three of the six findings were against the YouTube audio proxy, which
no longer exists.

**The rate limiter could be switched off by anybody, for everybody.** It counted
in KV, one write per request — spent before the count was compared, so even the
requests it refused paid for the privilege — out of a free-tier budget of 1000
writes a day for the whole account. Roughly a thousand requests exhausted it,
every write after that failed into a swallowed `catch`, and the counter froze at
zero: from then until 00:00 UTC the limiter allowed everything, on every route,
with nothing logged. Sync already avoided this by metering on the platform rate
limiting binding; the proxies now use the same one, on their own namespace, so
no request spends a KV write at all. The KV binding is gone — nothing else used
it, and a fresh deployment no longer has to create one.

The trade is precision for survivability, and it is worth being plain about it:
Cloudflare documents this limiter as permissive and eventually consistent, with
a counter per location *and* per machine. Measured against the deployed Worker,
a 200-request burst from one address drew no refusal at all — a colo spreads it
across machines that each stay under 60. It is a brake, not a wall. What bounds
a caller who ignores it is everything below: the origin requirement, the size
cap, the drain deadline and the aggregate budget.

**One IPv6 host could mint its own budgets.** The counter was keyed on the
literal client address, and a single machine picks whatever interface id it
likes inside its own /64 — so counting up in the last four groups drew a fresh
60-per-minute budget on every request. Keys are now the network prefix: IPv6
collapses to its /64, IPv4 stays literal (a /24 would put unrelated CGNAT
customers in one bucket). Sync's per-address budget uses the same key.

**A stalled upstream could park a request forever.** The fetch timeout covers
reaching a response, not reading it — the timer is cleared the moment the
headers arrive. An upstream that answered instantly and then sent one byte a
second held the request, its connection and its growing buffer for as long as it
kept the socket open. The body read has its own 30-second deadline now (~5.5
Mbps for a full 20 MB feed, far past what any real host needs); past it the
upstream is cancelled and the caller gets a 504, which the client already treats
as "Worker down" and answers from the public proxies.

**Enough concurrent feeds could kill the isolate.** The 20 MB cap bounds one
body. One Cloudflare isolate serves every request routed to it at that colo and
they share its ~128 MB, so a handful of maximum-size feeds at once — the proxy
fetches whatever URL it is handed — took it over the limit and killed every
request in flight on it, other listeners' included. Bytes being read across all
concurrent requests in an isolate are now capped in aggregate at 48 MB; past it
a request gets 503 with `Retry-After` rather than everyone getting nothing. Real
feeds are hundreds of kilobytes, so it takes ~90 concurrent ones to bind. Each
body also peaks at about half what it used to: the chunk list is released as it
is copied instead of being held alongside the finished buffer.

**This release needs a manual Worker deploy** (`npm --prefix worker run
deploy`). Pushing to `main` deploys only the Pages site, and every fix above is
server-side.

## 4.2.4 — 2026-09-07

### A blank app, an open proxy, and a screen that stopped staying awake

Housekeeping release: no new features, six real defects.

**The app could refuse to start.** A single malformed entry in the stored
subscription list threw while it was being read — inside boot, before anything
rendered — and the value causing it lives in `localStorage`, so it did it again
on every reload. The app came up blank and stayed blank until site data was
cleared. Two ways in: restoring a hand-edited backup file (`pp_favs` was copied
in without validation, though `restoreBackup`'s own note claimed every loader
checked its shape), and a sync payload from another build. `loadSubscriptions`
now drops what does not fit and keeps the rest, the way the queue and settings
loaders already did, and leaves the stored value alone so nothing is destroyed.
The sync payload check now also rejects a subscription without a usable id and a
queue row without a feed or track id.

**The Worker's open-proxy guard could be walked past.** The feed and iTunes
proxies are restricted to the app's own `Origin`, with any localhost origin
allowed so `wrangler dev` works. But a header is not proof of anything —
`curl -H 'Origin: http://localhost'` was enough to use the deployed proxy as a
general-purpose one and to seed its shared edge cache. A localhost origin is now
accepted only by a Worker that is itself running on localhost, which the request
URL settles and a caller cannot forge. Proxy responses also carry
`X-Content-Type-Options: nosniff`, and the feed proxy now refuses SVG, XHTML and
script content types rather than only HTML.

**The screen wake lock never came back.** It was released by the OS under
battery saver and the code meant to notice — but it did so by assigning to
`released`, which is a read-only property, so the assignment threw and was
swallowed. The stale handle then made every later attempt short-circuit: one
drop and the screen was free to sleep for the rest of the session. It now
listens for the sentinel's own `release` event and re-acquires while playback
still wants it.

**The desktop shell blocked its own downloads.** 4.2.2 fixed the web
`connect-src`, which had been an allow-list that silently blocked episode
downloads and background caching for every third-party host. The Windows shell
carries its own policy in `tauri.conf.json` and was not part of that fix, so it
still enumerated a handful of CDNs. It now matches the shipped web policy, and a
test fails if the two drift apart again.

**Dragging the volume slider re-rendered the episode list.** `input` fires at
pointer rate, and every one of those wrote the whole settings object to
`localStorage` synchronously *and* re-emitted the browse session — which makes
the podcast view rebuild a row signature for every episode in the archive. On a
long feed that was thousands of signature builds a second for a control no row
renders. The settings write is now coalesced (and flushed on the way out, so
nothing is lost), and the list only re-renders for the two settings its rows
actually read.

**The sleep timer stopped saving its place in a background tab.** The
crash-recovery write fired only when the countdown landed exactly on a
fifteen-second multiple. With one-second ticks it always does; a throttled tab
delivers coarse ticks that step straight over them, and the stored value froze.
It is counted now instead of derived.

**A smoke script that could not pass.** `smoke-p4-worker.cjs` drove a *built*
bundle against the local Worker — but every build has the loopback origin
stripped from its CSP, so the page refused its own request and nothing rendered.
It has been silently unrunnable since that strip was added, which is also why
the Worker path had no end-to-end coverage. It runs against the dev server now,
cross-origin, so the open-proxy guard is exercised rather than bypassed, and it
refuses to start when a leftover server holds its port — a stale bundle serving
the SPA fallback in place of a feed reads as "invalid rss" and looks like a
parser bug.

Also: the pairing code's stored revision is no longer overwritten before it is
read back at startup, the Worker's copy of the private-feed detector is
byte-identical to the client's again (with a test to keep it that way), and dead
code left behind by earlier refactors is gone.

## 4.2.3 — 2026-09-07

### Listen on one device, carry on from another

Progress, subscriptions and the queue can now follow you between a PC and a
phone. There is no account: one device generates a **pairing code**, you type it
into the other, and that is the whole setup.

The code never leaves your devices. Two independent values are derived from it
(HKDF-SHA256): the id the server files a row under, and the AES-GCM key that
encrypts the contents. The Worker stores opaque bytes it cannot read, and an id
recovered from a log decrypts nothing.

- **What travels:** resume positions, the last-played episode per feed,
  subscriptions and the queue. **Settings deliberately do not** — a phone's font
  size and volume have no business overwriting a desktop's.
- **Conflicts.** Positions carry timestamps in new sidecar keys (`pp_prog_at`,
  `pp_last_at`, `pp_subs_at`, `pp_subs_rm`, `pp_queue_at`); `pp_prog` itself is
  unchanged, so old backups still restore and a rollback needs no migration.
  Writes less than a minute apart are treated as concurrent and the *further*
  position wins, because a position jumping backwards is the failure people
  notice. Unsubscribing travels as a tombstone, or the other device's copy would
  simply resurrect it.
- **Clock skew.** Every response carries the server's time; the client measures
  its own offset from the round-trip midpoint and compares like with like. A
  stamp more than 48 hours ahead is treated as a wrong clock, not a newer write.
- **Compare-and-set.** Pushes carry `If-Match`; a stale one is refused with 409
  and the winning blob, so the client merges and retries instead of silently
  discarding the other device's entries.
- Unlinking is local and keeps everything on the device. "Delete server data"
  removes the stored blob for every device. Losing the code loses the synced
  copy — the UI says so before generating one.

**Resume made reliable.** `canplay` can fire before the audio element will
accept a seek, and the saved position was then silently dropped — playback
started from the top and the next `timeupdate` wrote that over it. The resume
now retries until the seek takes, and stops once the listener is genuinely under
way. This bug predates sync; it just became much easier to see.

**Service worker.** `/v1/sync` responses are never cached. The worker normally
lives on another origin and was skipped anyway, but a same-origin deployment
would have had stale-while-revalidate replay another device's blob, and a cache
miss hand the client the app shell to decode as ciphertext.

**Rate limiting.** Sync does not go through the KV limiter. That limiter spends
a KV write per request out of a 1000/day free-tier budget shared with the feed
and iTunes proxies — and it degrades open once the budget is gone, which would
take the whole Worker down rather than just sync. Sync uses the platform rate
limiting binding instead.

## 4.2.2 — 2026-09-06

### Volume, a sidebar worth using, and downloads that reach the CDN

**Volume control.** The app could play at exactly one level — whatever the
device was set to — which is a strange gap in a player. There is now a speaker
and a slider in Now Playing on every device, and in the mini dock from 1024px
up, where there is room for it. The two surfaces render from the same state
(`ui/volume-control.ts`, the arrangement `sleep-control.ts` already used), so
they cannot disagree. The level and the mute flag are remembered.

- Muting keeps the level you chose, so unmuting returns to it rather than to
  full volume. Dragging up from silence counts as unmuting. Pressing the
  speaker while the slider sits at zero raises the level, so the button is
  never something that visibly does nothing.
- The engine now multiplies two separate things — the listener's level and the
  sleep timer's fade — instead of the fade saving and restoring `audio.volume`
  behind everyone's back. Moving the slider mid-fade no longer cancels the
  fade, and a cancelled fade no longer restores a level nobody asked for.
- **On iOS the control hides itself.** WebKit makes `audio.volume` read-only
  there: the hardware buttons are the only volume control a web page can have.
  A slider that did nothing would be worse than no slider, so it is not drawn.
- Native `<input type="range">`, for the pointer, touch and keyboard handling
  it brings — arrows, Home/End, Page Up/Down — and the screen-reader semantics.
- The dock's end cluster gained a spacing rhythm it did not have: 4px between a
  control and its own icon, 12px between one control and the next. The volume
  slider had been sitting flush against the sleep timer's moon.

**The sidebar collapses and reopens without hunting for a control.** The toggle
sat at the foot of the rail, small and easy to miss. Open, it is now beside the
wordmark at the top, drawn as a sidebar glyph rather than a chevron.

Collapsed, it is not drawn at all, because the rail itself is the control:

- **Pointing at the rail peeks it open** — full width, labels and all — and
  moving away closes it again. The panel floats *over* the page rather than
  pushing it, so a pointer crossing the edge never shifts what you were
  reading. Opening waits 120ms and closing 320ms, so clipping the edge on the
  way past does not make it flap. Those delays are timed in `ui/nav.ts` rather
  than written as CSS `transition-delay`, because they belong to the pointer:
  as a delay on the rail itself, they also applied to pressing the toggle, and
  the collapse looked like it had hung. The rail is positioned rather than a
  flex item in both states for the same reason — switching between the two
  layouts mid-change made the content jump to its new place while the rail was
  still sliding. And the peek is held by `:has(:focus-visible)`, not
  `:focus-within`: clicking the toggle leaves it focused under the pointer, and
  that used to hold the panel open against you.
- **Clicking anywhere on the rail pins it open.** The destinations keep their
  own job: clicking one navigates and leaves the rail collapsed.
- The icons sit in exactly the same place peeking or not, so nothing slides out
  from under the pointer; only the width and the labels change.
- `[` toggles it from the keyboard (listed in the `?` cheatsheet), matched by
  physical key too — on a Turkish Q layout that key types `ğ` and `[` needs
  AltGr. Tabbing into the rail peeks it, and the invisible button covering the
  brand mark draws itself again on focus, so the action stays reachable and
  labelled without an icon sitting there at rest.

**Now Playing fits shorter screens.** Adding a row cost vertical space, so the
sheet now compacts under 740px tall: the artwork is capped against the viewport
height as well as its width, the hero scrubber and the play button shrink, and
the rhythm tightens. A 375×667 phone shows every control — and the episode
notes — without scrolling, which it did not do before.

**Downloading an episode works again.** The app's own CSP had `connect-src` as
an allow-list of API hosts, so the `fetch` behind *Download* — and behind
*cache while playing*, which 4.2.0 added to keep a locked screen playing — was
blocked for every episode whose audio sits on the podcast's own CDN, which is
to say nearly all of them. Both failed silently in production while working
locally, where the test audio is same-origin. `connect-src` now allows `https:`;
`SECURITY.md` records why, and `scripts/smoke-live.cjs` now downloads a real
episode so the deployed site is exercised against a third-party host.

  Verified in production: an episode saves in a few seconds and plays back from
  the cache. What the app can no longer do is get in its own way — whether a
  given download completes is still the host's business, since a CDN that does
  not answer a cross-origin request (or a redirect chain where one hop does
  not) is beyond the page's reach. Streaming is unaffected either way: `<audio>`
  needs no CORS.

**Housekeeping.**

- Dead code removed: `pbMuted`, `pbBufferedEnd`, `pbReadyState`, `pbSrc`,
  `playingEpisode`, `isPlayingTrack`, `wantsToPlay`, `svcJson` and a test seam
  with no test. Nothing referenced any of them.
- `smoke-live.cjs` still asserted that Search shows a YouTube section, removed
  in 4.2.0; `smoke-p3-offline.cjs` read the playback clock from the Now Playing
  sheet, which by design does not update while the sheet is closed. Both were
  reporting failures that were not there.
- `CONTRIBUTING.md` still described the v1 app — one HTML file, no build step,
  `esc()`, a `LANGS` object — and has been rewritten for what the project
  actually is. `CLAUDE.md` (new) records the same ground for an agent, plus the
  traps: HMR forking module instances, the sheet that is never `display:none`,
  and not running Prettier across a tree that was never uniformly formatted.
- Reference and store screenshots regenerated: the manifest's install
  screenshots were showing a 4.1 UI. `scripts/shot.cjs` defaulted to an output
  directory that does not exist.

## 4.2.1 — 2026-09-06

### Layout and legibility pass

Six things reported from a phone and a laptop, fixed where each of them
actually lived.

- **Long titles are readable again.** An episode title too wide for the mini
  dock drifts slowly to its end, rests, and drifts back, instead of stopping at
  an ellipsis — the part that distinguishes "15. Bölüm" from "16. Bölüm" was
  exactly the part being cut. It moves only when the text really overflows, and
  under `prefers-reduced-motion` it stays put with the ellipsis it always had.
  In episode lists — where 142 drifting rows would be chaos — the title wraps to
  two lines instead. The Now Playing headline now takes three.
- **The language switcher sits in the window's corner on a laptop.** It used to
  ride the right edge of the 720px reading column, which on a wide screen is
  nowhere near the corner it appeared to be aiming for.
- **The sleep timer is the size of what it says.** A native select is as wide as
  its widest option, so the control sat as a 100–120px box reading "—", twice
  the width of the speed control beside it. It is now measured against the
  option actually showing: narrow when off, wider only while "End of episode" is
  chosen. On a phone that also frees the sleep, speed and queue controls to
  share one row while the timer is idle.
- **The seconds on the skip buttons are centred.** They were an overlaid `<span>`
  nudged by a percentage; they are now `<text>` inside the icon's own
  coordinate system, where the circular arrow is centred on (12, 12) — exact at
  any icon size and in any font.
- **Now Playing opens full-screen on a laptop too.** It used to become a panel
  pinned to one corner, which made the player read as a widget rather than the
  place you had just navigated to. Past 1240px the content stays in a centred
  column so a wide window does not stretch it.
- **The desktop sidebar collapses to an icon rail.** A button at the foot of the
  rail folds it to 76px, keeping every destination reachable as an icon with its
  name on hover; the mini dock and the content area move with it, and the choice
  is remembered.

## 4.2.0 — 2026-09-04

### YouTube support removed

The app could no longer deliver what it promised for YouTube — ad-free audio
that keeps playing with the screen off — so the feature is gone rather than
left half-working.

Measured against the deployed Worker on 2026-09-04: **10% of videos resolved to
an audio stream**, down from the ~95% recorded on 2026-07-30. Two independent
gates now gate it, both enforced by YouTube:

- `getBasicInfo` answers `LOGIN_REQUIRED — Sign in to confirm you're not a bot`
  for most videos when the request comes from a datacenter IP. The same call
  from a residential IP succeeds, so it is the egress address that is walled,
  not the code.
- Even when a stream URL resolves, it serves only the first ~2 MB; every range
  past that answers 403 — including from the machine that resolved it. The rest
  of the file needs an attestation token the Worker cannot produce (BotGuard
  needs a JS runtime `workerd` does not allow).

Neither is fixable inside the Worker, and working around them is an arms race
against a moving target. Removed rather than pretended.

- **Client:** `src/youtube/` deleted (Worker client + Atom fallback). The `yt`
  feed kind, `YouTubeRef`, `Episode.ytId`, `FeedMeta.kind`/`yt`, the `?yt=`
  route, the YouTube column in Search, the noembed title backfill and the
  `i.ytimg.com` artwork ladder all went with it.
- **Worker:** `/v1/yt/list`, `/v1/yt/search`, `/v1/yt/resolve` and
  `/v1/yt/audio` are gone, along with `innertube.ts`, the `youtubei.js`
  dependency, the audio-proxy rate-limit budgets and the `yta2:` KV namespace
  usage. `/v1/feed` and `/v1/itunes` are unchanged.
- **Existing data:** a subscription stored as a `yt:` id now resolves to null
  and its row is skipped instead of rendering as a feed that cannot open. An
  OPML file exported by an older version still imports — its podcast entries
  are kept, its YouTube ones skipped. A shared `?yt=` link lands on Home.
- `noembed.com` left the CSP; `VITE_ENABLE_YT` (documented but never
  implemented) left `vite-env.d.ts`.

### Playback survives a backgrounded tab

This work predates the removal and applies to every episode, YouTube or not.

- **`player/recovery.ts` (new).** The element fires `stalled` and then `error`
  when a range request dies mid-episode, and nothing retried it — that is how
  playback died with the screen off. A watchdog now re-resolves the source and
  continues from the same second, with a 1/2/4/8/15 s backoff and a five-attempt
  budget that resets on real progress. It tracks the user's transport intent, so
  a pause the user asked for is never undone, and it stays quiet while offline,
  retrying the moment `online` fires.
- **`player/prefetch.ts` (new).** While an episode streams, its bytes are pulled
  into the same Cache API store a download uses; when the copy completes the
  element is switched to it at the same position, rate and play state. After
  that, playback needs no network at all. Settings → "Cache while playing"
  (`always` / `wifi` / `never`, default `wifi`); self-managed copies are hidden
  from Downloads and evicted oldest-first past 500 MB, and a copy the user saved
  deliberately is never evicted.
- **`player/keep-awake.ts` (new).** Screen Wake Lock while playing and visible.
  It does not keep audio alive with the screen off — nothing web-side can — it
  stops the tab being throttled while the user has the app open.
- `engine.ts` surfaces `stalled`/`waiting` and carries `MediaError.code`; the
  element gets `playsinline` and `preload="auto"` (iOS refuses to play a
  fullscreen-capable element in the background without the former).
- Foregrounding, and Chrome's Page Lifecycle `resume`, re-check that something
  meant to be playing actually is — on iOS that is the only repair point after
  WebKit suspends the page.
- `audio.play()` is called through `?.catch` — it predates its own promise and
  returns undefined on some engines.

### Worker hardening

- Audio chunking moved from 4 MB/16 MB to 8 MB/32 MB, halving continuation
  requests while staying at four subrequests per response (the free plan allows
  50). *(Route removed later in this release; kept here for the record.)*
- KV TTL for a resolved format is derived from the URL's own `expire` parameter
  instead of a fixed 1800 s that contradicted its own comment.

### Docs

- README (both languages), `SECURITY.md`, `docs/STORE.md` and `docs/TESTPLAN.md`
  no longer describe a YouTube feature. `docs/IOS.md` (new) records the
  unverified Capacitor/iOS procedure; `docs/STORE.md` gains an Android
  background-playback note, including the OEM battery setting no web app can
  work around.

## 4.1.27 — 2026-07-31

### Playback session (the "opening a podcast stops the music" bug)

- **Browsing a feed no longer touches the transport.** One `session` object
  meant both "the feed on screen" and "the thing playing", so `openFeed` called
  `embedStop()`, `clearQueue()` and then `audio.load()` for the newly-opened
  feed's last-played episode — which stops the element even with
  `autoplay: false`. Opening a podcast you had listened to before killed
  whatever was playing and wiped the queue. The playing session now lives in
  `player/session.ts` and is written only when the user actually starts an
  episode; `ui/playback-controller.ts` keeps the browse session and derives the
  "now playing" row highlight from the other. Reproduced end-to-end before and
  after, and pinned by `src/ui/playback-controller.test.ts`.
- **prev / next / auto-next follow the playing feed**, not whichever list is on
  screen — they used to walk the browsed feed's array and could jump to an
  unrelated episode.
- **The queue survives.** Entries carry `{ feedId, trackId, title, feedName }`,
  persist to `localStorage`, span feeds, and are no longer cleared by opening
  anything. Auto-next can therefore continue into another show's episode,
  loading that feed from cache or the network as needed.
- Continue-listening rows and the `?resume=1` shortcut now ask for a resume
  explicitly (`resumeLastPlayed()`), which is the behaviour that used to be a
  side effect of opening any feed at all.
- Transport keyboard shortcuts work wherever something is playing, instead of
  requiring the feed view to be open.

### YouTube: ad-free or not at all

- **The `youtube-nocookie` iframe fallback is gone.** It played ads and stopped
  the moment the screen locked — the two things the app promises YouTube
  listeners it will not do. A video whose audio cannot be resolved now says so.
  The decision was measured, not assumed (`scripts/yt-resolve-rate.cjs`):
  ~95% of podcast/talk videos resolve to a real audio stream, ~43% of
  music-label ones. Removing it also drops the YouTube iframe API, two CSP
  origins and `frame-src` entirely — the app now loads no frames at all.
- **The public Piped audio path was dead and is removed.** Zero successes
  across 70 videos through the Worker's pool, and all seven instances failed a
  direct `/streams` probe. Piped/Invidious remain for listing.
- **Long episodes no longer cut out mid-file.** `/v1/yt/audio` streamed a whole
  file in 1 MB chunks, so a ~57 MB episode needed ~57 subrequests and blew the
  free plan's 50-per-request limit; the error was swallowed and the response
  closed short of its promised `content-length`, which the browser reported as
  a generic media error. Ranged requests are now answered with at most 16 MB in
  4 MB chunks, and the client comes back for the rest.
- **`Range: bytes=1-` no longer bypasses the rate limit** on the audio proxy —
  only `bytes=0-` was counted, and that route has no Origin gate to fall back
  on.
- `api.rss2json.com` is no longer the primary source for YouTube Atom feeds.

### YouTube listings: 15 episodes → the whole channel

- **`/v1/yt/list` now uses the same Innertube session that resolves audio.** It
  went through a health-checked Piped/Invidious pool that was measured
  completely dead — every instance 502/403 on every listing endpoint, from this
  machine and from Cloudflare — so every YouTube show in the app was falling
  through to the Atom feed and showing exactly its newest ~15 items.

  Measured against the **deployed** Worker on fresh channels: ~150 episodes on
  average (60–360), 70–92% of channels answering, median 14 s and p90 20 s for
  the first open, then edge-cached for 15 minutes. Titles and durations on 100%
  of rows. The success rate swings between runs because YouTube's bot wall
  treats datacenter IPs inconsistently — a local machine pages the same channels
  to 360 items every time, Cloudflare does not, which is why the numbers here
  are the production ones and not the far prettier local ones.
- **Failures degrade to exactly the old behaviour.** When the Worker cannot list
  a channel, the app falls back to YouTube's Atom feed — the same ~15 items
  every channel used to be capped at — so this is an improvement in every
  outcome rather than a trade.
- Channel paging is time-boxed (8 s) with the first page retried up to three
  times, after measuring that an unbounded walk averaged 248 items but took a
  median of 30 s and up to 55 s, which the client abandons at 25 s.
- **A partial listing says so.** "150 episodes ✓ · older episodes could not be
  loaded" — a prefix of a channel is never presented as the whole channel.
- Absolute upload dates are merged in from YouTube's own Atom feed. Innertube
  reports only relative ages ("1 hour ago"), and turning that into a timestamp
  would be inventing precision, so items the Atom feed does not reach simply
  carry no date.
- **Fixed a sort bug this exposed:** a single dated item was enough to switch
  the list to chronological sorting, which then treated every undated episode
  as epoch 0 and flung them to one end. Chronological sorting now requires most
  of the feed to be dated.
- Removed with the dead pool: `worker/src/yt.ts` entirely, the half-hourly
  health-check cron, the client's Piped/Invidious listing and search
  fallbacks, `svcFirst`, and **twelve upstream origins from both CSPs**.
  `src/youtube/piped.ts` became `src/youtube/service.ts` — it had no Piped left
  in it.

### Truncated archives are now visible

- Apple's lookup returns a small slice of a show and says nothing about it:
  measured, The Daily reports `trackCount` 2676 and hands back **41** episodes;
  Radiolab reports 859 and hands back 200. The status line now reads
  "41 episodes ✓ · of 2676 in the archive" instead of implying the show is 41
  episodes long. (Switching these feeds to their RSS `feedUrl` would lift the
  cap but re-key every episode and orphan saved positions — left as an open
  decision, not done silently.)

### Media session

- Added the `seekto` handler, so the lock-screen scrubber actually seeks
  (position state was already advertised, which drew the bar but did nothing),
  plus `stop` and the platform's own `seekOffset`.
- `playbackState` is now reported, and position state uses the real playback
  rate rather than the stored preference.
- Each action handler is registered separately: one unsupported action used to
  drop every handler after it.

### Privacy & security

- **Third-party CORS proxies are opt-in** (Settings → Privacy, default off).
  Three operators were raced for every feed, so each saw what the user listens
  to and whichever answered first decided what got parsed — enclosure URLs
  included.
- **Paid feeds are never written to the shared edge cache.** They are routed
  through the Worker precisely because they must not reach a third party, and
  were then being stored under `Cache-Control: public` for 15 minutes.
- Restored settings are validated against an allow-list before reaching CSS
  custom properties or `audio.playbackRate`, and the sanitised set is written
  back.

### Data & correctness

- **"Clear all data" now actually clears it.** It only emptied `localStorage`,
  leaving the IndexedDB feed/resume/download stores and the `seseri-audio`
  Cache bucket — potentially gigabytes of downloaded episodes — in place.
- **JSON backups can be restored.** There was an export button and no import,
  which makes the export not a backup.
- **The download fallback no longer claims success it cannot observe.** A
  cross-origin `download` attribute is ignored, so the file was opened in a tab
  while the toast said "saved".
- **Episode notes work for Apple podcasts.** The lookup response carries them;
  nothing read it, so the Now Playing notes panel was permanently empty unless
  the feed had been opened by direct RSS URL.
- **The Apple storefront follows the UI language** instead of being pinned to
  `country=tr` for all eight languages.
- OPML-imported subscriptions get their artwork and author backfilled the first
  time the feed is opened.

### Removed

- Unreferenced exports: `currentView`, `rssMeta`, `sleepActive`, `bindSelect`,
  and the `focusInput` / `restoreFocus` pair in the search view (the latter is
  now folded into `focusTarget`, so back-navigation really does return focus to
  the row that opened the feed). Stale "WP-0 stub" / "P3 replaces this" notes
  that no longer described the code.

## 4.1.26 — 2026-07-30

### Artwork resolution
- **Cover art is no longer upscaled from a thumbnail.** Feeds opened through
  iTunes search only ever stored `artworkUrl100` — a 100×100 image — which the
  Now Playing hero then stretched to 300–320 CSS px (600–840 device px on a
  retina screen). Renditions are now derived per surface from the URL itself
  (`lib/art.ts`): the hero requests 640–1024 px WebP, list rows request 1×/2×/3×
  of their box. Because the upgrade happens at render time, existing
  subscriptions and cached feeds get sharp artwork with no data migration.
- `<picture>` + WebP on the hero (~4× lighter than the equivalent JPEG), with a
  one-shot non-WebP retry, since `<picture>` does not fall back on a 404.
- YouTube thumbnails pick from `default`/`mqdefault`/`hqdefault` only — the
  larger `sddefault`/`maxresdefault` renditions 404 on older uploads, which
  inside a `srcset` would render a broken image. Small rows now request
  `default.jpg` instead of always pulling `mqdefault`.
- Per-episode `<itunes:image>` is now parsed from RSS; previously every episode
  fell back to the channel cover.
- OS media controls advertise 96/256/512 px artwork with `sizes`, prefer the
  episode's own cover over the feed cover, and report position state so the lock
  screen can scrub.
- Fixed: the mini dock kept the previous podcast's cover on a track with no
  artwork; library rows loaded artwork eagerly; only search rows recovered from
  a dead artwork URL. All artwork surfaces now share one tile builder.

### Player & interface
- **Sleep timer rebuilt.** It was a bare `setTimeout`: it kept counting down
  while playback was paused, was lost on reload, offered three fixed presets and
  cut the audio dead. Now it counts only while playback is actually running,
  survives a reload, adds a live countdown and a **+5 min** button, offers any
  duration (1–600) alongside the presets, can stop at the **end of the episode**
  instead, and fades out over the last 30 seconds — restoring the volume
  afterwards, so a cancelled or extended timer never leaves playback muted.
  "End of episode" also beats the queue and auto-next.
- The two sleep controls (Now Playing and the mini dock) previously kept each
  other in sync by reaching across the DOM with `getElementById`. Both now render
  from one signal and cannot disagree.
- **Ambient colour from the artwork**: the Now Playing background picks up the
  cover's dominant colour. Sampling uses a separate off-document image, because
  setting `crossOrigin` on the visible artwork would make it fail to load
  outright on hosts that send no CORS header; when sampling is not possible the
  page simply keeps the user's accent. Never overrides the chosen accent colour,
  and can be turned off in Settings → Appearance.
- **Episode notes** in the Now Playing sheet. Feed descriptions are
  attacker-controlled HTML, so rather than add a sanitizer they are reduced to
  plain text plus https-only links and rebuilt as real nodes — no markup string
  ever reaches the DOM, and the app keeps its single runtime dependency.
  `content:encoded`, `description` and `itunes:summary` are all read.
- **Keyboard shortcut card** (`?`). The shortcuts already existed but were
  documented nowhere.
- The Now Playing sheet is now a real modal: everything behind it is `inert`
  while it is open (and the sheet itself while dismissed), so focus and the
  accessibility tree behave correctly without `display: none`, which would kill
  the YouTube embed.
- Fixed: `--accent-2` was a static amber that `applyAccent` never recomputed, so
  choosing Teal (or any non-amber accent) left the scrubber playhead, its glow
  and the mini progress hover amber.

### Performance
- **The episode list no longer rebuilds itself on unrelated events.** It is keyed
  by `trackId` and only rows whose state actually changed are replaced. Measured
  on a 42-episode feed: an unrelated settings change went from rebuilding every
  row to **0**, a queue toggle to **1**, switching episode to **2**. A real list
  change (sort, filter, new feed) still rebuilds once, as it must. Feeds
  routinely carry thousands of items, so this scales with the archive.
- The list also stopped stealing the reader's scroll position: `scrollIntoView`
  now fires only when the playing episode changes. Five queue toggles used to
  cause five scroll jumps; now zero.
- Home's "continue listening" rail reads a small `resume` projection from
  IndexedDB (new store, schema v2) instead of deserializing every subscribed
  feed's entire archive on every visit home. Falls back to the old path for
  feeds last played before the store existed.
- The YouTube embed's 250 ms progress poll never stopped on pause — it kept
  making cross-iframe calls for the rest of the session, including while the tab
  was in the background.
- The scrubber forced a layout on every `pointermove` (up to 1 kHz on a
  high-polling-rate mouse). The rect is cached and updates are coalesced into a
  frame; the hover time bubble is unchanged.
- Offline downloads stream into the Cache API instead of buffering the whole
  episode in the JS heap — a 150 MB episode was a 150 MB allocation. Available
  space is now checked first, with a real message instead of a generic failure.
- Queue rows no longer scan the whole episode list for each title
  (O(queue × episodes)), and the episode list no longer calls `queuePosition`
  per row (O(episodes × queue)).
- `fmtDate` builds one `Intl.DateTimeFormat` per language instead of one per
  call, and its cache no longer evicts the entries the same render still needs.
- Capped the background noembed title backfill, which was unbounded across a
  playlist of any size.
- Progress/scrubber DOM writes are skipped while the tab is hidden or the Now
  Playing sheet is dismissed.
- Deliberately **not** done: lazy-loading the 8 locale dictionaries. Measured,
  the 7 inactive ones are ~12 KB of a 47 KB gzipped bundle, and `applyLang` runs
  before first paint — making it async would trade a flash of untranslated text
  (and a late RTL flip for Arabic) for a small win.

### Security
- SSRF guard rewritten to parse addresses instead of pattern-matching them.
  IPv4-mapped IPv6 (`::ffff:127.0.0.1`, `::ffff:169.254.169.254`), the
  unspecified address `::`, CGNAT `100.64/10`, link-local `fe80::/10` and
  NAT64-embedded private addresses all previously passed the check.
- `/v1/yt/audio` was entirely exempt from rate limiting. It now has its own
  budget, counted on stream starts only so seeking still works.
- The audio chunk fetch used a bare `fetch`, bypassing the Worker's own manual
  redirect re-validation; it now goes through `fetchWithTimeout`, and the
  upstream URL is host-checked before streaming.
- Proxy endpoints now require the app's `Origin`, so the Worker cannot be used
  as a general-purpose open proxy or to seed its edge cache. `/v1/yt/audio` is
  excluded because `<audio>` sends no `Origin`.
- **Private feed URLs are no longer sent to public CORS proxies.** Patreon /
  Memberful / Substack-style feeds carry a subscriber token in the URL, and all
  three proxies were being raced in parallel — disclosing it to three operators
  on every open and refresh.
- `audio.src` was the one media sink `httpsOnly` never covered, despite
  receiving URLs from third-party Piped instances.
- `?rss=` and the search box accepted plain `http://`, unlike RSS enclosures
  which already required `https:`.
- CSP: added `base-uri 'none'` and `form-action 'none'` (neither inherits from
  `default-src`). Tauri now ships a real CSP instead of `null`.
- Service worker cache name is derived from the build manifest. It was a
  hardcoded constant *and* on the never-delete list, so the shell cache could
  never be pruned: superseded assets accumulated indefinitely and non-hashed
  files stayed stale until the constant was bumped by hand. Those now
  revalidate in the background.
- The no-interpolation-into-`innerHTML` invariant is enforced by lint rather
  than by prose in `CONTRIBUTING.md`.
- Removed a dead `sessionStorage('redirect')` write in `404.html` that nothing
  read, and the unreachable `assetlinks.json` placeholder (Android reads app
  links only from the origin root, and the app is served from `/seseri/`).

## 4.0.0 — 2026-07-12

### "Sinyal" — new visual identity
- Complete restyle: warm charcoal surfaces, amber "radio dial glow" default
  accent (`#f2a33c`, was violet `#8b7cf6`), and a new type system —
  Bricolage Grotesque (display) / Schibsted Grotesk (UI) / Spline Sans Mono
  (numerals/labels).
- Signature **frequency-line** waveform motif: the hero scrubber in the new
  Now Playing sheet, and an animated line on the mini player while playing.
- The 4 themes (Auto / Dark / Light / OLED Black) are kept, restyled to the
  new palette. Dark ("Kor") and OLED ("Gece") text ramps are tuned for
  readability — secondary text ~10:1 and tertiary/mono labels ~5.7–6.4:1 on
  the background; navigation labels use the secondary tier. The accent picker
  now offers **7** Sinyal swatches (Amber, Copper, Signal Red, Moss, Teal,
  Sky, Lilac); **previously saved accents are remapped to their nearest new
  swatch** on the fly (`ui/theme.ts` → `normalizeAccent`) — the stored
  setting itself is left untouched, so rolling back is non-destructive.
- **New brand mark**: the "sinyal" crest — five round-capped frequency bars —
  replaces the S monogram everywhere (in-app logo, favicon, PWA/launcher
  icons, monochrome themed icon). The in-app mark breathes gently and the
  "Seseri" wordmark carries a soft signal sheen; both are static under
  `prefers-reduced-motion`.
- YouTube artwork now loads from the official `i.ytimg.com` CDN (derived
  from the video id) instead of Piped/Invidious instance proxies, which
  frequently go dark; search-result artwork also falls back to a calm
  placeholder tile when an image fails to load.
- **Mini player → mini transport**: skip back/forward and play/pause live
  directly in the dock, and the progress hairline is a tap/drag seek slider —
  no need to open the full player for everyday control. On wider screens the
  transport (prev / skip / play / skip / next) sits centred, with the sleep
  timer and speed selector grouped at the end (both kept in sync with the
  sheet's controls). The expand chevron or the title area still opens the
  Now Playing sheet (scrubber, queue, YouTube video frame).
- **YouTube embed → audio background rescue**: when a track has to start on
  the iframe fallback (which a locked phone pauses), the app keeps retrying
  audio resolution in the background and hot-swaps to the `<audio>` element
  at the same position the moment a stream resolves — restoring lock-screen
  playback and Media Session controls without interrupting the listener.
- **Language menu with real flags**: a custom accessible listbox
  (`ui/lang-menu.ts`) with hand-drawn inline SVG flags (`ui/flags.ts`) —
  Windows renders no emoji flags, and native `<option>` can't show images.
  It now lives on the Home header too, not only in Settings.

### Information architecture — full redesign
- New primary navigation: a bottom tab bar on mobile / left sidebar on
  desktop — **Home / Search / Library / Settings**.
- **Home**: a "continue listening" rail built from cached progress +
  subscriptions data, plus a subscriptions grid.
- **Search**: iTunes search and RSS/YouTube paste share one screen, with
  progressive dual-source results.
- **Library**: Subscriptions and Downloads tabs with a storage-usage
  summary; replaces the old home-screen favorites rows.
- **Podcast detail**: episode list with sort/filter (unchanged data, new
  frame).
- **Now Playing**: a full-screen sheet on mobile / floating panel on
  desktop, with transport, sleep timer, speed, and queue access — the mini
  player now opens this sheet instead of navigating back into the feed.
- **Queue**: promoted from a sort-bar dropdown to its own page view.
- **Settings**: promoted from a modal `<dialog>` to its own page view (same
  sections and stored options).

### Routing
- New `?view=search|library|queue|settings` deep links alongside the
  existing `?podcast=` / `?rss=` / `?yt=` params, which are unchanged.
- Back-button contract: one step from any feed/view always returns home
  (`ui/router.ts` replaces rather than pushes between non-home states).
- PWA manifest: `theme_color`/`background_color` updated to `#171310`; the
  "Search" shortcut now opens `?view=search` instead of the bare start URL.

### Architecture
- UI split into a headless **playback-controller**
  (`src/ui/playback-controller.ts`) plus per-view modules under
  `src/ui/views/` (`home`, `search`, `library`, `podcast`, `queue`,
  `settings`, `now-playing`) registered through a small view registry
  (`src/ui/views.ts`) and a shared nav controller (`src/ui/nav.ts`). The
  old `src/ui/screens/` (`player.ts`, `settings.ts`) and
  `src/ui/queue-panel.ts` are retired; their logic moved into the new view
  modules.
- Styles split by concern — `tokens` / `themes` / `base` / `layout` /
  `controls` / `overlays` / `signal-line`, plus one CSS file per view under
  `src/styles/views/` — assembled through `src/styles/index.css`;
  `components.css` is retired.
- The runtime layer (`player/`, `feeds/`, `storage/`, `state/`, worker,
  service worker) is untouched by the rewrite.
- `src/ui/router.test.ts` grown to cover the new `?view=` routes (29 tests).

### i18n
- 18 new keys across all 8 languages for the new nav/home/library/queue/
  now-playing UI (`nav_*`, `home_*`, `lib_*`, `np_open`, `np_close`).

### Kept / compatible
- All legacy deep links (`?podcast=`, `?rss=`, `?yt=`) still work unchanged.
- Stored data keys (`pp_prog`, `pp_favs`, `pp_last_*`, settings) are
  untouched — no migration needed, no data loss on upgrade.
- Offline downloads, OPML import/export, sleep timer, media-session
  integration, keyboard shortcuts (Space/arrows while a feed or the Now
  Playing sheet is open), RTL (Arabic), `prefers-reduced-motion`, and focus
  management all carry over as-is.
- **116+ unit tests green** (client); worker suite untouched by this
  redesign.

## 3.1.0 — 2026-07-08

### Added
- **Queue panel** (`src/ui/queue-panel.ts`): the play queue finally has a UI —
  a dropdown on the sort bar lists queued episodes with keyboard-accessible
  move up/down, remove and clear controls, plus a count badge.
- **Styled confirm dialog** (`src/ui/confirm.ts`): replaces native `confirm()`
  and covers all four destructive actions consistently — clear progress,
  clear all data, **clear downloads and unsubscribe now confirm too**
  (previously they ran without asking). Cancel is default-focused.
- **Offline banner** (`src/ui/offline-banner.ts`): a quiet status strip when
  the connection drops (downloads keep playing).
- Success toasts on OPML / JSON backup export.
- **Desktop CI** (`.github/workflows/desktop.yml`): pushing a `v*` tag builds
  the NSIS installer on `windows-latest` and attaches it to a draft GitHub
  Release; non-blocking `npm audit` job added to `ci.yml`.
- CI quality gate on GitHub Actions (`.github/workflows/ci.yml` — the full
  `npm run verify` chain on every push/PR; formerly parked in `docs/`).
- Unified loading/empty/error boxes (`src/ui/states.ts`): search and player
  now share one pattern; errors get `role="alert"` and a retry button.
- Localized `close` label (8 languages) for the settings close button.
- **Unit tests 51 → 104** (+ worker 22 → 26): queue, router history, offline
  cache-key invariant, feed resolution, theme-token parity, redirect guard.

### Security
- **Worker redirect SSRF closed** (`worker/src/safe-fetch.ts`): upstream
  redirects are now followed manually (max 3 hops) and every `Location`
  target is re-validated against the private-host guard.
- **Production CSP no longer ships dev origins**: a build-only Vite plugin
  strips `http://127.0.0.1:8787` and bare `ws:` from `dist/index.html`
  (dev stays untouched; the plugin fails the build on token drift).

### Accessibility / UX
- Focus management on navigation: opening a feed moves focus to the feed
  title; going back restores it to the originating row/search input;
  deep-link cold loads don't steal focus.
- `aria-label` on the language and speed selects; `aria-busy` on result and
  episode lists while loading.
- **RTL**: direction-relevant physical CSS converted to logical properties —
  Arabic now mirrors the episode list, badges, settings drawer and toggles.
- **Touch targets**: interactive controls extended to ≥44px hit areas
  (settings, sort, transport, back, list actions) without visual changes.
- **Safe areas**: `viewport-fit=cover` + `safe-area-inset-top` padding on the
  header, home top bar and settings drawer (notched devices in standalone
  PWA mode).
- Design-token adoption across `components.css` (type/spacing/radius/motion)
  plus a single z-index scale (`--z-*`).

### Desktop
- `Cargo.toml`/`desktop/package.json` metadata fixed (crate `seseri`, real
  author/license/repository — was scaffold "A Tauri App"/"you"); all four
  version fields aligned at 3.1.0.

### Docs
- `SECURITY.md`: redirect re-validation documented; DNS-rebinding residual
  and unsigned-installer status listed as known risks.
- `docs/STORE.md`: iOS (App Store) durum/yol haritası section; KV id
  instruction de-drifted; release checklist updated.

### Changed
- **YouTube stream resolution rewritten** (`worker/src/innertube.ts`): the old
  path had broken on every front — PO-token enforcement caps IOS/MWEB/WEB
  URLs at the first ~2 MB, the TV/embedded clients now fail playability or
  need a JS evaluator workerd can't run, and the public Piped/Invidious pool
  is dead. Resolution now uses the PO-token-exempt `ANDROID_VR` client with a
  server-generated session and no player JS (direct URLs, full-range, lower
  CPU). **Caveat:** from the deployed Cloudflare Worker's datacenter IP,
  YouTube returns "Sign in to confirm you're not a bot" for most videos, so
  server-side audio (and thus lock-screen/background playback) succeeds only
  for the subset that isn't IP-walled; the rest fall back to the iframe embed,
  which mobile browsers pause on screen lock. Self-hosting the Worker on a
  residential IP (or adding cookie auth) lifts the wall. A one-time toast now
  warns when the embed fallback is in use (new i18n key `yt_embed_bg`).

### Fixed
- Search result rows are keyboard-operable (`role="button"`, `tabindex`,
  Enter/Space) — previously mouse/touch only.
- Focus rings restored on selects/range inputs that had `outline: none`
  with no `:focus-visible` replacement.
- Light theme tertiary text (`--text3`) darkened to meet WCAG AA (≥4.5:1).
- Sort direction label no longer wraps into 2–3 lines on narrow screens
  (hidden ≤520px; the toggle button still shows the direction).

### Removed
- Stale `docs/screens-v1/` screenshots (superseded by `screens-v2`).

## 3.0.0 — 2026-07-04

Full rewrite of the 3,700-line single-file app into a Vite + strict TypeScript
modular architecture (same features, same stored data — `pp_*` localStorage
keys remain compatible). Highlights:

### Added
- **YouTube search by name**: search results now show a YouTube section
  (channels, playlists, videos) next to podcasts — no link pasting needed.
  Worker endpoint `/v1/yt/search` (Innertube with a Piped-pool fallback),
  client falls back to public instances when the Worker is down.
- **YouTube background / lock-screen playback**: the Worker resolves streams
  via Innertube (multi-client, deciphered) and proxies the audio bytes
  range-aware (`/v1/yt/audio`) — the app plays them in a plain `<audio>`
  element with Media Session, so background and lock-screen controls work.
  Falls back to public Piped, then the official embed.
- **Offline listening**: episode downloads live in the Cache API and play
  (and seek) with no connection; feeds are cached in IndexedDB and refresh in
  the background (stale-while-revalidate).
- **Cloudflare Worker backend** (`worker/`): RSS/iTunes proxy with edge
  caching, SSRF guards and rate limiting, plus YouTube listing/stream
  resolution over a cron-health-checked Piped/Invidious pool. The client
  falls back to public proxies when the Worker is unreachable.
- **Mini player**: leaving a feed keeps playing; a floating transport on the
  home screen returns to the loaded feed without reloading.
- **Play queue**: queue episodes as "up next"; the queue wins over list order.
- **Auto theme** (default): follows the OS `prefers-color-scheme` live.
- **Desktop two-pane layout** (≥900px): library rail beside the episode pane.
- **OPML import/export**, JSON backup, storage usage + clear-downloads.
- **New "S" monogram brand** — single-stroke geometric S; the in-app logo
  draws itself once on load. Maskable + monochrome PNG variants generated
  from one SVG master (`scripts/icons.cjs`).
- **Store readiness**: completed web manifest (id, categories, shortcuts incl.
  a working `?resume=1`, wide/narrow screenshots, `launch_handler`,
  `display_override`), `.well-known/assetlinks.json` template, and a full
  release guide in `docs/STORE.md`.
- **Quality**: 51 frontend + 22 worker unit tests, `npm run verify` chain,
  headless-Edge smoke scripts (offline, worker, mini-player/queue).

### Changed
- Episode rows show a progress hairline and a "listened" state; feed-load
  errors offer a real retry button; settings drawer is a native `<dialog>`
  (focus trap + Esc); player status is announced via `aria-live`.
- CSP no longer needs `'unsafe-inline'` for scripts (typed DOM builder, no
  inline handlers).
- Back button on deep-linked visits now navigates home instead of leaving
  the site.

## 2.3.0 — 2026-06-20

### Changed
- **YouTube playback now uses a real audio stream when possible.** YouTube shows
  are resolved through public **Piped / Invidious** instances to a direct audio
  URL played by the normal `<audio>` element — so they behave like any podcast:
  **ad-free, background / lock-screen playback, resume, download**, the full
  episode list (up to ~200) **with real dates and durations**, highest-bitrate
  audio. Several instances are tried in parallel. On the embed fallback, missing
  episode titles are filled from noembed (keyless CORS oembed).
- **Graceful fallback.** If no Piped/Invidious instance serves the content (these
  public servers are often rate-limited or blocked by YouTube), the app falls back
  to the keyless feed (latest ~15) and the official `youtube-nocookie` IFrame
  embed for playback — in which case the embed's limits apply (possible ads, no
  mobile-background, no download). The video stays hidden (audio-only presentation).

### Notes
- Background playback, ad-free and per-episode dates depend on a healthy
  third-party instance; availability is outside the app's control.

## 2.2.0 — 2026-06-20

### Added
- **YouTube shows (link-based).** Paste a YouTube **playlist, channel or video**
  link into the search box to listen to shows that publish on YouTube. The episode
  list is built from YouTube's keyless Atom feed (the same CORS-proxy path used for
  RSS), and playback uses YouTube's official privacy-friendly IFrame embed
  (`youtube-nocookie.com`) — no API key, no third-party stream servers. The
  existing transport (play/pause, skip, scrubber, speed, prev/next, sleep timer,
  resume, lock-screen controls, deep links `?yt=…`, subscriptions) all work through
  a shared playback layer, so audio podcasts behave exactly as before.

### Notes / limitations (YouTube items only)
- YouTube's feed exposes only the **latest ~15 entries** (shown newest-aligned).
- **Download** is not offered for YouTube items (YouTube Terms); the per-row
  download button is hidden for these feeds.
- **Background audio** follows YouTube's own rules: it keeps playing in an
  unfocused desktop tab / installed PWA, but mobile browsers pause when the screen
  locks or the app is backgrounded — there is no compliant way to override that.
- A video whose owner disabled embedding can't be played; the player reports it.

### Security
- Content Security Policy tightened to the minimum needed for the embed:
  `script-src` adds only `https://www.youtube.com` (the IFrame API loader) and a
  new `frame-src` allows only `youtube-nocookie.com` / `youtube.com`. Service
  Worker cache bumped to `seseri-v3`.

## 2.1.0 — 2026-06-20

### Added
- **Waveform scrubber** — the flat progress bar is now an amplitude waveform.
  Bars are generated locally from a deterministic per-episode seed (mulberry32
  hashed from the track id; no audio analysis, which is impossible on
  cross-origin podcast MP3s). The played region fills with the accent via
  `clip-path`; drag to scrub with a time tooltip, a leading-edge playhead,
  keyboard support, and a subtle per-bar "breathing" only while playing.
- **Living equalizer** — the now-playing equalizer animates only during
  playback, and the currently-playing episode row shows a mini-equalizer in
  place of its index.
- **Design-token system** — spacing (`--s-*`), type (`--fs-*`), motion-duration
  (`--d-*`) and elevation scales; player rhythm and transitions routed through
  them. Now-playing title crossfades on track change.

### Fixed
- **Podcast load failure / "Failed to fetch."** The iTunes API echoes the
  request origin into `Access-Control-Allow-Origin`, but its CDN cached
  responses without varying on origin, so a response cached for one site was
  served to another and the browser blocked it as a CORS mismatch. Requests now
  go through `itunesFetch()` with a unique cache-busting parameter (plus a CORS
  proxy fallback), so every request gets a fresh, correctly-attributed response.
- **Light theme readability.** Surface/text tokens are properly themed; the
  wordmark sheen is now theme-aware (a violet shimmer on light instead of white,
  so "Seseri" no longer disappears under its animation); cleaner hero vignette;
  AA-legible captions on white.

### Changed
- **Path-independent deployment.** `manifest.json` `scope`/`start_url`, `sw.js`,
  and `404.html` now resolve relative paths, so the app runs at any base URL
  without per-path configuration (the project moved to the `seseri` repo →
  `iacbi.github.io/seseri/`). The Service Worker is **network-first for
  navigations** (new deploys are picked up immediately) and cache-first for
  static assets; cache bumped to `seseri-v2`.

### Performance
- Removed the stacked `backdrop-filter` blurs from the settings drawer (overlay
  + sliding panel + sticky header) that caused a large FPS drop on open/scroll;
  the drawer is now a solid surface with a plain scrim and composited slide.
- Episode rows use `content-visibility` so off-screen rows in long feeds are not
  rendered until scrolled into view.
- Continuous background motion pauses while the settings drawer is open; the
  animated hero-glow `blur()` filter was dropped (the radial gradient is already
  soft); scroll containers use momentum + `overscroll-behavior: contain`.

## 2.0.0 — 2026-06-18

### Changed
- **Rebrand to “Seseri.”** The app's display name is now *Seseri* everywhere it
  is user-facing: page title, brand mark, meta/Open Graph tags, PWA manifest
  (`name`/`short_name`), `document.title`, privacy policy and both READMEs. The
  GitHub Pages deploy path (`/podcast-player/`) is unchanged.
- **New visual identity.** Custom animated sound-wave SVG logo (replacing the
  headphone emoji) reused as the favicon; a signature electric-violet accent
  with depth gradients and glow over a deeper “studio” dark canvas; refreshed
  accent swatches. Three-role type system: Space Grotesk (display), DM Sans
  (body), DM Mono (labels/data). Dark, Light and OLED themes re-tuned to the
  new palette.
- Service Worker cache bumped to `seseri-v1`.

### Added
- Motion design: hero stagger-in with ambient glow, search↔player screen
  transitions, staggered episode-list reveal, shimmering skeleton loaders, a
  now-playing equalizer (animates only during playback), and spring button
  feedback. All animations honor `prefers-reduced-motion`.
- First-run interface language is auto-detected from `navigator.language`
  (falls back to Turkish).
- Responsive player controls wrap cleanly on narrow screens.

### Fixed
- Strings that bypassed the i18n system and stayed Turkish in every language
  are now localized in all 8 languages: episode-count unit, loading/skeleton
  text, error prefix, the “no episodes found” message, and the episode-name
  fallback (new `ep_fallback` key). Language switching no longer relies on a
  fragile hardcoded string comparison.

### Security
- RSS/iTunes artwork URLs are validated as `https` before being assigned to an
  `<img>` (matches the CSP `img-src` policy); thumbnails use
  `loading="lazy"` + `decoding="async"`; external links in the privacy policy
  use `rel="noopener noreferrer"`.

## 1.1.1 — 2026-06-10

### Fixed
- Light theme redesigned for readability: new palette (white cards on a soft
  grey canvas, darker text, stronger borders), accent-aware button text color
  via a luma check, and an accent-tinted active-row highlight that stays
  visible on white. Browser `theme-color` now follows the selected theme.
  Dark theme remains the default on first launch.
- Hardcoded blue hover/highlight colors (`.play-btn`, `.search-btn`, active
  episode row) now follow the selected accent color instead of always blue.
- "Oldest → Newest" option in the settings sort selector was missing its i18n
  binding and stayed in Turkish after a language change.
- `<html lang>` attribute now updates when the interface language changes
  (better screen-reader pronunciation and font selection).

### Changed
- Author/copyright attribution updated to **𝓐.𝓒.𝓑** (LICENSE, READMEs,
  `<meta name="author">`).
- README (EN + TR) rewritten: feature/shortcut tables, badges, quick-start and
  deployment sections, author section.
- Service Worker cache bumped to `podcast-player-v4`.

## 1.1.0 — 2026-06-10

### Fixed
- Sort toggle no longer highlights the wrong episode while one is playing
  (active episode was captured *after* the list was reversed).
- Filtering the episode list keeps tracking the playing episode; next/previous
  buttons are disabled instead of jumping to an unrelated episode.
- Service Worker offline fallback pointed at `/index.html` instead of
  `/podcast-player/index.html`; SW registration now uses a relative path.
- `404.html` redirected to the domain root instead of `/podcast-player/`.
- Episode durations were always formatted in Turkish ("2sa 30dk") regardless
  of the selected language; dates/durations now re-format on language change.
- The search button label reverted to Turkish ("Ara →") after every search.
- `localStorage` quota errors are now handled by pruning old progress entries
  and warning the user instead of silently losing data.
- Playback position is also flushed on `visibilitychange` (iOS Safari does not
  reliably fire `beforeunload`).
- Relative seeking is ignored until the audio duration is known instead of
  clamping the position to 0.

### Added
- Direct RSS feed URL support (via public CORS proxies: AllOrigins, corsproxy.io).
- Subscriptions: star podcasts and see them on the home screen.
- Shareable deep links: `?podcast=<id>` and `?rss=<url>`.
- Media Session API: lock-screen / headset controls with episode metadata.
- Sleep timer (15/30/60 minutes).
- Global keyboard shortcuts: Space, ←/→, ↑/↓.
- Accessibility: episode rows are keyboard-focusable buttons, settings panel
  is a proper dialog, icon buttons have labels.
- English README (`README.md`) + Turkish `README.tr.md`, LICENSE,
  CONTRIBUTING.md, SECURITY.md, Open Graph meta tags.

## 1.0.0 — 2026-03

- Initial release: iTunes search, full player, resume, themes, 8 languages,
  PWA with offline shell.
