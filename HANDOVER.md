# Handover

This document records the current state, architecture, decisions, gotchas, and next steps for `gym-stuff` so a new session can continue without rereading the chat history.

## Current state

The repository `JimsterZ/gym-stuff` hosts a zero-build mobile web app on GitHub Pages from the `main` branch root (`/`).

- Live app URL: `https://jimsterz.github.io/gym-stuff/`
- Deep links: `#push`, `#pull`, and `#legs` (the app also accepts `?program=<id>` or `?workout=<id>`)
- Latest synced Apple Notes: **Pull Session** and **Legs Session** were written directly to Apple Notes via `osascript` (nine verified hyperlinks each). **Push Session** was previously delivered via Rich Text clipboard before Notes Automation permission succeeded.

### User context and program rules

- Equipment preference: Technogym machines (Pure Strength, Artis, Selection, Multipower Smith Machine) and dumbbells first. The user is a novice with cables, so keep cable exercises minimal and include numbered setup steps.
- Physical constraints: no reported knee, shoulder, or lower-back injuries.
- Session structure: target 45 to 55 minutes per workout using five core exercises (15 core sets) and one optional finisher (2 optional sets). Place heavy compound lifts first and isolation lifts second.
- Video preference: verified portrait YouTube Shorts with clear form cues, preferring Andrew Kwong (DeltaBolic) when available.

## Architecture

The project uses static ES modules with zero build step and zero external JS or CSS dependencies.

To inspect the current repository tree, run `find . -maxdepth 2 -not -path './.git*' | sort`.

- `data/workouts.js` exports `PROGRAMS`, the single source of truth shared by the web app and the Apple Notes sync script. It currently defines `push`, `pull`, and `legs`.
- `index.html`, `styles.css`, `app.js`, `manifest.webmanifest`, and `assets/icon.svg` implement the mobile-first web app and iOS Home Screen metadata.
- `scripts/sync-apple-note.mjs` imports `PROGRAMS` from `data/workouts.js` and outputs escaped Apple Notes HTML (`--mode html`), copies Rich Text via `textutil` and `pbcopy` (`--mode clipboard`), or updates Apple Notes idempotently via `osascript` (`--mode notes`).
- `programs/push.md`, `programs/pull.md`, and `programs/legs.md` mirror the three programs in Markdown with `## Session Log` check-in sections.
- `README.md` indexes live links, program guides, and Apple Notes sync commands.

### Runtime state in `app.js`

- Dynamic program switcher: `#program-switcher` renders one button per entry in `PROGRAMS` using `shortTitle`. Adding a fourth program to `data/workouts.js` adds a fourth tab with no HTML, CSS, or JS changes.
- Initial program resolution order: URL query (`?program=` or `?workout=`), URL hash (`#push`, `#pull`, `#legs`), `localStorage` key `gym-stuff:active-program:v1`, then `PROGRAMS[0]`.
- Per-day session storage: `localStorage` key `gym-stuff:session:v1:<programId>:<YYYY-MM-DD>` using the local calendar date. `sanitizeSession` validates all parsed fields at the storage boundary so corrupt or older state falls back cleanly.
- Rest timer state machine: uses an explicit status object (`idle`, `running`, `done`) with `endsAtMs`. Remaining seconds compute from `endsAtMs - Date.now()` on interval and `visibilitychange`, so locking a phone does not drift the countdown. Switching program tabs preserves any running rest timer.
- Video embeds: exercise cards render a tap-to-load `hqdefault.jpg` thumbnail button. Tapping mounts `https://www.youtube-nocookie.com/embed/<id>?playsinline=1&rel=0` inline alongside an **Open in YouTube** fallback link. Exercises with `altVideo` render a swap toggle using `video.label` and `altVideo.label`.

## Key decisions

| Decision | Choice made | Rejected alternative | Reason |
| --- | --- | --- | --- |
| Workout data source | One ES module (`data/workouts.js`) imported by both `app.js` and `scripts/sync-apple-note.mjs` | Separate hardcoded lists per consumer | Prevents drift between the web app and Apple Notes exports. |
| Hosting | Public GitHub Pages from `main` root with zero build toolchain | Local `.html` files in iCloud Drive or a bundled framework | YouTube blocks embeds on `file://` origins, and static root serving deploys in under 30 seconds. |
| Multi-program UX | Single app with dynamic segmented tabs and hash routing | Separate `push.html`, `pull.html`, and `legs.html` pages | One iPhone Home Screen icon covers every training day and avoids duplicating UI code. |
| Video loading | Tap-to-load thumbnail facade mounting `youtube-nocookie.com` iframe on click | Mounting six iframes on initial page load | Keeps page loads fast on cellular gym connections and prevents scroll jank. |
| Pull workout reshape | Pulldown Pure, Low Row Pure (close), Row Pure (wide), Reverse Pec Deck (Face Pull swap), EZ-Bar Curl (Preacher Curl swap), optional Ab Crunch | Original list with three redundant horizontal rows and no rear-delt work | Balances vertical pull, horizontal pull, rear delts, and biceps within 50 minutes. |
| Legs workout reshape | Multipower Squat (Hack Squat swap), Dumbbell RDL, Seated Leg Curl (Lying swap), Leg Extension Artis, Hip Adductor, optional 2-leg Hack Squat Calf Raise | Original quad-heavy list with Hip Adductor first, no Leg Curl, and single-leg Hack Squat calves | Protects squat stability, adds missing knee-flexion hamstring work, and rounds weights to real gym increments. |

## Gotchas

- **YouTube blocks `file://` embeds.** Never rely on opening `index.html` from iCloud Drive or the iOS Files app. Always test and use over `http://localhost` or `https://jimsterz.github.io/gym-stuff/`.
- **Apple Notes does not play YouTube inline.** Apple Notes opens YouTube externally and only supports clickable hyperlinks or Link Preview cards. Keep the web app for inline playback.
- **Apple Notes `name` property is read-only in AppleScript.** In `scripts/sync-apple-note.mjs`, `make new note` must pass `{body:noteHtml}` only. Apple Notes derives the note title from the first `<h1>` tag. Passing `name:` throws AppleScript error `-10006`.
- **macOS Notes Automation timeouts.** `scripts/sync-apple-note.mjs --mode notes` sets a 12-second timeout on `osascript`. If macOS blocks Automation or waits on a hidden TCC prompt, the command exits non-zero. Use `--mode clipboard` as a fallback or run `--mode notes` once in Terminal and click **Allow**.
- **Shared schema requirements.** Both `app.js` and `scripts/sync-apple-note.mjs` read `data/workouts.js`. Every program must define `id`, `shortTitle`, `title`, `subtitle`, `durationMinutes`, `restGuide`, and `exercises`. Every exercise must define numeric `order`. Every exercise with `altVideo` must define `video.label` so the swap button displays the primary exercise name.
- **Query string clearing on tab switch.** `switchProgram` in `app.js` passes `${window.location.pathname}#${activeProgram.id}` to `history.replaceState`. Changing this to `#${activeProgram.id}` leaves any stale `?program=` parameter in the URL and breaks reloads.
- **Verify every YouTube video ID before committing.** Confirm HTTP 200 on `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=<id>&format=json`, HTTP 200 on `https://i.ytimg.com/vi/<id>/hqdefault.jpg`, and `"playableInEmbed":true` on the watch page. Watch for similarly named exercises (DeltaBolic publishes Hip Abduction Shorts, not Hip Adduction, so `hip-adductor` uses Colossus Fitness `fwpMYCWdUNY`).
- **Zsh bracket globbing with `gh api`.** Quote field keys containing brackets, such as `'source[branch]=main'`, when calling `gh api` in zsh.
- **GitHub Pages build delay.** Pushes to `main` take roughly 15 to 30 seconds to publish. Check `gh api repos/JimsterZ/gym-stuff/pages/builds/latest` until `status` is `"built"` before testing the live URL.
- **Starting weights are uncalibrated estimates.** Technogym Pure Strength machines are plate-loaded, and defaults currently assume total weight (`40 kg` Low Row Pure, `35 kg` Row Pure) and per-dumbbell weight (`14 kg` RDL). Expect to update defaults after real gym check-ins.

## Verification commands

Run these checks from the repository root after editing `data/workouts.js`, `app.js`, or `scripts/sync-apple-note.mjs`.

```bash
node --check data/workouts.js
node --check app.js
node --check scripts/sync-apple-note.mjs
```

Verify Apple Notes HTML and RTF generation for any program (`push`, `pull`, or `legs`):

```bash
node scripts/sync-apple-note.mjs --program legs --url "https://jimsterz.github.io/gym-stuff/#legs" --mode html
```

Sync a program note directly to Apple Notes (replace `push` with `pull` or `legs`):

```bash
node scripts/sync-apple-note.mjs --program push --url "https://jimsterz.github.io/gym-stuff/#push" --mode notes
```

Check the live GitHub Pages deployment status:

```bash
gh api repos/JimsterZ/gym-stuff/pages/builds/latest --jq '{status: .status, commit: .commit, error: .error}'
```

## Next steps

1. **Sync the Push note directly into Apple Notes** if you want all three notes managed identically by `scripts/sync-apple-note.mjs` (run the `--program push --mode notes` command above).
2. **Calibrate weights and cues after gym check-ins.** When the user pastes **Copy Check-in** output from the app, log the results in `programs/push.md`, `programs/pull.md`, or `programs/legs.md`, and update `defaultWeightKg`, `weightStepKg`, or cues in `data/workouts.js`.
3. **Optional app upgrades (build only when requested):**
	- Log actual reps per set in addition to set completion toggles.
	- Add a simple history view reading past `gym-stuff:session:v1:*` keys from `localStorage`.
	- Add an optional Web Audio chime when the rest timer reaches `done` (iOS Safari ignores `navigator.vibrate`).
	- Add a minimal service worker for offline shell caching if gym reception drops mid-session.
