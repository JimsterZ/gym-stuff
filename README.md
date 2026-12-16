<img src="assets/icon.svg" width="64" height="64" alt="">

# Gym Stuff

Mobile workout tracker, structured programs, and Apple Notes sync script.

## Live App
- [Push Session](https://jimsterz.github.io/gym-stuff/#push)
- [Pull Session](https://jimsterz.github.io/gym-stuff/#pull)
- [Legs Session](https://jimsterz.github.io/gym-stuff/#legs)

## Programs
- [Push Session](programs/push.md)
- [Pull Session](programs/pull.md)
- [Legs Session](programs/legs.md)

## Apple Notes Sync
```bash
# Push Program sync (default program):
node scripts/sync-apple-note.mjs --program push --url "https://jimsterz.github.io/gym-stuff/#push" --mode notes
# Or copy Rich Text with clickable links to clipboard (macOS only):
node scripts/sync-apple-note.mjs --program push --url "https://jimsterz.github.io/gym-stuff/#push" --mode clipboard

# Pull Program sync:
node scripts/sync-apple-note.mjs --program pull --url "https://jimsterz.github.io/gym-stuff/#pull" --mode notes

# Legs Program sync:
node scripts/sync-apple-note.mjs --program legs --url "https://jimsterz.github.io/gym-stuff/#legs" --mode notes

# Sync every program (appends #<program.id> to --url when it has no hash):
node scripts/sync-apple-note.mjs --program all --url "https://jimsterz.github.io/gym-stuff/" --mode notes

# Validate data/workouts.js (unique IDs, numeric order, altVideo needs video.label, valid URLs):
node scripts/sync-apple-note.mjs --mode check

# Preview generated HTML without touching Notes (works on any OS):
node scripts/sync-apple-note.mjs --program push --mode html
```
