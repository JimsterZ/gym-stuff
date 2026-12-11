<img src="assets/icon.svg" width="64" height="64" alt="">

# Gym Stuff

Mobile workout tracker, structured programs, and Apple Notes sync script.

## Live App
- [Open Push Session Web App](https://jimsterz.github.io/gym-stuff/)

## Programs
- [Push Session](programs/push.md)
- Pull Session (planned)
- Legs Session (planned)

## Apple Notes Sync
```bash
node scripts/sync-apple-note.mjs --url "https://jimsterz.github.io/gym-stuff/" --mode notes
# Or copy Rich Text with clickable links to clipboard:
node scripts/sync-apple-note.mjs --url "https://jimsterz.github.io/gym-stuff/" --mode clipboard
```
