<a id="top"></a>
# Seseri

A free, no-account podcast player that runs in the browser, installs as an app, and plays offline.

[![CI](https://github.com/IACBI/seseri/actions/workflows/ci.yml/badge.svg)](https://github.com/IACBI/seseri/actions/workflows/ci.yml)
[![GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-live-brightgreen)](https://iacbi.github.io/seseri/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![PWA](https://img.shields.io/badge/PWA-ready-5b8af5)](public/manifest.webmanifest)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)](tsconfig.json)

**Read this in:** [English](#english) · [Türkçe](#turkce)

---

<a id="english"></a>
## English

### Overview

Search Apple Podcasts or paste any RSS feed URL, then stream, resume, queue and
download episodes for offline listening. No account, no analytics, nothing to
sign up for.

The front end is Vite and strict TypeScript with no UI framework. An optional
Cloudflare Worker proxies and parses feeds, and stores the encrypted blob that
cross-device sync uses. The app ships as a PWA on GitHub Pages and as a Windows
app (a Tauri shell around the live site).

**Live:** https://iacbi.github.io/seseri/ ·
**Windows app:** [download the installer](https://github.com/IACBI/seseri/releases/latest)

The design is called "Sinyal": quiet surfaces, one amber accent and a
frequency-line waveform that moves only while something plays. There are four sections — **Home** (new episodes,
continue listening, subscriptions), **Search**, **Library** (subscriptions and
downloads) and **Settings** — in a bottom tab bar on phones and a left rail on
desktop, plus a full-screen **Now Playing** sheet.

### Features

| | |
|---|---|
| **Podcast search** | by name, Apple Podcasts link, or a direct RSS feed URL — or start from one of eight topics |
| **The whole archive** | episode lists come from the show's own feed, so they are the complete back catalogue, not the slice Apple returns (41 episodes of The Daily's 2 676). The Worker parses the feed when one is configured (The Daily: 19.95 MB of XML in, 2.28 MB of JSON out) and pages through archives longer than 5 000 episodes; otherwise the device parses it, once it has a [way to fetch it](#configuration) |
| **Played state** | finishing an episode marks it, or mark it yourself; filter a list to **All**, **Unplayed**, **In progress** or **Downloaded**. Marking an episode unplayed clears its saved position |
| **New episodes** | what has appeared across every show you follow since you last looked, on the home screen, with an app badge where the platform has one. "Check for new episodes" tells you when a show could not be reached |
| **Chapters & transcripts** | Podcasting 2.0 chapters as a list plus markers on the scrubber, and VTT/SRT transcripts cue by cue with the playing line highlighted and every line seekable. Chapters load when an episode starts, a transcript only when you open it |
| **Offline episodes** | downloads live in the Cache API and play (and seek) with no connection, showing a real percentage and cancellable while they run. Feeds are cached in IndexedDB, bounded (anything over 30 days old goes, then the oldest until the cache is under 80 MB, never below five feeds and never one you have downloads from) and refreshed in the background |
| **Automatic downloads** | optionally fetch new episodes of the shows you follow in the background, and optionally delete a download once the episode is finished — finished only, so nothing you are part-way through is removed |
| **Play queue** | queue any episode as "up next"; the queue wins over list order. Open it from the player or from the button beside the Library title. An episode that cannot be reached is passed over and stays queued |
| **Mini player** | leaving a feed keeps playing; the dock carries skip/play controls (plus prev/next and speed on wide screens) and a seekable progress line, and opens the full **Now Playing** sheet. A title too long for the dock drifts to its end and back once, and again when you point at it |
| **Now Playing sheet** | full-screen at every size: play/pause, prev/next, skip, speed 0.5×–2.5×, volume, sleep timer, episode notes, chapters, transcript — around a drag-to-seek waveform measured from the episode's own audio (flat when it cannot be measured, never made up) |
| **Per-show order** | a serial opens at episode one, everything else at the newest; or pick one order for every show |
| **Episode links** | share a link that opens on that episode, and from Now Playing at the moment you are at. If the show's address carries your own subscriber key, the app asks before sharing it |
| **Per-show speed** | a show can play at its own speed instead of the default; Settings lists the ones that do and resets them |
| **Skip intro and outro** | per show, from the scissors on its page: every episode starts past the opening jingle and finishes before the closing credits, then the queue or the next episode carries on. A seek into the credits plays them; very short episodes play whole |
| **Sleep timer** | presets or any duration, or stop at the end of the episode; live countdown, **+5 min**, gentle fade-out, pauses with playback and survives a reload |
| **Sharp artwork** | each surface requests the right rendition, so covers are never upscaled from a thumbnail; the Now Playing background can take the cover's dominant colour |
| **Volume** | a slider in Now Playing on every device, and in the dock from 1024px up; mute keeps the level you chose. Hidden on iOS, where the page may not set it |
| **Desktop layout** | from 900px a left rail replaces the tab bar, with Settings at its foot. Collapse it to an icon rail from the toggle beside the wordmark or with `[`; pointing at the collapsed rail peeks it open over the page |
| **Subscriptions** | follow a show with the Subscribe button on its page; OPML import and export (shows followed through Apple are exported with their feed address, so other podcast apps can read the file, and an import skips shows you already follow) plus a JSON backup |
| **Themes** | Auto (system), Dark (warm charcoal), Light (paper), OLED Black; seven accent colours |
| **Multilingual** | TR / EN / DE / FR / ES / AR / JA / RU, including right-to-left |
| **Accessible** | keyboard-operable throughout, live status regions, focus moved sensibly on navigation, `prefers-reduced-motion` respected. A long episode list is one tab stop with arrow keys between rows and across each row's buttons |
| **Private by construction** | no analytics, no accounts, and no third-party request to draw the interface — the typefaces are served from the app's own origin |
| **Recoverable** | if start-up fails the app says so, with a reload button and a two-tap data wipe, instead of a blank page. Settings can copy a diagnostics report to the clipboard; it is sent nowhere |

#### Cross-device sync

Off until you turn it on, and account-free. One device generates a pairing code
in **Settings → Cross-device sync**; type it into the other and they share
resume positions, played marks, the last-played episode per show,
subscriptions and the queue.

The payload is encrypted on the device. Two independent values are derived from
the code with HKDF-SHA256 — the id the server files the row under, and the
AES-GCM key — so the backend holds bytes it cannot read.

- Font size, theme, volume and speeds are **not** synced; they belong to the
  device.
- Writes on two devices within a minute of each other count as simultaneous,
  and the further position wins.
- A device left open catches up when you come back to it, and an episode
  paused there moves to where the other device stopped, so play continues from
  the newer position. Marking an episode unplayed carries over too, position
  and all.
- **Clear all progress** reaches your other devices as well. **Clear all data**
  erases only the device you press it on.
- The server drops a stored copy that was never updated after it was created
  once it is 7 days old, and any other after 180 days without a sync.
- Unlinking stops syncing on that device and keeps everything it already has.
  **Delete server data** erases the stored copy and ends the code: your other
  devices stop syncing the next time they try, and keep what they have. The
  server remembers for 180 days that the code was deleted.
- **Keep the code.** It is the only credential; lose it and the synced copy is
  gone, though each device keeps its own data.

### Requirements

To use it: any current browser. Chromium-based browsers and Safari can install
it as an app.

To work on it:

- **Node.js 22** or newer (the Worker's tooling needs 22; CI runs 22).
- A Chromium browser for the headless smoke tests — Chrome is found
  automatically, `SESERI_BROWSER` points at another.
- For the Worker: a Cloudflare account (the free tier is enough).
- For the Windows app: the Rust toolchain, which Tauri needs.

### Installation

**As a listener**

- **Web:** open https://iacbi.github.io/seseri/ and use the browser's
  *Install app* option to put it on the home screen or desktop.
- **Windows:** the ~1.8 MB NSIS installer on
  [GitHub Releases](https://github.com/IACBI/seseri/releases/latest). It loads
  the live site, so it updates with every web release. It is not code-signed
  yet, so SmartScreen warns on first run.
- **Android:** install it from Chrome, as above. A Google Play package is
  prepared with [PWABuilder](https://www.pwabuilder.com/) but is not publicly
  available.

The release steps for each channel are in [docs/STORE.md](docs/STORE.md).

**For development**

```bash
git clone https://github.com/IACBI/seseri.git
cd seseri
npm install
npm --prefix worker install   # only if you run the Worker
```

### Usage

```bash
npm run dev           # http://localhost:5199
npm run worker:dev    # the Worker on http://127.0.0.1:8787 (optional)
```

`.env.development` points the dev server at the local Worker; without it
running, the app behaves as described under [Configuration](#configuration).

| Script | What it does |
|---|---|
| `npm run dev` / `build` / `preview` | dev server / production build / serve `dist` |
| `npm test` | the unit suites (Vitest) |
| `npm run lint` / `typecheck` | ESLint / `tsc --noEmit` |
| `npm run worker:dev` / `worker:test` | the Worker under `wrangler dev` / its tests in the Workers runtime |
| `npm run verify` | lint, typecheck, unit tests, build, Worker typecheck and tests — the gate before any change |
| `npm run smoke` | the nine headless browser smokes CI runs |
| `node scripts/smoke-p4-worker.cjs` | a real RSS feed through the local Worker (needs `worker:dev`) |
| `node scripts/smoke-live.cjs [url]` | the deployed site against real CDNs, including CSP violations |
| `node scripts/store-shots.cjs` | regenerate the install screenshots in `public/screenshots/` |
| `node scripts/shot.cjs [dir]` | regenerate the reference screenshots in `docs/screens-v4/` |
| `node scripts/audit-layout.cjs [--quick]` | measure overlaps, clipping, small targets and sideways scroll across viewports, themes, font sizes and languages |
| `node scripts/icons.cjs` | regenerate every PNG icon; the script holds its own copy of the mark in `public/icons/seseri.svg` |

#### Keyboard shortcuts

None of them fire while you type in a field. The transport keys follow whatever
is playing, so they work from any view. **Settings → Playback → Keyboard
shortcuts** switches them off; `Esc` and the keys inside a list or on the seek
bar stay.

| Key | Action |
|-----|--------|
| `Space` | Play / pause |
| `←` / `→` | Seek back / forward |
| `↑` / `↓` | Previous / next episode |
| `Home` / `End` on the seek bar | Jump to the start / end of the episode |
| `[` | Collapse or expand the rail (desktop) |
| `Esc` | Close the Now Playing sheet (the system Back gesture does too) |
| `?` | Show the shortcut list |
| `↑` / `↓` in a list | Move between episode rows (`←` / `→` for a row's own buttons) |

### Configuration

Build-time variables:

| Variable | Meaning |
|---|---|
| `VITE_API_BASE` | the Worker's URL. Empty means no Worker: RSS feeds then load only through the public proxies, which each listener has to turn on |
| `VITE_SYNC` | `1` turns on cross-device sync, which also needs `VITE_API_BASE`. Separate on purpose, so sync can be switched off without losing the feed and iTunes proxies |

The GitHub Pages workflow reads both from repository variables of the same
names.

**Running your own Worker.** Deploy with `cd worker && npx wrangler login && npx wrangler deploy`.
On a new Cloudflare account, put your own D1 database id in
`worker/wrangler.jsonc` and create the table with
`npx wrangler d1 migrations apply seseri-sync --remote`. The Worker answers only
the origins listed in `ALLOWED_ORIGINS` in `worker/src/index.ts`, so add your
own site there. `SYNC_MAX_ROWS` and `SYNC_MAX_BYTES` (Worker vars, default
50,000 rows and 250 MiB, which leaves room on D1's free plan) cap the sync table; past
them, new pairings are refused until the sweep frees room. On a paid plan you
can raise them.

Release tags also deploy the Worker through `.github/workflows/worker.yml`,
once its `worker-production` environment has `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID` secrets (the token needs the "Edit Cloudflare Workers" template plus D1 edit,
for the migrations step). It runs the Worker's tests first and probes the
deployed URL afterwards; a fork has to change that URL to its own.

**Without a Worker, or when it cannot answer,** search still works, because the
app asks iTunes directly from the browser. Apple sometimes refuses requests from Cloudflare's servers;
when the Worker reports that, the app goes to iTunes directly for the next 30
minutes and then tries the Worker again. Feeds are different: most hosts do not let
a browser read them, so without the Worker the only route is a public CORS
proxy. Those are **off by default** (Settings → Privacy), because their
operators would see every feed you open. While they are off, a show
this device has not opened before fails with a message that says why, or, if it
came from Apple's catalogue, lists only the episodes Apple returns. A feed URL recognised as carrying a private
subscriber token (Patreon, Memberful, Substack and the like) is never sent to
them, whatever the setting — it goes through your own Worker or fails with a
clear message. The app does not write it to the address bar or the browser's
history either: a short key stands in for it there, which opens the show only in
this browser.

### Contributing

The rules a change has to satisfy — the XSS invariant, complete translations,
design tokens, settings validation, the CSP — are in
[CONTRIBUTING.md](CONTRIBUTING.md). Run `npm run verify`, and the smoke that
covers the area you touched, before opening a pull request. The manual release
checklist is [docs/TESTPLAN.md](docs/TESTPLAN.md).

```
.
├── index.html             # Vite entry (CSP, meta, manifest link)
├── src/
│   ├── app.ts             # boot & wiring
│   ├── feeds/             # search, RSS scanning (shared with the Worker), proxy chain,
│   │                      # archive paging, Apple→feed id remap, new episodes, show notes
│   ├── player/            # audio engine, recovery, prefetch, downloads, chapters,
│   │                      # transcripts, sleep timer, media session
│   ├── state/             # signals: settings, queue, per-show speed and trims, sleep timer
│   ├── storage/           # localStorage keys, IndexedDB, OPML, backup
│   ├── sync/              # pairing code, encryption, merge, transport
│   ├── ui/                # views, router, playback controller, shell and widgets
│   ├── i18n/              # 8 languages (tr, en bundled; the rest load on demand),
│   │                      # a missing key is a compile error
│   ├── lib/               # pure helpers: formatting, artwork URLs, scrub maths,
│   │                      # the Trusted Types policy
│   ├── styles/            # design tokens, layers, one stylesheet per view, fonts
│   └── sw.ts              # service worker
├── worker/                # Cloudflare Worker (Hono): /v1/feed /v1/parse /v1/sidecar /v1/itunes /v1/sync
├── desktop/               # Tauri v2 shell for Windows
├── public/                # manifest, icons, install screenshots, privacy policy
├── scripts/               # smoke tests, screenshot and icon generators
├── tests/                 # cross-package checks: desktop CSP, version sync
└── docs/                  # test plan, store guide, reference screenshots
```

### License

[MIT](LICENSE) © 2026 **𝓐.𝓒.𝓑** — bozdogancanahmet@gmail.com. Privacy policy:
[public/privacy-policy.html](public/privacy-policy.html).

[⬆ Back to top](#top)

---

<a id="turkce"></a>
## Türkçe

### Genel Bakış

Apple Podcasts'te ara ya da herhangi bir RSS adresini yapıştır; bölümleri
dinle, kaldığın yerden devam et, kuyruğa ekle, çevrimdışı dinlemek için indir.
Hesap yok, analitik yok, üye olunacak bir şey yok.

Ön yüz, arayüz çatısı kullanmadan Vite ve strict TypeScript ile yazıldı.
İsteğe bağlı bir Cloudflare Worker feed'leri vekil olarak çeker ve ayrıştırır,
cihazlar arası eşitlemenin şifreli verisini de o saklar. Uygulama GitHub
Pages'te PWA olarak ve Windows uygulaması olarak (canlı siteyi saran bir Tauri
kabuğu) yayınlanıyor.

**Canlı:** https://iacbi.github.io/seseri/ ·
**Windows uygulaması:** [kurulumu indir](https://github.com/IACBI/seseri/releases/latest)

Tasarımın adı "Sinyal": sade yüzeyler, tek bir kehribar vurgu ve
yalnızca çalarken hareket eden bir frekans çizgisi. Dört bölüm var — **Ana
sayfa** (yeni bölümler, kaldığın yerden devam et, abonelikler), **Ara**,
**Kütüphane** (abonelikler ve indirilenler) ve **Ayarlar**. Telefonda alttaki sekme
çubuğunda, masaüstünde soldaki şeritte durur; bir de tam ekran **Şu an çalıyor**
paneli var.

### Özellikler

| | |
|---|---|
| **Podcast arama** | isim, Apple Podcasts linki veya doğrudan RSS adresi — ya da sekiz konu başlığından biriyle başla |
| **Arşivin tamamı** | bölüm listeleri yayının kendi feed'inden gelir; Apple'ın döndürdüğü dilim değil (The Daily'nin 2 676 bölümünden 41'i), arşivin tümü. Worker yapılandırılmışsa feed'i o ayrıştırır (The Daily: 19,95 MB XML girer, 2,28 MB JSON çıkar) ve 5 000 bölümden uzun arşivleri sayfa sayfa getirir; yoksa, feed'i [çekecek bir yol](#yapilandirma) bulduğunda cihaz ayrıştırır |
| **Dinlendi durumu** | bölümü bitirmek işaretler, istersen kendin de işaretlersin; liste **Tümü**, **Dinlenmemiş**, **Devam eden** veya **İndirilenler** olarak süzülür. Bir bölümü dinlenmedi işaretlemek kayıtlı konumunu da siler |
| **Yeni bölümler** | takip ettiğin yayınlarda en son baktığından beri ne çıktıysa ana sayfada toplanır, platform destekliyorsa uygulama simgesinde sayıyla. "Yeni bölümleri kontrol et", ulaşılamayan yayın olursa bunu söyler |
| **Başlıklar ve konuşma metni** | Podcasting 2.0 başlıkları hem liste olarak hem sarma çizgisinin üstünde işaretlerle; VTT/SRT konuşma metni satır satır, çalan satır vurgulu, her satıra atlanabilir. Başlıklar bölüm başlayınca, konuşma metni ancak sen açınca iner |
| **Çevrimdışı bölümler** | indirilenler Cache API'de durur, bağlantısız çalar ve sarılır; inerken gerçek yüzde gösterir, iptal edilebilir. Feed'ler IndexedDB'de önbelleğe alınır ve sınırlıdır (30 günden eskiler silinir, sonra önbellek 80 MB'ın altına inene kadar en eskiler — ama hiçbir zaman beş feed'in altına inmez, indirilmiş bölümü olan feed de silinmez) ve arka planda tazelenir |
| **Otomatik indirme** | takip ettiğin yayınların yeni bölümleri istersen arka planda iner; istersen bölüm bitince kopyası silinir — yalnızca bitenler, yarısında bıraktığın hiçbir şey silinmez |
| **Kuyruk** | herhangi bir bölümü "sıradaki" yap; kuyruk, liste sırasından önce gelir. Oynatıcıdan ya da Kütüphane başlığının yanındaki düğmeden açılır. Ulaşılamayan bölüm atlanır ama kuyrukta kalır |
| **Mini oynatıcı** | feed'den çıkınca çalma sürer; alttaki çubukta atlama/oynatma düğmeleri (geniş ekranda önceki/sonraki ve hız) ve sarılabilir bir ilerleme çizgisi var, tam **Şu an çalıyor** panelini açar. Sığmayan başlık bir kez sonuna kadar kayıp geri döner, üzerine gelince yeniden kayar |
| **Şu an çalıyor paneli** | her ekran boyutunda tam ekran: oynat/duraklat, önceki/sonraki, atlama, 0.5×–2.5× hız, ses düzeyi, uyku zamanlayıcısı, bölüm notları, başlıklar, konuşma metni — bölümün kendi sesinden ölçülen, sürüklenerek sarılan bir dalga-formun çevresinde (ölçülemezse düz kalır, uydurulmaz) |
| **Podcast'e göre sıra** | dizi biçimindeki podcast birinci bölümden, diğerleri en yeniden açılır; istersen hepsi için tek bir sıra seç |
| **Bölüm linkleri** | o bölümü açan bir link paylaş; oynatıcıdan paylaşırsan bulunduğun andan açılır. Podcast'in adresinde sana ait bir abone anahtarı varsa uygulama paylaşmadan önce sorar |
| **Yayın başına hız** | bir yayın varsayılan hız yerine kendi hızıyla çalabilir; Ayarlar bunları listeler ve sıfırlar |
| **Giriş ve kapanışı atla** | yayının sayfasındaki makas simgesinden, yayın başına: her bölüm açılış müziğinin ardından başlar, kapanış jeneriğinden önce biter, sonra sıra ya da sonraki bölüm devam eder. Jeneriğe elle sararsan çalar; çok kısa bölümler baştan sona çalar |
| **Uyku zamanlayıcısı** | hazır süreler ya da istediğin süre, veya bölüm sonunda dur; canlı geri sayım, **+5 dk**, sesi yavaşça kısarak kapanma; duraklatınca durur, sayfa yenilenince kaybolmaz |
| **Net kapak görselleri** | her yüzey doğru çözünürlüğü ister, kapak küçük bir görselden büyütülmez; oynatıcının arka planı kapağın baskın rengini alabilir |
| **Ses düzeyi** | her cihazda oynatıcı panelinde, 1024px'ten itibaren alttaki çubukta da bir sürgü; sessize almak seçtiğin seviyeyi korur. iOS'ta gizlidir, orada sayfanın sesi ayarlamasına izin verilmez |
| **Masaüstü düzeni** | 900px'ten itibaren sekme çubuğunun yerini soldaki şerit alır, Ayarlar en altta durur. Kelime markasının yanındaki düğmeyle ya da `[` tuşuyla simge şeridine daraltılır; daraltılmış şeridin üzerine gelince sayfanın üstünde açılır |
| **Abonelikler** | bir yayını sayfasındaki Abone ol düğmesiyle takip et; OPML içe ve dışa aktarma (Apple üzerinden takip edilen yayınlar feed adresleriyle dışa aktarılır, böylece diğer podcast uygulamaları dosyayı okuyabilir; içe aktarma zaten takip ettiklerini atlar) ve JSON yedek |
| **Temalar** | Otomatik (sistem), Koyu (sıcak antrasit), Açık (kâğıt), OLED Siyah; yedi vurgu rengi |
| **Çok dilli** | TR / EN / DE / FR / ES / AR / JA / RU, sağdan sola yazılan diller dahil |
| **Erişilebilir** | baştan sona klavyeyle kullanılır, durum mesajları ekran okuyucuya duyurulur, gezinmede odak yerinde kalır, `prefers-reduced-motion`'a uyulur. Uzun bir bölüm listesi tek sekme durağıdır; satırlar arasında ve satırın düğmeleri arasında ok tuşlarıyla gezilir |
| **Yapısı gereği özel** | analitik yok, hesap yok, arayüzü çizmek için üçüncü tarafa istek yok — yazı tipleri de uygulamanın kendi adresinden gelir |
| **Kendini kurtarabilir** | açılış başarısız olursa boş sayfa yerine bunu söyler: yeniden yükleme düğmesi ve iki dokunuşla veri silme. Ayarlar bir tanılama raporunu panoya kopyalayabilir; rapor hiçbir yere gönderilmez |

#### Cihazlar arası eşitleme

Sen açana kadar kapalı ve hesap gerektirmiyor. Bir cihaz **Ayarlar → Cihazlar
arası eşitleme**'de bir eşleştirme kodu üretir; kodu öbürüne yazınca kaldığın
konumlar, dinlendi işaretleri, her yayında en son dinlenen bölüm, abonelikler
ve kuyruk ortak olur.

Veri cihazda şifrelenir. Koddan HKDF-SHA256 ile birbirinden bağımsız iki değer
türetilir — sunucunun satırı sakladığı kimlik ve AES-GCM anahtarı — yani arka
uç okuyamadığı baytları tutar.

- Yazı boyutu, tema, ses düzeyi ve hızlar eşitlenmez; bunlar cihaza aittir.
- İki cihazın bir dakika içindeki yazmaları eşzamanlı sayılır, daha ileri olan
  konum kazanır.
- Açık bırakılan cihaz, ona döndüğünde öbür cihazın kaldığı yeri alır; orada
  duraklatılmış bölüm de yeni konuma geçer, yani oynatınca kaldığın yerden
  devam eder. Bir bölümü dinlenmedi olarak işaretlemek de konumuyla birlikte
  öbür cihaza geçer.
- **Tüm ilerlemeyi sıfırla** öbür cihazlarına da yansır. **Tüm verileri temizle**
  yalnızca bastığın cihazı siler.
- Sunucu, oluşturulduktan sonra hiç güncellenmeyen kopyayı 7 gün sonra,
  diğerlerini 180 gün eşitleme olmazsa siler.
- Bağlantıyı kesmek yalnızca o cihazda eşitlemeyi durdurur, cihazdaki veriye
  dokunmaz. **Sunucu verisini sil** saklanan kopyayı siler ve kodu geçersiz
  kılar: öbür cihazların bir sonraki denemede eşitlemeyi bırakır, kendi verisini
  korur. Sunucu bu kodun silindiğini 180 gün hatırlar.
- **Kodu sakla.** Tek kimlik bilgisi odur; kaybedersen eşitlenen kopya da gider,
  ama her cihaz kendi verisini korur.

### Gereksinimler

Kullanmak için: güncel herhangi bir tarayıcı. Chromium tabanlı tarayıcılar ve
Safari uygulama olarak kurabilir.

Üzerinde çalışmak için:

- **Node.js 22** veya üstü (Worker araçları 22 istiyor; CI da 22 kullanıyor).
- Tarayıcıda koşan smoke testleri için bir Chromium — Chrome kendiliğinden
  bulunur, başkası için `SESERI_BROWSER` kullanılır.
- Worker için bir Cloudflare hesabı (ücretsiz katman yeterli).
- Windows uygulaması için Tauri'nin istediği Rust araç zinciri.

### Kurulum

**Dinleyici olarak**

- **Web:** https://iacbi.github.io/seseri/ adresini aç, tarayıcının
  *Uygulamayı yükle* seçeneğiyle ana ekrana ya da masaüstüne ekle.
- **Windows:** [GitHub Releases](https://github.com/IACBI/seseri/releases/latest)'teki
  ~1,8 MB'lık NSIS kurulumu. Canlı siteyi açtığı için her web sürümüyle
  kendiliğinden güncellenir. Henüz kod imzası yok, bu yüzden SmartScreen ilk
  açılışta uyarır.
- **Android:** yukarıdaki gibi Chrome'dan yükle. Google Play paketi
  [PWABuilder](https://www.pwabuilder.com/) ile hazırlanıyor ama herkese açık
  değil.

Her kanalın yayın adımları [docs/STORE.md](docs/STORE.md)'de.

**Geliştirme için**

```bash
git clone https://github.com/IACBI/seseri.git
cd seseri
npm install
npm --prefix worker install   # only if you run the Worker
```

### Kullanım

```bash
npm run dev           # http://localhost:5199
npm run worker:dev    # the Worker on http://127.0.0.1:8787 (optional)
```

`.env.development` geliştirme sunucusunu yerel Worker'a yönlendirir; Worker
çalışmıyorsa ne olduğu [Yapılandırma](#yapilandirma)'da anlatılıyor.

| Betik | Ne yapar |
|---|---|
| `npm run dev` / `build` / `preview` | geliştirme sunucusu / üretim derlemesi / `dist`'i sunar |
| `npm test` | birim testleri (Vitest) |
| `npm run lint` / `typecheck` | ESLint / `tsc --noEmit` |
| `npm run worker:dev` / `worker:test` | Worker'ı `wrangler dev` altında çalıştırır / testlerini Workers çalışma ortamında koşar |
| `npm run verify` | lint, tip denetimi, birim testleri, derleme, Worker tip denetimi ve testleri — her değişiklikten önceki kapı |
| `npm run smoke` | CI'ın koştuğu dokuz tarayıcı smoke testi |
| `node scripts/smoke-p4-worker.cjs` | gerçek bir RSS feed'ini yerel Worker üzerinden dener (`worker:dev` gerekir) |
| `node scripts/smoke-live.cjs [url]` | yayındaki siteyi gerçek CDN'lere karşı dener, CSP ihlalleri dahil |
| `node scripts/store-shots.cjs` | `public/screenshots/` içindeki yükleme ekran görüntülerini yeniden üretir |
| `node scripts/shot.cjs [dir]` | `docs/screens-v4/` içindeki başvuru ekran görüntülerini yeniden üretir |
| `node scripts/audit-layout.cjs [--quick]` | ekran boyutu, tema, yazı boyutu ve dil kombinasyonlarında çakışma, kırpılma, küçük dokunma alanı ve yatay kaydırmayı ölçer |
| `node scripts/icons.cjs` | tüm PNG simgeleri yeniden üretir; `public/icons/seseri.svg`'deki işaretin kopyası betiğin içindedir |

#### Klavye kısayolları

Bir alana yazarken hiçbiri çalışmaz. Oynatma tuşları o an çalanı izler, yani
her görünümde işe yarar. **Ayarlar → Oynatma → Klavye kısayolları**
hepsini kapatır; `Esc` ile liste içindeki ve konum çubuğundaki tuşlar kalır.

| Tuş | İşlev |
|-----|--------|
| `Space` | Oynat / duraklat |
| `←` / `→` | Geri / ileri sar |
| `↑` / `↓` | Önceki / sonraki bölüm |
| Konum çubuğunda `Home` / `End` | Bölümün başına / sonuna git |
| `[` | Şeridi daralt veya genişlet (masaüstü) |
| `Esc` | Şu an çalıyor panelini kapat (sistemin Geri hareketi de kapatır) |
| `?` | Kısayol listesini göster |
| Listede `↑` / `↓` | Bölüm satırları arasında gezin (`←` / `→` satırın kendi düğmeleri) |

<a id="yapilandirma"></a>
### Yapılandırma

Derleme sırasındaki değişkenler:

| Değişken | Anlamı |
|---|---|
| `VITE_API_BASE` | Worker'ın adresi. Boşsa Worker yok demektir: RSS feed'leri yalnızca herkese açık vekillerle yüklenir, onları da her dinleyicinin kendisi açması gerekir |
| `VITE_SYNC` | `1`, cihazlar arası eşitlemeyi açar; ayrıca `VITE_API_BASE` gerekir. Bilerek ayrı: eşitleme kapatılırken feed ve iTunes vekilleri ayakta kalır |

GitHub Pages iş akışı ikisini de aynı adlı repo değişkenlerinden okur.

**Kendi Worker'ını çalıştırmak.** `cd worker && npx wrangler login && npx wrangler deploy`
ile yayınla. Yeni bir Cloudflare hesabında `worker/wrangler.jsonc`'deki D1
veritabanı kimliğini kendininkiyle değiştir ve tabloyu
`npx wrangler d1 migrations apply seseri-sync --remote` ile oluştur. Worker
yalnızca `worker/src/index.ts`'deki `ALLOWED_ORIGINS` listesindeki adreslere
yanıt verir; kendi siteni oraya ekle. `SYNC_MAX_ROWS` ve `SYNC_MAX_BYTES`
(Worker değişkenleri, varsayılan 50.000 satır ve 250 MiB; D1'in ücretsiz
planında pay bırakır) eşitleme tablosunu sınırlar; aşılınca temizlik yer açana kadar
yeni eşleştirme kabul edilmez. Ücretli planda yükseltebilirsin.

`worker-production` ortamında `CLOUDFLARE_API_TOKEN` ve
`CLOUDFLARE_ACCOUNT_ID` secret'ları tanımlıysa her sürüm tag'i Worker'ı `.github/workflows/worker.yml` ile de
yayınlar (token için "Edit Cloudflare Workers" şablonu ve migration adımı için
D1 düzenleme izni gerekir). Önce Worker testlerini çalıştırır, yayından sonra
canlı adresi yoklar; fork'ta o adresi kendininkiyle değiştirmen gerekir.

**Worker yoksa ya da yanıt veremiyorsa** arama yine çalışır, çünkü uygulama
iTunes'a tarayıcıdan doğrudan gider. Apple zaman zaman Cloudflare sunucularından gelen istekleri
reddediyor; Worker bunu bildirince uygulama sonraki 30 dakika doğrudan gider,
sonra Worker'ı yeniden dener. Feed'lerde durum farklı: çoğu sunucu
feed'ini tarayıcıya okutmaz, bu yüzden Worker olmayınca tek yol herkese açık bir
CORS vekilidir. Bunlar **varsayılan olarak kapalıdır** (Ayarlar → Gizlilik),
çünkü işletmecileri açtığın her feed'i görür. Kapalıyken bu
cihazda daha önce açılmamış bir yayın, nedenini söyleyen bir mesajla açılmaz;
Apple kataloğundan geldiyse yalnızca Apple'ın verdiği bölümleri gösterir. Özel abone anahtarı taşıdığı anlaşılan bir
feed adresi (Patreon, Memberful, Substack ve benzerleri) ayar ne olursa olsun
onlara gönderilmez — kendi Worker'ından geçer ya da açık bir hata mesajıyla
başarısız olur. Uygulama bu adresi adres çubuğuna ve tarayıcı geçmişine de
yazmaz; yerine, yayını yalnızca bu tarayıcıda açan kısa bir anahtar koyar.

### Katkı

Bir değişikliğin uyması gereken kurallar — XSS değişmezi, eksiksiz çeviriler,
tasarım token'ları, ayar doğrulaması, CSP —
[CONTRIBUTING.md](CONTRIBUTING.md)'de. Pull request açmadan önce `npm run verify`'ı
ve dokunduğun alanı kapsayan smoke testini çalıştır. Elle yapılan sürüm kontrol
listesi [docs/TESTPLAN.md](docs/TESTPLAN.md)'de.

```
.
├── index.html             # Vite entry (CSP, meta, manifest link)
├── src/
│   ├── app.ts             # boot & wiring
│   ├── feeds/             # search, RSS scanning (shared with the Worker), proxy chain,
│   │                      # archive paging, Apple→feed id remap, new episodes, show notes
│   ├── player/            # audio engine, recovery, prefetch, downloads, chapters,
│   │                      # transcripts, sleep timer, media session
│   ├── state/             # signals: settings, queue, per-show speed and trims, sleep timer
│   ├── storage/           # localStorage keys, IndexedDB, OPML, backup
│   ├── sync/              # pairing code, encryption, merge, transport
│   ├── ui/                # views, router, playback controller, shell and widgets
│   ├── i18n/              # 8 languages (tr, en bundled; the rest load on demand),
│   │                      # a missing key is a compile error
│   ├── lib/               # pure helpers: formatting, artwork URLs, scrub maths,
│   │                      # the Trusted Types policy
│   ├── styles/            # design tokens, layers, one stylesheet per view, fonts
│   └── sw.ts              # service worker
├── worker/                # Cloudflare Worker (Hono): /v1/feed /v1/parse /v1/sidecar /v1/itunes /v1/sync
├── desktop/               # Tauri v2 shell for Windows
├── public/                # manifest, icons, install screenshots, privacy policy
├── scripts/               # smoke tests, screenshot and icon generators
├── tests/                 # cross-package checks: desktop CSP, version sync
└── docs/                  # test plan, store guide, reference screenshots
```

### Lisans

[MIT](LICENSE) © 2026 **𝓐.𝓒.𝓑** — bozdogancanahmet@gmail.com. Gizlilik
politikası: [public/privacy-policy.html](public/privacy-policy.html).

[⬆ Başa Dön](#top)
