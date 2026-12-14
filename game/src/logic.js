// Thin Ice - pure game logic. No DOM, no canvas: the same state machine the
// browser renders is stepped headlessly by check.mjs, so a full night
// (cast -> bite -> reel -> catch -> log/shop) can be verified in Node.
// All randomness comes from one seeded generator, so a seed plus an input
// script always replays the same night, frame for frame.

export const NIGHT_SECONDS = 120;

// The drowned village keeps eight kinds of fish. `depth` is where a species
// likes to cruise (0 = just under the ice, 1 = down among the rooftops);
// casting deeper than the rooftops is how the valuable ones are reached.
// `pull` is how hard it fights on the line, `rarity` weights the draw.
export const SPECIES = [
  { id: 'minnow',  name: 'Glass Minnow',       depth: 0.18, pull: 0.35, value: 6,   rarity: 10, sizeCm: [9, 15],   color: '#b8d4dc', belly: '#e8f2f0' },
  { id: 'perch',   name: 'Roof Perch',         depth: 0.34, pull: 0.55, value: 14,  rarity: 8,  sizeCm: [18, 30],  color: '#c98a3d', belly: '#ecd9ae' },
  { id: 'trout',   name: 'Stained-Glass Trout', depth: 0.46, pull: 0.8, value: 26,  rarity: 5,  sizeCm: [26, 44],  color: '#7fa6b8', belly: '#d9c8e8' },
  { id: 'carp',    name: 'Bell Carp',          depth: 0.58, pull: 1.0,  value: 38,  rarity: 4,  sizeCm: [34, 58],  color: '#a8763e', belly: '#e6cf9f' },
  { id: 'eel',     name: 'Chimney Eel',        depth: 0.7,  pull: 1.15, value: 55,  rarity: 3,  sizeCm: [48, 85],  color: '#4d5d57', belly: '#9db3a4' },
  { id: 'pike',    name: 'Chapel Pike',        depth: 0.8,  pull: 1.35, value: 80,  rarity: 2.2, sizeCm: [55, 95], color: '#5d7a4a', belly: '#cfd8a8' },
  { id: 'lantern', name: 'Widow Lanternfish',  depth: 0.9,  pull: 1.2,  value: 130, rarity: 1.2, sizeCm: [30, 46],  color: '#2c3e50', belly: '#e8a33d' },
  { id: 'mayor',   name: 'Old Mayor Catfish',  depth: 0.97, pull: 1.7,  value: 240, rarity: 0.55, sizeCm: [80, 130], color: '#3a3f4a', belly: '#8d94a6' },
];

export const UPGRADES = [
  { id: 'line',   name: 'Braided Line',  blurb: 'Tension climbs slower. Fewer snaps.', base: 60 },
  { id: 'bait',   name: 'Glow Bait',     blurb: 'Fish bite sooner, rarer fish visit.', base: 50 },
  { id: 'gloves', name: 'Warm Gloves',   blurb: 'Reel faster, even with numb fingers.', base: 45 },
];

export function upgradePrice(game, id) {
  const def = UPGRADES.find((u) => u.id === id);
  return Math.round(def.base * Math.pow(1.8, game.upgrades[id]));
}

// mulberry32: tiny, fast, and identical in every JS engine.
function makeRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createGame(seed = 20261214) {
  const rng = makeRng(seed);
  const game = {
    seed,
    rng,
    phase: 'aim', // aim | sinking | waiting | bite | reeling | caught | lost | nightEnd
    night: 1,
    timeLeft: NIGHT_SECONDS,
    elapsed: 0,
    coins: 0,
    catchCount: 0,
    nightValue: 0,
    log: {}, // speciesId -> { count, bestCm, value }
    upgrades: { line: 0, bait: 0, gloves: 0 },
    // cast / lure
    charging: false,
    power: 0,
    powerDir: 1,
    depth: 0.45, // 0..1 how deep the lure hangs
    sinkT: 0,
    // waiting / bite
    waitT: 0,
    waitTotal: 4,
    nibbled: false,
    biteT: 0,
    // the fish on (or near) the line
    fish: null, // { species, sizeCm, value, x, y, dir }
    tension: 0, // 0..100
    progress: 0, // 0..100 reeled in
    slackT: 0,
    snapT: 0,
    surgeT: 2.2, // countdown to the next surge telegraph
    surgePhase: 'calm', // calm | warn | surge
    surgeClock: 0,
    // banners
    message: '',
    messageT: 0,
    lastCatch: null,
    events: [], // sound / ripple cues for the renderer, drained each frame
    ambient: [],
  };
  // Background fish that cruise between the rooftops all night.
  for (let i = 0; i < 7; i++) {
    game.ambient.push({
      x: rng(),
      y: 0.52 + rng() * 0.4,
      dir: rng() < 0.5 ? -1 : 1,
      speed: 0.014 + rng() * 0.03,
      size: 0.5 + rng() * 0.9,
      wobble: rng() * Math.PI * 2,
    });
  }
  return game;
}

function say(game, text, seconds = 2.2) {
  game.message = text;
  game.messageT = seconds;
}

function emit(game, kind) {
  game.events.push(kind);
}

// Pick the fish that will come to this lure: species whose home depth is
// near the cast depth are favoured, glow bait tilts the draw to the rare.
function drawFish(game) {
  const baitBoost = 1 + game.upgrades.bait * 0.55;
  let total = 0;
  const weights = SPECIES.map((s) => {
    const closeness = Math.exp(-Math.pow((s.depth - game.depth) * 3.2, 2));
    const rare = s.rarity < 3 ? Math.pow(baitBoost, 3 - s.rarity) : 1;
    const w = s.rarity * (0.04 + closeness) * rare;
    total += w;
    return w;
  });
  let roll = game.rng() * total;
  let species = SPECIES[0];
  for (let i = 0; i < SPECIES.length; i++) {
    roll -= weights[i];
    if (roll <= 0) {
      species = SPECIES[i];
      break;
    }
  }
  const [lo, hi] = species.sizeCm;
  const sizeCm = Math.round(lo + game.rng() * (hi - lo));
  const sizeFactor = 0.75 + ((sizeCm - lo) / Math.max(1, hi - lo)) * 0.8;
  return {
    species,
    sizeCm,
    value: Math.round(species.value * sizeFactor),
    x: game.rng() < 0.5 ? 0.08 : 0.92,
    y: lureY(game),
    dir: 1,
  };
}

// Lure height as a fraction of the screen: the hole sits at 0.335 and the
// rooftops fill the bottom, so depth 1 hangs just above the shingles.
export function lureY(game) {
  return 0.37 + game.depth * 0.47;
}

function cast(game) {
  game.depth = 0.12 + (game.power / 100) * 0.86;
  game.phase = 'sinking';
  game.sinkT = 0;
  game.charging = false;
  game.fish = drawFish(game);
  emit(game, 'cast');
}

function startWaiting(game) {
  game.phase = 'waiting';
  const baitCut = Math.min(0.55, game.upgrades.bait * 0.14);
  game.waitTotal = (2.6 + game.rng() * 3.4) * (1 - baitCut);
  game.waitT = 0;
  game.nibbled = false;
  emit(game, 'splash');
}

function hookFish(game) {
  game.phase = 'reeling';
  game.tension = 34;
  game.progress = 4;
  game.slackT = 0;
  game.snapT = 0;
  game.surgePhase = 'calm';
  game.surgeT = 1.6 + game.rng() * 1.6;
  say(game, 'HOOKED! Hold to reel - ease off when it pulls!', 2.6);
  emit(game, 'hook');
}

function landFish(game) {
  const f = game.fish;
  game.catchCount += 1;
  game.coins += f.value;
  game.nightValue += f.value;
  const entry = game.log[f.species.id] ?? { count: 0, bestCm: 0, value: 0 };
  const isNew = entry.count === 0;
  entry.count += 1;
  entry.bestCm = Math.max(entry.bestCm, f.sizeCm);
  entry.value += f.value;
  game.log[f.species.id] = entry;
  game.lastCatch = { species: f.species, sizeCm: f.sizeCm, value: f.value, isNew };
  game.phase = 'caught';
  game.messageT = 2.6;
  game.message = '';
  emit(game, 'catch');
}

function loseFish(game, why) {
  game.phase = 'lost';
  game.fish = null;
  say(game, why, 2.0);
  emit(game, 'lost');
}

function backToAim(game) {
  game.phase = 'aim';
  game.power = 0;
  game.powerDir = 1;
  game.charging = false;
  game.fish = null;
  game.tension = 0;
  game.progress = 0;
}

// One simulation step. input = { held, pressed } where pressed is the edge
// (true only on the frame the button went down).
export function step(game, dt, input) {
  game.events.length = 0;
  if (game.messageT > 0) game.messageT -= dt;

  // Ambient fish never stop, even behind the night-end ledger.
  for (const a of game.ambient) {
    a.x += a.dir * a.speed * dt;
    a.wobble += dt * 2.2;
    if (a.x > 1.08) a.x = -0.08;
    if (a.x < -0.08) a.x = 1.08;
  }

  if (game.phase === 'nightEnd') return;

  game.elapsed += dt;
  game.timeLeft = Math.max(0, game.timeLeft - dt);
  const timeUp = game.timeLeft <= 0;

  switch (game.phase) {
    case 'aim': {
      if (timeUp) return endNight(game);
      if (input.held) {
        game.charging = true;
        game.power += game.powerDir * dt * 72;
        if (game.power >= 100) { game.power = 100; game.powerDir = -1; }
        if (game.power <= 0) { game.power = 0; game.powerDir = 1; }
      } else if (game.charging) {
        cast(game);
      }
      break;
    }
    case 'sinking': {
      game.sinkT += dt;
      moveFishTowardLure(game, dt, 0.25);
      if (game.sinkT >= 0.85) startWaiting(game);
      break;
    }
    case 'waiting': {
      if (timeUp) return endNight(game);
      game.waitT += dt;
      const frac = game.waitT / game.waitTotal;
      moveFishTowardLure(game, dt, 0.25 + frac * 0.75);
      if (!game.nibbled && frac > 0.62) {
        game.nibbled = true;
        emit(game, 'nibble');
      }
      if (input.pressed) {
        // Impatient: lift the lure and cast again.
        backToAim(game);
        say(game, 'Lifted the lure. Cast again.', 1.4);
      } else if (frac >= 1) {
        game.phase = 'bite';
        game.biteT = 1.05;
        emit(game, 'bite');
      }
      break;
    }
    case 'bite': {
      game.biteT -= dt;
      if (game.fish) {
        game.fish.x += (0.5 - game.fish.x) * Math.min(1, dt * 9);
        game.fish.y += (lureY(game) - game.fish.y) * Math.min(1, dt * 9);
      }
      if (input.pressed) hookFish(game);
      else if (game.biteT <= 0) loseFish(game, 'Too slow - it spat the hook and vanished.');
      break;
    }
    case 'reeling': {
      stepReeling(game, dt, input);
      break;
    }
    case 'caught':
    case 'lost': {
      if (game.messageT <= 0) {
        if (timeUp) endNight(game);
        else backToAim(game);
      }
      break;
    }
    default:
      break;
  }
}

function moveFishTowardLure(game, dt, eagerness) {
  const f = game.fish;
  if (!f) return;
  const tx = 0.5 + (f.x < 0.5 ? -0.055 : 0.055);
  const ty = lureY(game);
  const k = Math.min(1, dt * (0.5 + eagerness * 1.5));
  f.x += (tx - f.x) * k;
  f.y += (ty - f.y) * k;
  f.dir = tx >= f.x ? 1 : -1;
}

function stepReeling(game, dt, input) {
  const pull = game.fish.species.pull;
  const lineEase = Math.pow(0.84, game.upgrades.line);
  const gloveBoost = 1 + game.upgrades.gloves * 0.22;

  // Surge cycle: calm -> a visible warning shake -> the fish lunges.
  game.surgeClock += dt;
  if (game.surgePhase === 'calm') {
    game.surgeT -= dt;
    if (game.surgeT <= 0) {
      game.surgePhase = 'warn';
      game.surgeClock = 0;
      emit(game, 'warn');
    }
  } else if (game.surgePhase === 'warn' && game.surgeClock >= 0.55) {
    game.surgePhase = 'surge';
    game.surgeClock = 0;
    emit(game, 'surge');
  } else if (game.surgePhase === 'surge' && game.surgeClock >= 0.85) {
    game.surgePhase = 'calm';
    game.surgeT = 1.7 + game.rng() * 1.8;
    game.surgeClock = 0;
  }
  const surging = game.surgePhase === 'surge';

  if (input.held) {
    game.progress += dt * (21 * gloveBoost) / (0.55 + pull * 0.62);
    game.tension += dt * (26 + pull * 14) * lineEase * (surging ? 1.8 : 1);
  } else {
    game.tension -= dt * 58;
    game.progress -= dt * (1.6 + pull * 1.9) * (surging ? 2.2 : 1);
  }
  game.tension = Math.max(0, Math.min(104, game.tension));
  game.progress = Math.max(0, Math.min(100, game.progress));

  // The fish rises toward the hole as line comes in, thrashing sideways.
  const f = game.fish;
  const rise = game.progress / 100;
  f.y = lureY(game) + (0.36 - lureY(game)) * rise;
  f.x = 0.5 + Math.sin(game.elapsed * (surging ? 9 : 4.2)) * (0.16 * (1 - rise) + 0.02);
  f.dir = Math.cos(game.elapsed * (surging ? 9 : 4.2)) >= 0 ? 1 : -1;

  if (game.progress >= 100) return landFish(game);

  // Snap: a brief grace at the very top of the gauge, then the line goes.
  if (game.tension >= 100) {
    game.snapT += dt;
    if (game.snapT >= 0.32) return loseFish(game, 'SNAP! The line parted over the rooftops.');
  } else {
    game.snapT = Math.max(0, game.snapT - dt * 2);
  }

  // Slack: leave the line loose too long and the hook shakes free.
  if (game.tension < 11) {
    game.slackT += dt;
    if (game.slackT >= 1.25) return loseFish(game, 'Too much slack - the hook shook free.');
  } else {
    game.slackT = Math.max(0, game.slackT - dt * 1.6);
  }
}

function endNight(game) {
  game.phase = 'nightEnd';
  game.fish = null;
  emit(game, 'nightEnd');
}

export function buyUpgrade(game, id) {
  const price = upgradePrice(game, id);
  if (game.coins < price) return false;
  game.coins -= price;
  game.upgrades[id] += 1;
  emit(game, 'buy');
  return true;
}

export function nextNight(game) {
  game.night += 1;
  game.timeLeft = NIGHT_SECONDS;
  game.elapsed = 0;
  game.catchCount = 0;
  game.nightValue = 0;
  game.lastCatch = null;
  backToAim(game);
  say(game, `Night ${game.night}. The lantern is lit again.`, 2.4);
}

export function dexCount(game) {
  return SPECIES.filter((s) => game.log[s.id]?.count > 0).length;
}

export function totalLogValue(game) {
  return Object.values(game.log).reduce((sum, e) => sum + e.value, 0);
}
