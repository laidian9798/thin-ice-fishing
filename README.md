# Thin Ice

[![make.fun](https://make.fun/badge/best-fishing-game-20261213-1200.svg)](https://make.fun/bounty/best-fishing-game-20261213-1200)
[![rank](https://make.fun/badge/best-fishing-game-20261213-1200/laidian9798/thin-ice-fishing/rank.svg)](https://make.fun/bounty/best-fishing-game-20261213-1200)
[![reward](https://make.fun/badge/best-fishing-game-20261213-1200/laidian9798/thin-ice-fishing/reward.svg)](https://make.fun/bounty/best-fishing-game-20261213-1200)

Midnight ice fishing over a drowned village. One lantern, one hole in the
ice, and 120 seconds until dawn: charge a cast, drop the lure past the
sunken rooftops, strike when the bobber plunges, then work the tension
gauge - hold to reel, ease off when the fish pulls - without snapping the
line or letting it go slack. Eight species cruise between the chimneys,
from the Glass Minnow to the Old Mayor Catfish. Every night ends at the
ledger and the sled shop, where the catch turns into braided line, glow
bait and warm gloves for the next night.

## Play

Open `game/index.html` in a desktop browser (or run `node serve.ts` and
visit http://localhost:8080). No build step, no network, no assets - the
whole lake is drawn in code.

- **Hold SPACE / mouse** - charge the cast (deeper reaches bigger fish)
- **Release** - drop the lure through the hole
- **SPACE / click on the !** - strike
- **Hold / release while reeling** - manage line tension: too high snaps,
  too slack shakes the hook free, and a red ring warns before each surge
- **1 / 2 / 3 or click** - buy upgrades in the sled shop at night's end
- **ENTER** - next night · **P** - pause · **M** - mute

## Layout

- `game/index.html` + `game/src/main.js` - canvas rendering, input, sound
- `game/src/logic.js` - the pure, seeded state machine (cast, bite, reel,
  ledger, shop), stepped headlessly by `check.mjs`
- `main.ts` - copies `game/` and `screenshots/` to the output directory
  and writes `dossier.json` with the vendored make.fun library
- `screenshots/` - real renders of the game, posed with `?shot=` states
  listed in `shots.json`
