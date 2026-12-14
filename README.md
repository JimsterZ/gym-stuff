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
node scripts/sync-apple-note.mjs --url "https://jimsterz.github.io/gym-stuff/" --mode notes
# Or copy Rich Text with clickable links to clipboard:
node scripts/sync-apple-note.mjs --url "https://jimsterz.github.io/gym-stuff/" --mode clipboard

# Pull Program sync:
node scripts/sync-apple-note.mjs --program pull --url "https://jimsterz.github.io/gym-stuff/#pull" --mode notes

# Legs Program sync:
node scripts/sync-apple-note.mjs --program legs --url "https://jimsterz.github.io/gym-stuff/#legs" --mode notes
```
