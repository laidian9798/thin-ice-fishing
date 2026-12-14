// Headless self-check for Thin Ice: plays whole nights through the pure
// logic in game/src/logic.js with a scripted angler and asserts the full
// loop works - cast, bite, strike, tension-managed reel, catch counted in
// the ledger, night-end, shop - plus the failure paths (snap, slack,
// missed strike) and seed determinism. Run: node check.mjs

import {
  createGame, step, buyUpgrade, nextNight, upgradePrice, dexCount,
} from './game/src/logic.js';

const DT = 1 / 60;
let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` - ${detail}` : ''}`);
  if (!ok) failures++;
}

// A competent angler: charges to a target power, strikes on the bite, and
// works the tension gauge (hold below 62, ease off above it and on warns).
function playNight(seed, targetPower = 78) {
  const game = createGame(seed);
  const seen = new Set();
  let held = false;
  let guard = 0;
  while (game.phase !== 'nightEnd' && guard++ < 60 * 300) {
    seen.add(game.phase);
    let pressed = false;
    if (game.phase === 'aim') {
      held = game.power < targetPower;
    } else if (game.phase === 'bite') {
      pressed = true;
      held = false;
    } else if (game.phase === 'reeling') {
      held = game.tension < 62 && game.surgePhase === 'calm';
    } else {
      held = false;
    }
    step(game, DT, { held, pressed });
  }
  return { game, seen };
}

const { game, seen } = playNight(20261214);
for (const phase of ['aim', 'sinking', 'waiting', 'bite', 'reeling', 'caught', 'nightEnd']) {
  check(`phase reached: ${phase}`, seen.has(phase) || game.phase === phase);
}
check('night ends on the timer', game.phase === 'nightEnd' && game.timeLeft === 0);
check('catches counted', game.catchCount >= 3, `${game.catchCount} fish`);
check('ledger matches catch count',
  Object.values(game.log).reduce((n, e) => n + e.count, 0) === game.catchCount);
check('coins earned from the catch', game.coins > 0, `${game.coins} coins`);
check('dex lit up', dexCount(game) >= 2, `${dexCount(game)} species`);
check('night value tracked', game.nightValue >= game.coins);

// Determinism: same seed, same script, same night - byte for byte.
const again = playNight(20261214).game;
const summary = (g) => JSON.stringify({
  catchCount: g.catchCount, coins: g.coins, log: g.log, nightValue: g.nightValue,
});
check('same seed replays identically', summary(game) === summary(again));
const other = playNight(777).game;
check('different seed, different night', summary(game) !== summary(other),
  `seed 777 caught ${other.catchCount}`);

// Failure path: never ease off and the line snaps.
function playReckless(seed, reelHeld) {
  const g = createGame(seed);
  let guard = 0;
  let outcome = '';
  while (guard++ < 60 * 120) {
    let held = false;
    let pressed = false;
    if (g.phase === 'aim') held = g.power < 85;
    else if (g.phase === 'bite') pressed = true;
    else if (g.phase === 'reeling') held = reelHeld;
    else if (g.phase === 'lost') { outcome = g.message; break; }
    else if (g.phase === 'caught') { outcome = 'caught'; break; }
    step(g, DT, { held, pressed });
  }
  return outcome;
}
check('holding forever snaps the line', /SNAP/.test(playReckless(42, true)), playReckless(42, true));
check('never reeling shakes the hook free', /slack/.test(playReckless(42, false)), playReckless(42, false));

// Failure path: ignore the bite and the fish leaves.
{
  const g = createGame(9);
  let guard = 0;
  while (g.phase !== 'lost' && guard++ < 60 * 60) {
    step(g, DT, { held: g.phase === 'aim' && g.power < 50, pressed: false });
  }
  check('missed strike loses the fish', g.phase === 'lost', g.message);
}

// Shop: prices rise, broke anglers are refused, upgrades persist overnight.
{
  const g = createGame(5);
  check('cannot buy while broke', buyUpgrade(g, 'line') === false);
  g.coins = 500;
  const first = upgradePrice(g, 'line');
  check('buy braided line', buyUpgrade(g, 'line') === true && g.upgrades.line === 1);
  check('price rises after buying', upgradePrice(g, 'line') > first,
    `${first} -> ${upgradePrice(g, 'line')}`);
  g.phase = 'nightEnd';
  nextNight(g);
  check('next night resets the clock, keeps upgrades',
    g.night === 2 && g.timeLeft === 120 && g.upgrades.line === 1 && g.phase === 'aim');
}

// Deep casts really do draw from the deep end of the species table.
{
  const deep = playNight(31337, 97).game;
  const deepSpecies = ['eel', 'pike', 'lantern', 'mayor'];
  const gotDeep = deepSpecies.some((id) => (deep.log[id]?.count ?? 0) > 0);
  check('deep casts reach rooftop species', gotDeep,
    `caught ${Object.keys(deep.log).join(', ') || 'nothing'}`);
}

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) FAILED.`);
process.exitCode = failures === 0 ? 0 : 1;
