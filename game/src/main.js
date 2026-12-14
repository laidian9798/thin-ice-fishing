// Thin Ice - rendering, input and sound. All rules live in logic.js; this
// file only draws the state it is given and feeds it held/pressed input.
// Everything is drawn with canvas paths (no images, no fonts, no network),
// so the whole night - lantern, drowned rooftops, fish - is code.

import {
  SPECIES, UPGRADES, createGame, step, buyUpgrade, nextNight,
  upgradePrice, dexCount, totalLogValue, lureY,
} from './logic.js';

const W = 1280;
const H = 720;
const HOLE = { x: 640, y: 240 };
const ICE_Y = 224; // top surface of the ice
const WATER_Y = 258; // where the cross-section opens into black water

const INK = '#070c0f';
const WATER = '#0f1a20';
const LAMP = '#e8a33d';
const LINE_WHITE = '#e8e2d4';
const ICE_BLUE = '#7fa6b8';
const TENSION_RED = '#c1121f';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
canvas.width = W;
canvas.height = H;

const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed')) || 20261214;
const shot = params.get('shot');
let game = createGame(seed);

// ---------------------------------------------------------------- scenery
// Decor is generated once from its own seed so the lake looks the same on
// every visit and screenshots can be posed deterministically.
function decorRng(s) {
  let a = s >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const drng = decorRng(99173);
const STARS = Array.from({ length: 150 }, () => ({
  x: drng() * W, y: drng() * 190, r: 0.6 + drng() * 1.5, tw: drng() * 6.28,
}));
const SNOW = Array.from({ length: 170 }, () => ({
  x: drng() * W, y: drng() * H, r: 0.8 + drng() * 2.2,
  fall: 14 + drng() * 30, sway: drng() * 6.28,
}));
const PINES = Array.from({ length: 46 }, (_, i) => ({
  x: i * 29 + drng() * 16, h: 34 + drng() * 58, w: 13 + drng() * 12,
}));
const CRACKS = Array.from({ length: 9 }, () => {
  const pts = [];
  let x = 60 + drng() * (W - 120);
  let y = ICE_Y + 4 + drng() * 22;
  for (let i = 0; i < 5; i++) {
    pts.push([x, y]);
    x += (drng() - 0.5) * 130;
    y += (drng() - 0.5) * 12;
  }
  return pts;
});
// The sunken village: walls, steep roofs, chimneys, one church steeple.
// Windows still glow faintly - nobody down there has paid the bill in years.
const HOUSES = [
  { x: -30, w: 170, roofY: 560, wallH: 190, chimney: 0.7 },
  { x: 150, w: 140, roofY: 612, wallH: 140, chimney: 0.25 },
  { x: 300, w: 120, roofY: 540, wallH: 210, chimney: 0.55 },
  { x: 428, w: 96, roofY: 452, wallH: 300, steeple: true },
  { x: 532, w: 150, roofY: 596, wallH: 160, chimney: 0.8 },
  { x: 692, w: 132, roofY: 548, wallH: 205, chimney: 0.3 },
  { x: 832, w: 160, roofY: 618, wallH: 135, chimney: 0.62 },
  { x: 1000, w: 128, roofY: 552, wallH: 200, chimney: 0.45 },
  { x: 1136, w: 180, roofY: 600, wallH: 155, chimney: 0.2 },
];
const WINDOWS = [];
for (const house of HOUSES) {
  const cols = Math.max(2, Math.floor(house.w / 42));
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < 3; r++) {
      if (drng() < 0.42) {
        WINDOWS.push({
          x: house.x + 18 + c * 42,
          y: house.roofY + 34 + r * 46,
          lit: drng() < 0.4,
        });
      }
    }
  }
}
const KELP = Array.from({ length: 26 }, () => ({
  x: drng() * W, h: 40 + drng() * 110, sway: drng() * 6.28,
}));

// ------------------------------------------------------------------ input
const input = { held: false, pressed: false };
let paused = false;
let muted = false;
let shopRects = [];

function pressDown() {
  if (!input.held) input.pressed = true;
  input.held = true;
  ensureAudio();
}
function pressUp() {
  input.held = false;
}
canvas.addEventListener('pointerdown', (e) => {
  canvas.focus();
  const rect = canvas.getBoundingClientRect();
  const x = ((e.clientX - rect.left) / rect.width) * W;
  const y = ((e.clientY - rect.top) / rect.height) * H;
  if (game.phase === 'nightEnd') {
    for (const r of shopRects) {
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        if (buyUpgrade(game, r.id)) playEvent('buy');
        else playEvent('denied');
        return;
      }
    }
    return;
  }
  pressDown();
});
window.addEventListener('pointerup', pressUp);
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' || e.code === 'ArrowDown') {
    e.preventDefault();
    if (!e.repeat) pressDown();
  } else if (e.code === 'KeyP') paused = !paused;
  else if (e.code === 'KeyM') muted = !muted;
  else if (game.phase === 'nightEnd') {
    if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3') {
      const id = UPGRADES[Number(e.code.slice(-1)) - 1].id;
      if (buyUpgrade(game, id)) playEvent('buy');
      else playEvent('denied');
    } else if (e.code === 'Enter') nextNight(game);
  }
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'Space' || e.code === 'ArrowDown') pressUp();
});

// ------------------------------------------------------------------ audio
// Tiny synthesized cues: no audio files, everything is an oscillator blip.
let audio = null;
function ensureAudio() {
  if (audio || shot) return;
  try {
    audio = new (window.AudioContext || window.webkitAudioContext)();
  } catch {
    audio = null;
  }
}
function tone(freq, dur, type = 'sine', gain = 0.08, slideTo = null, delay = 0) {
  if (!audio || muted) return;
  const t0 = audio.currentTime + delay;
  const osc = audio.createOscillator();
  const g = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(audio.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}
function playEvent(kind) {
  if (!audio || muted) return;
  if (kind === 'cast') tone(520, 0.16, 'sine', 0.05, 240);
  else if (kind === 'splash') tone(190, 0.22, 'triangle', 0.09, 70);
  else if (kind === 'nibble') tone(880, 0.07, 'sine', 0.05);
  else if (kind === 'bite') { tone(1240, 0.12, 'square', 0.05); tone(1560, 0.16, 'square', 0.05, null, 0.1); }
  else if (kind === 'hook') tone(300, 0.18, 'triangle', 0.1, 620);
  else if (kind === 'warn') tone(220, 0.14, 'sawtooth', 0.045, 180);
  else if (kind === 'surge') tone(140, 0.3, 'sawtooth', 0.07, 90);
  else if (kind === 'catch') [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, 'triangle', 0.08, null, i * 0.09));
  else if (kind === 'lost') tone(320, 0.4, 'sine', 0.07, 130);
  else if (kind === 'buy') { tone(988, 0.12, 'triangle', 0.07); tone(1318, 0.18, 'triangle', 0.07, null, 0.09); }
  else if (kind === 'denied') tone(160, 0.16, 'square', 0.04);
  else if (kind === 'nightEnd') [392, 523, 659].forEach((f, i) => tone(f, 0.4, 'sine', 0.06, null, i * 0.16));
}

// -------------------------------------------------------------- particles
const ripples = []; // { age, big }
const bubbles = []; // { x, y, r, speed }
let rippleTimer = 0;

function spawnRipple(big = false) {
  ripples.push({ age: 0, big });
}
function updateParticles(dt) {
  for (const r of ripples) r.age += dt;
  while (ripples.length && ripples[0].age > 1.6) ripples.shift();
  if ((game.phase === 'waiting' || game.phase === 'bite') && !shot) {
    rippleTimer -= dt;
    if (rippleTimer <= 0) {
      spawnRipple(false);
      rippleTimer = 1.1;
    }
  }
  if (game.fish && (game.phase === 'reeling' || game.phase === 'bite') && !shot) {
    if (Math.random() < dt * 14) {
      bubbles.push({
        x: game.fish.x * W + (Math.random() - 0.5) * 60,
        y: game.fish.y * H - 10,
        r: 1.5 + Math.random() * 3.5,
        speed: 26 + Math.random() * 40,
      });
    }
  }
  for (const b of bubbles) b.y -= b.speed * dt;
  for (let i = bubbles.length - 1; i >= 0; i--) {
    if (bubbles[i].y < WATER_Y + 6) bubbles.splice(i, 1);
  }
}

// ------------------------------------------------------------ shot posing
// ?shot=still|bite|reel|end freezes a real game state for screenshots:
// the same renderer, the same state machine, just posed and paused.
let frozenT = null;
function poseShot(name) {
  const t = { still: 12.3, bite: 20.7, reel: 33.1, end: 40.0 }[name] ?? 8;
  frozenT = t;
  if (name === 'still') {
    game.phase = 'waiting';
    game.depth = 0.52;
    game.waitTotal = 5;
    game.waitT = 1.5;
    game.timeLeft = 112;
    game.fish = { species: SPECIES[2], sizeCm: 38, value: 30, x: 0.3, y: lureY(game), dir: 1 };
    ripples.push({ age: 0.25, big: false }, { age: 0.8, big: false }, { age: 1.3, big: false });
  } else if (name === 'bite') {
    game.phase = 'bite';
    game.depth = 0.62;
    game.biteT = 0.8;
    game.catchCount = 2;
    game.coins = 40;
    game.nightValue = 40;
    game.timeLeft = 84;
    game.log = {
      minnow: { count: 1, bestCm: 13, value: 7 },
      perch: { count: 1, bestCm: 26, value: 33 },
    };
    game.fish = { species: SPECIES[3], sizeCm: 52, value: 46, x: 0.5, y: lureY(game), dir: 1 };
    ripples.push({ age: 0.1, big: true }, { age: 0.45, big: true }, { age: 0.9, big: false });
    for (let i = 0; i < 14; i++) {
      bubbles.push({ x: 600 + drng() * 90, y: 330 + drng() * 190, r: 1.5 + drng() * 3.5, speed: 30 });
    }
  } else if (name === 'reel') {
    game.phase = 'reeling';
    game.depth = 0.9;
    game.tension = 87;
    game.progress = 63;
    game.surgePhase = 'warn';
    game.catchCount = 5;
    game.coins = 186;
    game.nightValue = 186;
    game.timeLeft = 47;
    game.log = {
      minnow: { count: 2, bestCm: 14, value: 15 },
      perch: { count: 1, bestCm: 28, value: 17 },
      trout: { count: 1, bestCm: 41, value: 34 },
      carp: { count: 1, bestCm: 55, value: 48 },
    };
    game.fish = { species: SPECIES[7], sizeCm: 112, value: 226, x: 0.4, y: 0.53, dir: 1 };
    ripples.push({ age: 0.2, big: true }, { age: 0.7, big: false });
    for (let i = 0; i < 22; i++) {
      bubbles.push({ x: 430 + drng() * 160, y: 280 + drng() * 110, r: 1.5 + drng() * 4, speed: 30 });
    }
  } else if (name === 'end') {
    game.phase = 'nightEnd';
    game.timeLeft = 0;
    game.catchCount = 9;
    game.nightValue = 412;
    game.coins = 238;
    game.upgrades.line = 1;
    game.log = {
      minnow: { count: 3, bestCm: 14, value: 22 },
      perch: { count: 2, bestCm: 29, value: 35 },
      trout: { count: 2, bestCm: 43, value: 63 },
      carp: { count: 1, bestCm: 57, value: 52 },
      pike: { count: 1, bestCm: 88, value: 96 },
    };
  }
}
if (shot) poseShot(shot);

// ------------------------------------------------------------------- loop
let lastMs = performance.now();
let clock = 0;
function frame(nowMs) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.05, (nowMs - lastMs) / 1000);
  lastMs = nowMs;
  if (shot) dt = 0;
  if (paused) dt = 0;
  clock += dt;
  const t = frozenT ?? clock;

  if (dt > 0) {
    step(game, dt, input);
    for (const kind of game.events) {
      playEvent(kind);
      if (kind === 'splash' || kind === 'nibble') spawnRipple(false);
      if (kind === 'bite' || kind === 'hook') spawnRipple(true);
    }
    updateParticles(dt);
  }
  input.pressed = false;
  draw(t);
  statusEl.textContent =
    `Thin Ice. Phase ${game.phase}. Catch ${game.catchCount}. ` +
    `${Math.ceil(game.timeLeft)} seconds left in the night.`;
}

function fitCanvas() {
  const scale = Math.min(window.innerWidth / W, window.innerHeight / H);
  canvas.style.width = `${Math.floor(W * scale)}px`;
  canvas.style.height = `${Math.floor(H * scale)}px`;
}
window.addEventListener('resize', fitCanvas);
fitCanvas();
canvas.focus();
requestAnimationFrame(frame);

// ---------------------------------------------------------------- drawing
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}
function panel(x, y, w, h, alpha = 0.72) {
  rr(x, y, w, h, 12);
  ctx.fillStyle = `rgba(7,12,15,${alpha})`;
  ctx.fill();
  ctx.strokeStyle = 'rgba(127,166,184,0.55)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}
function text(str, x, y, size, color = LINE_WHITE, align = 'left', weight = 700) {
  ctx.font = `${weight} ${size}px system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}

function draw(t) {
  drawSky(t);
  drawWaterBody(t);
  drawVillage(t);
  drawAmbientFish(t);
  drawTargetFish(t);
  drawIce(t);
  drawFisherAndGear(t);
  drawLineAndBobber(t);
  drawSnow(t);
  if (game.phase !== 'nightEnd') drawHud(t);
  drawPhaseUi(t);
  if (game.phase === 'nightEnd') drawNightEnd(t);
  if (paused) {
    panel(W / 2 - 170, H / 2 - 46, 340, 92, 0.85);
    text('PAUSED', W / 2, H / 2 - 14, 40, LAMP, 'center', 800);
    text('press P to keep fishing', W / 2, H / 2 + 24, 19, ICE_BLUE, 'center', 600);
  }
}

function drawSky(t) {
  const sky = ctx.createLinearGradient(0, 0, 0, ICE_Y + 10);
  sky.addColorStop(0, '#05090d');
  sky.addColorStop(0.7, '#0a141c');
  sky.addColorStop(1, '#10202b');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, ICE_Y + 10);

  for (const s of STARS) {
    const a = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(t * 1.6 + s.tw));
    ctx.fillStyle = `rgba(232,226,212,${a})`;
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.r, 0, 6.29);
    ctx.fill();
  }

  // Aurora ribbons drifting over the treeline.
  for (let band = 0; band < 2; band++) {
    ctx.beginPath();
    for (let x = 0; x <= W; x += 32) {
      const y = 52 + band * 34 + Math.sin(x * 0.004 + t * 0.24 + band * 1.7) * 20;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let x = W; x >= 0; x -= 32) {
      const y = 96 + band * 34 + Math.sin(x * 0.004 + t * 0.24 + band * 1.7) * 20;
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = band === 0 ? 'rgba(64,180,150,0.10)' : 'rgba(80,140,200,0.08)';
    ctx.fill();
  }

  // Crescent moon.
  ctx.save();
  ctx.beginPath();
  ctx.arc(322, 66, 27, 0, 6.29);
  ctx.fillStyle = '#e8e2d4';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(336, 58, 24, 0, 6.29);
  ctx.fillStyle = '#070e14';
  ctx.fill();
  ctx.restore();

  // Far hills, then the pine treeline.
  ctx.fillStyle = '#0b171f';
  ctx.beginPath();
  ctx.moveTo(0, ICE_Y);
  for (let x = 0; x <= W; x += 80) {
    ctx.lineTo(x, ICE_Y - 34 - Math.sin(x * 0.006 + 2) * 22);
  }
  ctx.lineTo(W, ICE_Y);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#060f13';
  for (const p of PINES) {
    ctx.beginPath();
    ctx.moveTo(p.x - p.w / 2, ICE_Y + 2);
    ctx.lineTo(p.x, ICE_Y - p.h);
    ctx.lineTo(p.x + p.w / 2, ICE_Y + 2);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(p.x - 1.5, ICE_Y - 4, 3, 7);
  }
}

function drawWaterBody(t) {
  const water = ctx.createLinearGradient(0, WATER_Y, 0, H);
  water.addColorStop(0, '#14242e');
  water.addColorStop(0.35, WATER);
  water.addColorStop(1, '#05090c');
  ctx.fillStyle = water;
  ctx.fillRect(0, WATER_Y, W, H - WATER_Y);

  // Lantern light shaft slanting down through the hole, layered so its
  // edges feather out instead of ending in a hard trapezoid line.
  for (let layer = 0; layer < 4; layer++) {
    const spread = layer * 46;
    const shaft = ctx.createLinearGradient(0, WATER_Y, 0, H);
    shaft.addColorStop(0, `rgba(232,163,61,${0.075 - layer * 0.016})`);
    shaft.addColorStop(1, 'rgba(232,163,61,0)');
    ctx.fillStyle = shaft;
    ctx.beginPath();
    ctx.moveTo(HOLE.x - 60 - spread * 0.4, WATER_Y);
    ctx.lineTo(HOLE.x + 60 + spread * 0.4, WATER_Y);
    ctx.lineTo(HOLE.x + 235 + spread, H);
    ctx.lineTo(HOLE.x - 175 - spread, H);
    ctx.closePath();
    ctx.fill();
  }

  // Drifting motes in the beam.
  ctx.fillStyle = 'rgba(200,220,228,0.35)';
  for (let i = 0; i < 40; i++) {
    const x = HOLE.x - 200 + ((i * 97 + t * 7) % 440);
    const y = WATER_Y + 16 + ((i * 61 + t * 11) % (H - WATER_Y - 30));
    ctx.fillRect(x, y, 2, 2);
  }

  for (const b of bubbles) {
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, 6.29);
    ctx.strokeStyle = 'rgba(190,220,232,0.65)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
}

function drawVillage(t) {
  // Drawn before the water tint so it sits deep and dim, then re-edged.
  for (const house of HOUSES) {
    const { x, w, roofY, wallH } = house;
    ctx.fillStyle = '#12242f';
    ctx.fillRect(x, roofY, w, wallH);
    // Steep roof.
    ctx.fillStyle = '#1e3644';
    ctx.beginPath();
    ctx.moveTo(x - 8, roofY + 4);
    ctx.lineTo(x + w / 2, roofY - (house.steeple ? 118 : 52));
    ctx.lineTo(x + w + 8, roofY + 4);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(150,196,214,0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - 8, roofY + 4);
    ctx.lineTo(x + w / 2, roofY - (house.steeple ? 118 : 52));
    ctx.lineTo(x + w + 8, roofY + 4);
    ctx.stroke();
    if (house.chimney !== undefined) {
      const cx = x + w * house.chimney;
      ctx.fillStyle = '#101e27';
      ctx.fillRect(cx, roofY - 62, 17, 46);
      ctx.fillStyle = 'rgba(127,166,184,0.3)';
      ctx.fillRect(cx - 2, roofY - 66, 21, 6);
    }
    if (house.steeple) {
      // Bell window near the top of the steeple.
      const cx = x + w / 2;
      ctx.fillStyle = 'rgba(232,163,61,0.75)';
      rr(cx - 10, roofY - 96, 20, 30, 9);
      ctx.fill();
      ctx.fillStyle = '#0c171f';
      ctx.beginPath();
      ctx.arc(cx, roofY - 78, 6, 0, 6.29);
      ctx.fill();
      ctx.fillRect(cx - 1.5, roofY - 138, 3, 24);
      ctx.fillRect(cx - 8, roofY - 130, 16, 3);
    }
  }
  for (const win of WINDOWS) {
    ctx.fillStyle = win.lit ? 'rgba(232,163,61,0.8)' : 'rgba(127,166,184,0.22)';
    ctx.fillRect(win.x, win.y, 13, 18);
  }
  // Kelp swaying in the slow current between houses.
  ctx.strokeStyle = 'rgba(80,140,108,0.65)';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  for (const k of KELP) {
    ctx.beginPath();
    ctx.moveTo(k.x, H);
    ctx.quadraticCurveTo(
      k.x + Math.sin(t * 0.9 + k.sway) * 12, H - k.h * 0.6,
      k.x + Math.sin(t * 0.9 + k.sway + 1) * 20, H - k.h,
    );
    ctx.stroke();
  }
}

function drawFishShape(x, y, len, dir, color, belly, tailPhase, alpha = 1, silhouette = false) {
  const hgt = len * 0.34;
  const wag = Math.sin(tailPhase) * len * 0.09;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(dir, 1);
  ctx.globalAlpha = alpha;
  // Tail.
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-len * 0.34, 0);
  ctx.lineTo(-len * 0.58, -hgt * 0.62 + wag);
  ctx.lineTo(-len * 0.52, wag * 0.4);
  ctx.lineTo(-len * 0.58, hgt * 0.62 + wag);
  ctx.closePath();
  ctx.fill();
  // Body.
  const grad = ctx.createLinearGradient(0, -hgt / 2, 0, hgt / 2);
  grad.addColorStop(0, color);
  grad.addColorStop(1, belly);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(-len * 0.4, 0);
  ctx.quadraticCurveTo(-len * 0.05, -hgt * 0.72, len * 0.34, -hgt * 0.3);
  ctx.quadraticCurveTo(len * 0.52, 0, len * 0.34, hgt * 0.3);
  ctx.quadraticCurveTo(-len * 0.05, hgt * 0.72, -len * 0.4, 0);
  ctx.closePath();
  ctx.fill();
  if (!silhouette) {
    // Dorsal fin, gill curve, scale arcs, eye.
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-len * 0.12, -hgt * 0.42);
    ctx.lineTo(len * 0.08, -hgt * 0.78);
    ctx.lineTo(len * 0.2, -hgt * 0.34);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(7,12,15,0.45)';
    ctx.lineWidth = Math.max(1.4, len * 0.016);
    ctx.beginPath();
    ctx.arc(len * 0.24, 0, hgt * 0.34, -1.1, 1.1);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(7,12,15,0.22)';
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(len * (0.05 - i * 0.16), 0, hgt * 0.36, -1.2, 1.2);
      ctx.stroke();
    }
    ctx.fillStyle = '#0a0f12';
    ctx.beginPath();
    ctx.arc(len * 0.36, -hgt * 0.12, Math.max(2.4, len * 0.032), 0, 6.29);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    ctx.arc(len * 0.375, -hgt * 0.16, Math.max(1, len * 0.012), 0, 6.29);
    ctx.fill();
  }
  ctx.restore();
}

function drawAmbientFish(t) {
  for (const a of game.ambient) {
    const y = a.y * H + Math.sin(a.wobble) * 7;
    drawFishShape(a.x * W, y, 54 * a.size, a.dir, '#2c4a5a', '#35586a', t * 5 + a.wobble, 0.85, true);
  }
}

function fishPixelLength(fish) {
  return 90 + fish.sizeCm * 1.55;
}

function drawTargetFish(t) {
  const f = game.fish;
  if (!f || game.phase === 'aim' || game.phase === 'caught' || game.phase === 'lost') return;
  const x = f.x * W;
  const y = f.y * H;
  const len = fishPixelLength(f);
  const thrash = game.phase === 'reeling' ? (game.surgePhase === 'calm' ? 9 : 15) : 5;
  // Lanternfish carries its own light; the mayor is mostly shadow and bulk.
  if (f.species.id === 'lantern') {
    const glow = ctx.createRadialGradient(x + len * 0.55, y - 6, 2, x + len * 0.55, y - 6, 90);
    glow.addColorStop(0, 'rgba(232,163,61,0.55)');
    glow.addColorStop(1, 'rgba(232,163,61,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x + len * 0.55, y - 6, 90, 0, 6.29);
    ctx.fill();
  }
  if (game.surgePhase === 'warn' && game.phase === 'reeling') {
    // Telegraph: a red ring pulses around the fish before it lunges.
    const r = len * 0.62 + Math.sin(t * 16) * 6;
    ctx.strokeStyle = 'rgba(193,18,31,0.85)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(x, y, r, r * 0.5, 0, 0, 6.29);
    ctx.stroke();
  }
  drawFishShape(x, y, len, f.dir, f.species.color, f.species.belly, t * thrash);
  if (f.species.id === 'mayor') {
    // Whiskers.
    ctx.strokeStyle = 'rgba(170,180,196,0.75)';
    ctx.lineWidth = 2.5;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(x + f.dir * len * 0.46, y + 4);
      ctx.quadraticCurveTo(x + f.dir * len * 0.56, y + s * 10, x + f.dir * len * 0.6, y + s * 20);
      ctx.stroke();
    }
  }
}

function drawIce(t) {
  // Ice shelf: bright top surface, darker front face above the water.
  const top = ctx.createLinearGradient(0, ICE_Y - 6, 0, WATER_Y);
  top.addColorStop(0, '#b9d2dc');
  top.addColorStop(0.25, '#7fa6b8');
  top.addColorStop(1, '#39586a');
  ctx.fillStyle = top;
  ctx.fillRect(0, ICE_Y, W, WATER_Y - ICE_Y);
  ctx.fillStyle = 'rgba(232,240,244,0.9)';
  ctx.fillRect(0, ICE_Y - 3, W, 5);
  // Snow drifts.
  ctx.fillStyle = 'rgba(226,238,242,0.85)';
  for (const [x, w] of [[40, 230], [330, 150], [760, 190], [1060, 210]]) {
    ctx.beginPath();
    ctx.ellipse(x + w / 2, ICE_Y + 2, w / 2, 11, 0, Math.PI, 6.29);
    ctx.fill();
  }
  // Cracks spidering through the shelf.
  ctx.strokeStyle = 'rgba(30,58,72,0.55)';
  ctx.lineWidth = 1.6;
  for (const crack of CRACKS) {
    ctx.beginPath();
    crack.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.stroke();
  }
  // The hole: black water ringed with chipped ice.
  ctx.beginPath();
  ctx.ellipse(HOLE.x, HOLE.y, 98, 21, 0, 0, 6.29);
  ctx.fillStyle = '#0d2733';
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(HOLE.x, HOLE.y, 84, 16, 0, 0, 6.29);
  ctx.fillStyle = '#04121a';
  ctx.fill();
  ctx.strokeStyle = 'rgba(200,228,238,0.8)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(HOLE.x, HOLE.y, 96, 20, 0, 0.15, Math.PI - 0.15);
  ctx.stroke();
  // Ice chunks around the rim.
  ctx.fillStyle = '#a8c8d4';
  for (const [x, y, s] of [[548, 232, 13], [566, 248, 9], [724, 234, 12], [738, 250, 8], [610, 222, 8]]) {
    ctx.beginPath();
    ctx.moveTo(x - s, y);
    ctx.lineTo(x, y - s * 0.8);
    ctx.lineTo(x + s, y);
    ctx.closePath();
    ctx.fill();
  }
  // Ripples spreading from the bobber.
  for (const r of ripples) {
    const k = r.age / 1.6;
    ctx.strokeStyle = `rgba(190,224,236,${0.65 * (1 - k)})`;
    ctx.lineWidth = r.big ? 3.5 : 2.2;
    ctx.beginPath();
    ctx.ellipse(HOLE.x, HOLE.y, 12 + k * (r.big ? 68 : 46), 3.5 + k * (r.big ? 14 : 10), 0, 0, 6.29);
    ctx.stroke();
  }
}

function rodTip(t) {
  const bend = game.phase === 'reeling' ? game.tension * 0.42 : game.phase === 'bite' ? 16 : 4;
  return { x: 630, y: 118 + bend + Math.sin(t * 1.7) * 2 };
}

function drawFisherAndGear(t) {
  // Lantern glow first: it washes the whole ice shelf warm.
  const flicker = 0.92 + Math.sin(t * 11) * 0.04 + Math.sin(t * 23.7) * 0.03;
  const glow = ctx.createRadialGradient(552, 196, 8, 552, 196, 330 * flicker);
  glow.addColorStop(0, 'rgba(232,163,61,0.5)');
  glow.addColorStop(0.45, 'rgba(232,163,61,0.16)');
  glow.addColorStop(1, 'rgba(232,163,61,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(552, 196, 330 * flicker, 0, 6.29);
  ctx.fill();

  // Sled with the night's catch piled in a crate.
  ctx.strokeStyle = '#5a4030';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(856, 240);
  ctx.lineTo(1052, 240);
  ctx.quadraticCurveTo(1082, 240, 1080, 218);
  ctx.stroke();
  ctx.fillStyle = '#6d4c34';
  for (let i = 0; i < 5; i++) ctx.fillRect(866 + i * 40, 226, 32, 7);
  ctx.fillRect(884, 240 - 14, 8, 14);
  ctx.fillRect(1024, 240 - 14, 8, 14);
  // Crate.
  ctx.fillStyle = '#7d5a3a';
  ctx.fillRect(896, 176, 118, 52);
  ctx.strokeStyle = '#54391f';
  ctx.lineWidth = 3;
  ctx.strokeRect(896, 176, 118, 52);
  ctx.beginPath();
  ctx.moveTo(896, 194);
  ctx.lineTo(1014, 194);
  ctx.moveTo(896, 212);
  ctx.lineTo(1014, 212);
  ctx.stroke();
  const pile = Math.min(6, game.catchCount);
  for (let i = 0; i < pile; i++) {
    drawFishShape(922 + (i % 3) * 34, 172 - Math.floor(i / 3) * 13, 52, i % 2 ? -1 : 1, '#9fc0cc', '#e2ecec', i * 2.1);
  }
  text('SLED', 955, 203, 16, 'rgba(255,240,214,0.85)', 'center', 800);

  // Bucket beside the hole.
  ctx.fillStyle = '#33505e';
  ctx.beginPath();
  ctx.moveTo(748, 204);
  ctx.lineTo(790, 204);
  ctx.lineTo(784, 240);
  ctx.lineTo(754, 240);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = ICE_BLUE;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.ellipse(769, 204, 21, 5, 0, 0, 6.29);
  ctx.stroke();
  if (game.catchCount > 0) {
    drawFishShape(769, 196, 46, -1, '#9fc0cc', '#e2ecec', 1.2);
  }

  // The fisher: a bundled silhouette on a crate, scarf catching the light.
  ctx.fillStyle = '#6d4c34';
  ctx.fillRect(402, 196, 56, 44);
  ctx.strokeStyle = '#4a3018';
  ctx.lineWidth = 3;
  ctx.strokeRect(402, 196, 56, 44);
  ctx.fillStyle = '#10181f';
  // Legs and boots.
  ctx.beginPath();
  ctx.moveTo(424, 200);
  ctx.lineTo(478, 204);
  ctx.lineTo(486, 238);
  ctx.lineTo(466, 240);
  ctx.lineTo(458, 218);
  ctx.lineTo(420, 218);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(462, 234, 34, 9);
  // Coat body leaning into the rod.
  ctx.beginPath();
  ctx.moveTo(404, 202);
  ctx.quadraticCurveTo(398, 138, 434, 122);
  ctx.quadraticCurveTo(466, 112, 478, 140);
  ctx.quadraticCurveTo(486, 176, 472, 204);
  ctx.closePath();
  ctx.fill();
  // Arm reaching to the rod handle.
  ctx.strokeStyle = '#10181f';
  ctx.lineWidth = 15;
  ctx.beginPath();
  ctx.moveTo(458, 148);
  ctx.lineTo(498, 176);
  ctx.stroke();
  ctx.fillStyle = LAMP;
  ctx.beginPath();
  ctx.arc(502, 178, 8, 0, 6.29);
  ctx.fill();
  // Head, hat, scarf.
  ctx.fillStyle = '#e0b48f';
  ctx.beginPath();
  ctx.arc(448, 104, 18, 0, 6.29);
  ctx.fill();
  ctx.fillStyle = '#14181d';
  ctx.beginPath();
  ctx.arc(458, 106, 2.6, 0, 6.29);
  ctx.fill();
  ctx.fillStyle = '#24343f';
  ctx.beginPath();
  ctx.arc(448, 98, 19, Math.PI, 6.29);
  ctx.fill();
  ctx.fillRect(426, 96, 44, 7);
  ctx.fillStyle = '#b3542e';
  rr(428, 118, 42, 13, 6);
  ctx.fill();
  ctx.fillRect(462, 126, 11, 30);
  // Warm rim light on the coat's lantern side.
  ctx.strokeStyle = 'rgba(232,163,61,0.65)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(478, 140);
  ctx.quadraticCurveTo(486, 176, 472, 204);
  ctx.stroke();

  // Rod, bent by whatever is on the line.
  const tip = rodTip(t);
  ctx.strokeStyle = '#3d2c1c';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(486, 188);
  ctx.quadraticCurveTo(566, 104 + (game.phase === 'reeling' ? game.tension * 0.2 : 0), tip.x, tip.y);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(232,163,61,0.5)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(486, 186);
  ctx.quadraticCurveTo(566, 102, tip.x, tip.y - 2);
  ctx.stroke();

  // Lantern on the ice between fisher and hole.
  ctx.fillStyle = '#1c262e';
  ctx.fillRect(538, 224, 28, 6);
  ctx.fillRect(540, 176, 24, 5);
  ctx.strokeStyle = '#1c262e';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(552, 172, 11, Math.PI, 6.29);
  ctx.stroke();
  const glass = ctx.createRadialGradient(552, 200, 2, 552, 200, 26);
  glass.addColorStop(0, '#ffe9b0');
  glass.addColorStop(0.6, LAMP);
  glass.addColorStop(1, '#9c6414');
  ctx.fillStyle = glass;
  rr(541, 182, 22, 40, 6);
  ctx.fill();
  ctx.strokeStyle = '#1c262e';
  ctx.lineWidth = 3;
  rr(541, 182, 22, 40, 6);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(552, 182);
  ctx.lineTo(552, 222);
  ctx.stroke();
}

function drawLineAndBobber(t) {
  const tip = rodTip(t);
  const inWater = ['sinking', 'waiting', 'bite', 'reeling'].includes(game.phase);
  const lurePx = { x: HOLE.x, y: lureY(game) * H };
  const sinkK = game.phase === 'sinking' ? Math.min(1, game.sinkT / 0.85) : 1;
  const hook = game.phase === 'reeling' && game.fish
    ? { x: game.fish.x * W + game.fish.dir * fishPixelLength(game.fish) * 0.48, y: game.fish.y * H }
    : { x: lurePx.x, y: HOLE.y + (lurePx.y - HOLE.y) * sinkK };

  // Bobber: rides the hole, dips on a nibble, dragged under on the bite.
  let bobY = HOLE.y - 4 + Math.sin(t * 2.1) * 2;
  if (game.phase === 'waiting' && game.nibbled && game.waitT / game.waitTotal < 0.78) bobY += 7;
  if (game.phase === 'bite') bobY += 27;
  if (game.phase === 'reeling') bobY += 16;

  ctx.strokeStyle = LINE_WHITE;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  if (inWater) {
    ctx.quadraticCurveTo(HOLE.x + 6, (tip.y + bobY) / 2, HOLE.x, bobY);
    // Underwater segment, bowing with tension.
    const bow = game.phase === 'reeling' ? (game.tension - 40) * 0.9 : 10;
    ctx.moveTo(HOLE.x, bobY + 4);
    ctx.quadraticCurveTo((HOLE.x + hook.x) / 2 + bow, (bobY + hook.y) / 2, hook.x, hook.y);
  } else {
    // Idle: the lure dangles just above the hole, swaying.
    const sway = Math.sin(t * 1.9) * 9;
    ctx.quadraticCurveTo(HOLE.x + sway, 190, HOLE.x + sway, 222);
  }
  ctx.stroke();

  if (inWater || game.phase === 'aim') {
    // Bobber (red over white) and the glowing lure below.
    const bx = inWater ? HOLE.x : HOLE.x + Math.sin(t * 1.9) * 9;
    const by = inWater ? bobY : 216;
    ctx.beginPath();
    ctx.arc(bx, by, 10, Math.PI, 6.29);
    ctx.fillStyle = TENSION_RED;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(bx, by, 10, 0, Math.PI);
    ctx.fillStyle = LINE_WHITE;
    ctx.fill();
    ctx.strokeStyle = 'rgba(7,12,15,0.6)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(bx, by, 10, 0, 6.29);
    ctx.stroke();
  }
  if (inWater && game.phase !== 'reeling') {
    const pulse = 0.6 + 0.4 * Math.sin(t * 6);
    const glow = ctx.createRadialGradient(hook.x, hook.y, 1, hook.x, hook.y, 30);
    glow.addColorStop(0, `rgba(140,230,200,${0.75 * pulse})`);
    glow.addColorStop(1, 'rgba(140,230,200,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(hook.x, hook.y, 30, 0, 6.29);
    ctx.fill();
    ctx.fillStyle = '#b8f0d8';
    ctx.beginPath();
    ctx.arc(hook.x, hook.y, 5, 0, 6.29);
    ctx.fill();
    // Depth tag beside the lure, on the side away from the fish.
    const metres = (1.5 + game.depth * 9).toFixed(1);
    panel(hook.x - 142, hook.y - 60, 118, 34, 0.62);
    text(`${metres} m deep`, hook.x - 83, hook.y - 42, 19, ICE_BLUE, 'center', 700);
  }
}

function drawSnow(t) {
  // Snow only above the ice; below it the drifting motes take over.
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, WATER_Y);
  ctx.clip();
  ctx.fillStyle = 'rgba(240,246,248,0.9)';
  for (const s of SNOW) {
    const y = (s.y + t * s.fall) % (WATER_Y + 30);
    const x = s.x + Math.sin(t * 0.9 + s.sway) * 16;
    ctx.beginPath();
    ctx.arc(x, y, s.r, 0, 6.29);
    ctx.fill();
  }
  ctx.restore();
  // Vignette to keep the lantern the brightest thing on the lake.
  const vig = ctx.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, H * 0.95);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.42)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);
}

function drawHud(t) {
  // Catch counter, big enough to read from across the room.
  panel(22, 18, 236, 96);
  text('CATCH', 42, 44, 21, ICE_BLUE, 'left', 800);
  text(String(game.catchCount), 40, 84, 52, LINE_WHITE, 'left', 800);
  text(`fish tonight`, 118, 88, 19, 'rgba(232,226,212,0.75)', 'left', 600);

  // Title block.
  text('T H I N   I C E', W / 2, 40, 38, LINE_WHITE, 'center', 800);
  text('midnight ice fishing over a drowned village', W / 2, 72, 18, ICE_BLUE, 'center', 600);
  text(`NIGHT ${game.night}`, W / 2, 98, 16, LAMP, 'center', 800);

  // Timer and purse.
  panel(W - 258, 18, 236, 96);
  const secs = Math.ceil(game.timeLeft);
  const mm = Math.floor(secs / 60);
  const ss = String(secs % 60).padStart(2, '0');
  const urgent = game.timeLeft <= 15 && game.phase !== 'nightEnd';
  text(`${mm}:${ss}`, W - 238, 52, 46, urgent ? TENSION_RED : LINE_WHITE, 'left', 800);
  text('until dawn', W - 238, 88, 17, ICE_BLUE, 'left', 600);
  // Coin purse.
  ctx.beginPath();
  ctx.arc(W - 112, 84, 13, 0, 6.29);
  ctx.fillStyle = LAMP;
  ctx.fill();
  ctx.strokeStyle = '#9c6414';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  text('c', W - 112, 85, 17, '#5e3c08', 'center', 800);
  text(String(game.coins), W - 92, 85, 27, LAMP, 'left', 800);

  // Species dex progress, small but always visible.
  const found = dexCount(game);
  text(`SPECIES ${found} / ${SPECIES.length}`, 42, 138, 17, ICE_BLUE, 'left', 800);
  SPECIES.forEach((s, i) => {
    const x = 42 + i * 27;
    const got = (game.log[s.id]?.count ?? 0) > 0;
    rr(x, 152, 22, 22, 5);
    ctx.fillStyle = got ? 'rgba(232,163,61,0.85)' : 'rgba(127,166,184,0.18)';
    ctx.fill();
    if (got) drawFishShape(x + 11, 163, 17, 1, '#20303a', '#20303a', 0, 1, true);
    else text('?', x + 11, 164, 15, 'rgba(190,214,224,0.8)', 'center', 800);
  });
}

function hintBar(main, sub = '') {
  const w = Math.max(560, main.length * 15.5);
  panel(W / 2 - w / 2, H - 86, w, sub ? 68 : 52, 0.78);
  text(main, W / 2, H - 86 + (sub ? 24 : 27), 26, LINE_WHITE, 'center', 750);
  if (sub) text(sub, W / 2, H - 86 + 52, 18, ICE_BLUE, 'center', 600);
}

function drawPhaseUi(t) {
  if (game.messageT > 0 && game.message && game.phase !== 'nightEnd') {
    const w = Math.max(520, game.message.length * 15);
    panel(W / 2 - w / 2, 126, w, 52, 0.82);
    text(game.message, W / 2, 153, 26, LAMP, 'center', 800);
  }

  switch (game.phase) {
    case 'aim': {
      if (game.charging || game.power > 0) drawChargeBar();
      else {
        hintBar('HOLD  SPACE / MOUSE  to charge your cast',
          'release to drop the lure - deeper casts reach the big fish by the rooftops');
      }
      break;
    }
    case 'sinking':
      hintBar('The lure sinks past the rooftops...', 'watch the bobber');
      break;
    case 'waiting': {
      const nibbling = game.nibbled && game.waitT / game.waitTotal < 0.78;
      hintBar(nibbling ? 'Something is mouthing the bait...' : 'Waiting under the ice...',
        'when the ! appears, strike fast - SPACE or CLICK');
      break;
    }
    case 'bite': {
      // The strike signal: huge, pulsing, impossible to miss.
      const pulse = 1 + Math.sin(t * 18) * 0.09;
      ctx.save();
      ctx.translate(786, 138);
      ctx.scale(pulse, pulse);
      ctx.beginPath();
      ctx.arc(0, 0, 47, 0, 6.29);
      ctx.fillStyle = LAMP;
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = LINE_WHITE;
      ctx.stroke();
      text('!', 0, 3, 68, INK, 'center', 900);
      ctx.restore();
      panel(W / 2 - 300, H - 92, 600, 64, 0.88);
      text('STRIKE!  SPACE / CLICK', W / 2, H - 59, 36, LAMP, 'center', 900);
      break;
    }
    case 'reeling':
      drawReelBars(t);
      break;
    case 'caught':
      if (game.lastCatch) drawCatchCard(t);
      break;
    case 'lost':
      hintBar('The line hangs empty.', 'hold SPACE to cast again');
      break;
    default:
      break;
  }
}

function drawChargeBar() {
  const x = 290;
  const w = 700;
  const y = H - 104;
  panel(x - 24, y - 44, w + 48, 118, 0.82);
  text('CAST POWER', x, y - 20, 21, ICE_BLUE, 'left', 800);
  text(`${Math.round(game.power)}%`, x + w, y - 20, 24, LAMP, 'right', 800);
  rr(x, y, w, 34, 9);
  ctx.fillStyle = 'rgba(127,166,184,0.22)';
  ctx.fill();
  const grad = ctx.createLinearGradient(x, 0, x + w, 0);
  grad.addColorStop(0, '#7fa6b8');
  grad.addColorStop(0.55, LAMP);
  grad.addColorStop(1, TENSION_RED);
  rr(x, y, (w * game.power) / 100, 34, 9);
  ctx.fillStyle = grad;
  ctx.fill();
  // Depth zones marked on the bar itself.
  ctx.strokeStyle = 'rgba(7,12,15,0.65)';
  ctx.lineWidth = 2;
  for (const frac of [0.33, 0.66]) {
    ctx.beginPath();
    ctx.moveTo(x + w * frac, y + 3);
    ctx.lineTo(x + w * frac, y + 31);
    ctx.stroke();
  }
  text('SHALLOW - small fish', x + w * 0.165, y + 56, 17, ICE_BLUE, 'center', 700);
  text('ROOFTOPS', x + w * 0.5, y + 56, 17, LINE_WHITE, 'center', 700);
  text('DEEP - the mayor lives here', x + w * 0.83, y + 56, 17, LAMP, 'center', 700);
}

function drawReelBars(t) {
  const x = 240;
  const w = 800;
  // Surge warnings above the bars.
  if (game.surgePhase === 'warn') {
    panel(548, 122, 660, 54, 0.9);
    text("IT'S ABOUT TO PULL - EASE OFF!", 878, 150, 30, TENSION_RED, 'center', 900);
  } else if (game.surgePhase === 'surge') {
    panel(618, 122, 520, 54, 0.9);
    text('IT PULLS!', 878, 150, 34, TENSION_RED, 'center', 900);
  }

  panel(x - 26, H - 172, w + 52, 154, 0.84);

  // Reel progress.
  text('REELING IN', x, H - 148, 19, ICE_BLUE, 'left', 800);
  text(`${Math.floor(game.progress)}%`, x + w, H - 148, 21, LINE_WHITE, 'right', 800);
  rr(x, H - 134, w, 20, 8);
  ctx.fillStyle = 'rgba(127,166,184,0.22)';
  ctx.fill();
  rr(x, H - 134, (w * game.progress) / 100, 20, 8);
  ctx.fillStyle = LAMP;
  ctx.fill();
  drawFishShape(x + (w * game.progress) / 100, H - 124, 40, 1,
    game.fish?.species.color ?? '#9fc0cc', game.fish?.species.belly ?? '#e2ecec', t * 10);

  // Tension gauge: four labelled zones with tick marks, so it never
  // relies on colour alone. Needle plus fill, slack and snap both named.
  const ty = H - 82;
  text('LINE TENSION', x, ty - 16, 19, ICE_BLUE, 'left', 800);
  const zones = [
    { to: 11, color: '#4a6a7a', label: 'SLACK' },
    { to: 70, color: '#2e8b74', label: 'SAFE - hold to reel' },
    { to: 92, color: LAMP, label: 'DANGER' },
    { to: 100, color: TENSION_RED, label: 'SNAP' },
  ];
  let from = 0;
  for (const zone of zones) {
    const zx = x + (w * from) / 100;
    const zw = (w * (zone.to - from)) / 100;
    ctx.fillStyle = zone.color;
    ctx.globalAlpha = 0.4;
    ctx.fillRect(zx, ty, zw, 30);
    ctx.globalAlpha = 1;
    text(zone.label, zx + zw / 2, ty + 46, 16,
      zone.label === 'SNAP' ? TENSION_RED : 'rgba(232,226,212,0.9)', 'center', 800);
    from = zone.to;
  }
  // Fill up to the current tension, each zone in its own bright colour so
  // the needle's neighbourhood is readable at a glance.
  const fillW = (w * Math.min(100, game.tension)) / 100;
  let segFrom = 0;
  for (const zone of zones) {
    const segTo = Math.min(zone.to, game.tension);
    if (segTo > segFrom) {
      ctx.fillStyle = zone.color === '#2e8b74' ? '#3ec79e' : zone.color;
      ctx.fillRect(x + (w * segFrom) / 100, ty, (w * (segTo - segFrom)) / 100, 30);
    }
    segFrom = zone.to;
  }
  // Tick marks every ten.
  ctx.strokeStyle = 'rgba(7,12,15,0.7)';
  ctx.lineWidth = 2;
  for (let v = 0; v <= 100; v += 10) {
    const tx = x + (w * v) / 100;
    ctx.beginPath();
    ctx.moveTo(tx, ty + (v % 50 === 0 ? 0 : 8));
    ctx.lineTo(tx, ty + 30);
    ctx.stroke();
  }
  rr(x, ty, w, 30, 6);
  ctx.strokeStyle = 'rgba(232,226,212,0.75)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // Needle.
  const nx = x + fillW;
  ctx.fillStyle = LINE_WHITE;
  ctx.beginPath();
  ctx.moveTo(nx - 9, ty - 12);
  ctx.lineTo(nx + 9, ty - 12);
  ctx.lineTo(nx, ty + 2);
  ctx.closePath();
  ctx.fill();
  if (game.slackT > 0.35) {
    text('TOO SLACK - IT WILL SHAKE FREE!', W / 2, ty - 16, 20, '#9fd0e8', 'center', 900);
  }
}

function drawCatchCard(t) {
  const c = game.lastCatch;
  const bob = Math.sin(t * 3.2) * 5;
  panel(W / 2 - 300, 150 + bob, 600, 300, 0.92);
  if (c.isNew) {
    rr(W / 2 - 108, 128 + bob, 216, 40, 20);
    ctx.fillStyle = LAMP;
    ctx.fill();
    text('NEW SPECIES!', W / 2, 149 + bob, 23, INK, 'center', 900);
  }
  drawFishShape(W / 2, 258 + bob, 300, 1, c.species.color, c.species.belly, t * 7);
  text(c.species.name, W / 2, 356 + bob, 44, LINE_WHITE, 'center', 800);
  text(`${c.sizeCm} cm   -   worth ${c.value} coins`, W / 2, 402 + bob, 26, LAMP, 'center', 750);
}

function drawNightEnd(t) {
  ctx.fillStyle = 'rgba(4,8,11,0.66)';
  ctx.fillRect(0, 0, W, H);
  panel(76, 36, W - 152, H - 64, 0.94);
  text('NIGHT COMPLETE', W / 2, 96, 56, LAMP, 'center', 900);
  text(`Night ${game.night} on the ice - the lantern gutters out as dawn comes up`,
    W / 2, 136, 20, ICE_BLUE, 'center', 600);

  // Headline numbers.
  const stats = [
    [`${game.catchCount}`, 'fish caught'],
    [`${game.nightValue}c`, "tonight's value"],
    [`${dexCount(game)} / ${SPECIES.length}`, 'species found'],
    [`${game.coins}c`, 'coins in purse'],
  ];
  stats.forEach(([big, small], i) => {
    const cx = 240 + i * 268;
    text(big, cx, 182, 40, LINE_WHITE, 'center', 800);
    text(small, cx, 212, 17, ICE_BLUE, 'center', 650);
  });

  // Left: the ledger - what the night was worth, species by species.
  text('THE LEDGER', 128, 252, 22, LAMP, 'left', 800);
  const rows = SPECIES.filter((s) => (game.log[s.id]?.count ?? 0) > 0);
  if (rows.length === 0) {
    text('An empty sled. The village keeps its fish tonight.', 128, 292, 20, LINE_WHITE, 'left', 600);
  }
  rows.slice(0, 6).forEach((s, i) => {
    const e = game.log[s.id];
    const y = 288 + i * 36;
    drawFishShape(158, y, 52, 1, s.color, s.belly, i * 1.7);
    text(s.name, 196, y, 21, LINE_WHITE, 'left', 700);
    text(`x${e.count}`, 452, y, 21, ICE_BLUE, 'left', 700);
    text(`best ${e.bestCm}cm`, 508, y, 19, 'rgba(232,226,212,0.75)', 'left', 600);
    text(`${e.value}c`, 648, y, 21, LAMP, 'right', 800);
  });
  text(`All-time ledger value: ${totalLogValue(game)} coins`,
    128, 288 + Math.min(6, rows.length) * 36 + 12, 18, ICE_BLUE, 'left', 650);

  // Right: the species dex, silhouettes lit as they are caught.
  text('SPECIES OF THE DROWNED VILLAGE', 700, 252, 22, LAMP, 'left', 800);
  SPECIES.forEach((s, i) => {
    const cx = 700 + (i % 4) * 116;
    const cy = 276 + Math.floor(i / 4) * 118;
    const got = (game.log[s.id]?.count ?? 0) > 0;
    rr(cx, cy, 104, 104, 10);
    ctx.fillStyle = got ? 'rgba(232,163,61,0.14)' : 'rgba(127,166,184,0.08)';
    ctx.fill();
    ctx.strokeStyle = got ? 'rgba(232,163,61,0.7)' : 'rgba(127,166,184,0.35)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    if (got) {
      drawFishShape(cx + 52, cy + 40, 78, 1, s.color, s.belly, t * 4 + i);
      const words = s.name.split(' ');
      text(words.slice(0, -1).join(' ') || s.name, cx + 52, cy + 76, 14.5, LINE_WHITE, 'center', 700);
      text(words[words.length - 1], cx + 52, cy + 93, 14.5, LINE_WHITE, 'center', 700);
    } else {
      drawFishShape(cx + 52, cy + 40, 78, 1, '#2c4a5a', '#2c4a5a', 0, 0.9, true);
      text('? ? ?', cx + 52, cy + 84, 19, 'rgba(160,196,212,0.85)', 'center', 800);
    }
  });

  // Bottom: the sled shop - spend the night's earnings before the next.
  text('SLED SHOP - click, or press 1 / 2 / 3', 128, 528, 21, LAMP, 'left', 800);
  shopRects = [];
  UPGRADES.forEach((u, i) => {
    const x = 128 + i * 356;
    const y = 546;
    const w = 336;
    const h = 92;
    const price = upgradePrice(game, u.id);
    const afford = game.coins >= price;
    shopRects.push({ id: u.id, x, y, w, h });
    rr(x, y, w, h, 12);
    ctx.fillStyle = afford ? 'rgba(232,163,61,0.16)' : 'rgba(127,166,184,0.07)';
    ctx.fill();
    ctx.strokeStyle = afford ? LAMP : 'rgba(127,166,184,0.4)';
    ctx.lineWidth = afford ? 2.4 : 1.6;
    ctx.stroke();
    text(`[${i + 1}] ${u.name}`, x + 18, y + 26, 24, LINE_WHITE, 'left', 800);
    // Level pips.
    for (let p = 0; p < 5; p++) {
      ctx.beginPath();
      ctx.arc(x + w - 96 + p * 20, y + 26, 6.5, 0, 6.29);
      ctx.fillStyle = p < game.upgrades[u.id] ? LAMP : 'rgba(127,166,184,0.3)';
      ctx.fill();
    }
    text(u.blurb, x + 18, y + 56, 16.5, ICE_BLUE, 'left', 600);
    text(afford ? `Buy for ${price} coins` : `Needs ${price} coins`,
      x + 18, y + 78, 19, afford ? LAMP : 'rgba(232,226,212,0.55)', 'left', 800);
  });
  text('ENTER - light the lantern for the next night', W / 2, H - 52, 21, LINE_WHITE, 'center', 750);
}
