// The landscape behind the wallet and the vault, as the browser emulator draws it: one field of
// points that is hills at dawn (the wallet), a peak at night (the vault, locked) and the same peak
// under an aurora (the vault, open). Every scene is a set of numbers, so any two blend, and moving
// between them morphs the land in place while the sky changes behind it. A device draws the same
// thing natively (Landscape.tsx, and LandscapeView.swift).
import React, { useEffect, useRef } from 'react';

export type Scene = 'wallet' | 'locked' | 'open' | 'first';
// While a finger drags between two scenes, how far it has carried the change towards `to`.
export type Scrub = { to: Scene; t: number } | null;

const W = 390, F = W * 1.15, STEP = .034, ZN = .3, ZF = 4.9;
const NZ = Math.floor((ZF - ZN) / STEP) + 1, NX = Math.ceil((W / 2) / F * ZF * 1.12 / STEP), COLS = 2 * NX + 1;
const rng = (seed: number) => () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const hex = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const clamp = (v: number, lo: number, hi: number) => v < lo ? lo : v > hi ? hi : v;

function noiseOf(seed: number) {
  const r = rng(seed), waves = Array.from({ length: 9 }, () => ({ kx: (r() * 2 - 1) * 3.4, kz: (r() * 2 - 1) * 3.4, p: r() * 6.28, a: .4 + r() }));
  const total = waves.reduce((s, w) => s + w.a, 0);
  return (x: number, z: number) => waves.reduce((s, w) => s + w.a * Math.sin(w.kx * x + w.kz * z + w.p), 0) / total;
}
const n3 = noiseOf(3), n7 = noiseOf(7);
// The peak: a wide, smooth base that runs into the floor, with broken rock and small tops from
// about halfway up. horns are lesser summits: [x, z, height, width].
const crest = (v: number) => { const c = 1 - Math.abs(v); return c * c; };
const horn = (x: number, z: number, x0: number, z0: number, height: number, width: number) => height * Math.max(0, 1 - Math.hypot(x - x0, (z - z0) * .85) / width);
const SHAPE = { height: 1.2, radius: 1.4, spur: .12, ribs: 2.5, sharp: 2, left: .98, right: 1.08, crag: 2.1,
  horns: [[.19, 2.3, 1.03, .2], [-.2, 2.3, .96, .18], [-.42, 2.32, .8, .25], [.5, 2.34, .7, .22], [.76, 2.36, .46, .2], [-.7, 2.36, .48, .22]] };
function peakAt(x: number, z: number) {
  const v = SHAPE, dz = z - 2.3, ex = x * (x < 0 ? v.left : v.right), ez = dz * (dz < 0 ? 1.12 : .78), r = Math.hypot(ex, ez), angle = Math.atan2(ez, ex);
  const spurs = crest(Math.sin(v.ribs * angle + .7 + .5 * n3(x * .9, z * .9))) + .55 * crest(Math.sin((2 * v.ribs + .5) * angle + 2.1 + .9 * n7(x * 1.4, z * 1.4)));
  const cone = Math.max(0, 1 - r / (v.radius + v.spur * spurs)), mid = cone * (1 - cone) * 4;
  const high = clamp((cone - .22) / .4, 0, 1), rough = v.crag * (high * high * (3 - 2 * high));
  const crags = rough * (.13 * crest(n3(x * 2.6 + 1, z * 2.6)) * (.25 + cone) + .16 * (crest(n7(x * 3.3 + 5, z * 3.3)) - .3) * mid + .05 * n3(x * 5.2, z * 5.2) * cone);
  const main = v.height * Math.pow(cone, v.sharp) * (1 + .1 * n3(x * 1.3 + 4, z * 1.3)) + crags;
  let horns = 0; for (const h of v.horns) horns = Math.max(horns, horn(x, z, h[0], h[1], h[2], h[3]));
  const ridge = .2 * Math.max(0, 1 - Math.abs(dz) / 1.5) * (.55 + .45 * Math.sin(x * 2.1 + 1.2));
  const shoulders = .62 * Math.exp(-((x + 1.55) ** 2 / .5 + (z - 3.5) ** 2 / .7)) + .5 * Math.exp(-((x - 1.7) ** 2 / .6 + (z - 3.8) ** 2 / .6));
  return Math.max(main, horns + .5 * crags) + ridge * .7 + shoulders;
}
const hillsAt = (x: number, z: number) => .13 + .17 * n7(x * .8, z * .8) + .07 * n7(x * 2.2 + 3, z * 2.2)
  + .5 * Math.exp(-((x + 1.5) ** 2 / 1.4 + (z - 3.7) ** 2 / 1.1)) + .36 * Math.exp(-((x - 1.7) ** 2 / 1.1 + (z - 3.2) ** 2 / .9));
// The floor in front is the same in every scene. The hills replace it further back; the peak is
// added on top of it, so it only ever rises.
const floorAt = (x: number, z: number) => .1 + .045 * n7(x * .8, z * .8) + .025 * n7(x * 2.2 + 3, z * 2.2);
const rise = (z: number) => { const t = clamp((z - .95) / .5, 0, 1); return t * t * (3 - 2 * t); };
// Both shapes, sampled once on the same grid. Morphing is then a blend of two numbers per point.
const hills = new Float32Array(COLS * NZ), peak = new Float32Array(COLS * NZ);
for (let iz = 0; iz < NZ; iz++) for (let ix = -NX; ix <= NX; ix++) {
  const i = ix + NX + iz * COLS, x = ix * STEP, z = ZN + iz * STEP, floor = floorAt(x, z), up = rise(z);
  hills[i] = floor + up * (hillsAt(x, z) - floor); peak[i] = floor + up * Math.max(0, peakAt(x, z));
}
// Small, and each on its own beat: `w` is how many times a millisecond it comes round (once in
// four to ten seconds), `p` where in that it starts. Fewer than half are out at any moment.
const starRandom = rng(77), stars = Array.from({ length: 130 }, () => ({ x: starRandom() * W, y: starRandom() * 330, r: .3 + starRandom() * .5, a: .35 + starRandom() * .6, w: .0001 + starRandom() * .00015, p: starRandom() * 50 }));

// m: how far the hills have risen into the peak. lo and hi: the points' colours in shade and in
// light. g0 and g1: the ground under them. skies: how much of each sky shows (dawn, night with a
// glow behind the peak, plain night, aurora).
type Look = { m: number; lo: number[]; hi: number[]; g0: number[]; g1: number[]; bg: number[]; light: number[]; dim: number; stars: number; aurora: number; skies: number[] };
const looks: Record<Scene, Look> = {
  wallet: { m: 0, lo: hex('#4A2C86'), hi: hex('#FFC6A0'), g0: hex('#22123F'), g1: hex('#0C0A13'), bg: hex('#0C0A13'), light: [.55, .5, .62], dim: 1, stars: 0, aurora: 0, skies: [1, 0, 0, 0] },
  locked: { m: 1, lo: hex('#22272C'), hi: hex('#A3B0BD'), g0: hex('#07090B'), g1: hex('#08090B'), bg: hex('#08090B'), light: [-.58, .6, -.48], dim: .7, stars: 1, aurora: 0, skies: [0, 1, 0, 0] },
  open: { m: 1, lo: hex('#0E5546'), hi: hex('#C4FFE6'), g0: hex('#061F1A'), g1: hex('#07100E'), bg: hex('#07100E'), light: [-.58, .6, -.48], dim: 1, stars: 0, aurora: 1, skies: [0, 0, 0, 1] },
  // Before there is a vault, and before there is a wallet: the hills at night.
  first: { m: 0, lo: hex('#2B2548'), hi: hex('#A79FC6'), g0: hex('#100D1E'), g1: hex('#08090B'), bg: hex('#08090B'), light: [-.3, .6, -.5], dim: .75, stars: 1, aurora: 0, skies: [0, 0, 1, 0] },
};
const skies = [
  'radial-gradient(46% 20% at 74% 54%, #FFC48E 0%, rgba(255,150,110,.55) 38%, transparent 100%), linear-gradient(180deg, #120C36 0%, #2E1A72 22%, #6B2E96 38%, #B8457F 50%, #E86A5F 57%, #2A163F 62%)',
  'radial-gradient(95% 58% at 50% 44%, rgba(98,122,158,.25), rgba(98,122,158,.09) 55%, transparent 100%), linear-gradient(180deg, #05070A 0%, #0B1016 50%, #08090B 100%)',
  'radial-gradient(60% 30% at 50% 58%, rgba(120,140,160,.16), transparent 100%), linear-gradient(180deg, #050608 0%, #0A0D11 50%, #08090B 100%)',
  'radial-gradient(60% 34% at 50% 60%, rgba(40,190,150,.34), transparent 100%), linear-gradient(180deg, #030B10 0%, #04161A 30%, #062620 58%, #07100E 100%)',
];
// The app icon: the wallet's dawn, cropped square. The same sky, the same low sun and the same
// hills as on the screen, drawn by the same code, so the icon is the app and not a picture of it.
export function drawIcon(canvas: HTMLCanvasElement, { stride = 1, dot = 1.15 }: { stride?: number; dot?: number } = {}) {
  const size = canvas.width, top = 80, q = Math.max(2, size / W), land = document.createElement('canvas');
  land.width = Math.round(W * q); land.height = Math.round(844 * q);
  draw(land.getContext('2d')!, looks.wallet, 0, 844, stride, dot);
  const g = canvas.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.save(); g.scale(size / W, size / W); g.translate(0, -top);
  const sky = g.createLinearGradient(0, 0, 0, 560);
  ([[0, '#120C36'], [.22, '#2E1A72'], [.38, '#6B2E96'], [.5, '#B8457F'], [.57, '#E86A5F'], [.62, '#2A163F']] as [number, string][]).forEach(([at, colour]) => sky.addColorStop(at, colour));
  g.fillStyle = sky; g.fillRect(0, 0, W, 560);
  g.translate(W * .74, 560 * .54); g.scale(W * .46, 560 * .2);
  const sun = g.createRadialGradient(0, 0, 0, 0, 0, 1);
  sun.addColorStop(0, '#FFC48E'); sun.addColorStop(.38, 'rgba(255,150,110,.55)'); sun.addColorStop(1, 'rgba(255,150,110,0)');
  g.fillStyle = sun; g.beginPath(); g.arc(0, 0, 1, 0, 7); g.fill();
  g.restore();
  g.drawImage(land, 0, Math.round(top * q), Math.round(W * q), Math.round(W * q), 0, 0, size, size);
}

const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);
const blend = (a: Look, b: Look, t: number): Look => ({
  m: a.m + (b.m - a.m) * t, dim: a.dim + (b.dim - a.dim) * t, stars: a.stars + (b.stars - a.stars) * t, aurora: a.aurora + (b.aurora - a.aurora) * t,
  lo: mix(a.lo, b.lo, t), hi: mix(a.hi, b.hi, t), g0: mix(a.g0, b.g0, t), g1: mix(a.g1, b.g1, t), bg: mix(a.bg, b.bg, t), light: mix(a.light, b.light, t), skies: mix(a.skies, b.skies, t),
});

const EYE = 318, CAM = .42, SHADES = 12, FOGS = 6, max = COLS * NZ;
const horizon = new Float32Array(W + 2);
const dotX = new Float32Array(max), dotY = new Float32Array(max), dotR = new Float32Array(max), dotBucket = new Uint16Array(max), rowX = new Float32Array(COLS), rowY = new Float32Array(COLS);
// `stride` draws every so-many-th point each way and `dot` makes each that much larger: fewer,
// bigger points, for a picture that will be seen small (the app icon).
function draw(g: CanvasRenderingContext2D, p: Look, time: number, H: number, stride = 1, dot = 1) {
  g.setTransform(g.canvas.width / W, 0, 0, g.canvas.height / H, 0, 0);
  g.clearRect(0, 0, W, H);
  // A star is not always there. Each time its beat comes round it either stays dark or swells up
  // out of the dark and sinks back, to a brightness of that time's own, shimmering a little while
  // it is out: so the sky is mostly dark, with stars showing here and there.
  if (p.stars > .01) stars.forEach((s, index) => {
    const beat = time * s.w + s.p, round = Math.floor(beat), drawn = Math.sin(round * 12.9898 + index * 78.233) * 43758.5453, chance = drawn - Math.floor(drawn);
    if (chance >= .5) return;
    const swell = Math.sin((beat - round) * Math.PI), shimmer = .8 + .2 * Math.sin(time * .0052 + index * 1.7);
    g.fillStyle = `rgba(255,255,255,${(p.stars * s.a * (.5 + chance) * swell * swell * shimmer).toFixed(3)})`;
    g.beginPath(); g.arc(s.x, s.y, s.r, 0, 7); g.fill();
  });
  horizon.fill(H + 20);
  const L = p.light, lightLength = Math.hypot(L[0], L[1], L[2]), m = p.m;
  const at = (i: number) => hills[i] + (peak[i] - hills[i]) * m;
  let count = 0;
  for (let iz = 0; iz < NZ; iz++) {
    const z = ZN + iz * STEP, n = Math.min(NX, Math.ceil((W / 2) / F * z * 1.12 / STEP)), scale = F / z, row = iz * COLS + NX;
    // Far points fade into haze; the nearest ones are held back a little so they sit quietly under the content.
    const fog = Math.round(clamp((5.1 - z) / 2.6, .12, 1) * clamp(.3 + z * .62, .5, 1) * (FOGS - 1)), radius = clamp(.55 + 1.15 / z, .55, 3);
    let k = 0;
    for (let ix = -n; ix <= n; ix++, k++) {
      const i = row + ix, y = at(i), sx = W / 2 + ix * STEP * scale, sy = EYE + (CAM - y) * scale, px = Math.round(sx);
      rowX[k] = sx; rowY[k] = sy;
      if (px < 0 || px > W || sy >= horizon[px] - .4 || iz % stride || (ix + NX) % stride) continue;
      const hx = (at(ix < NX ? i + 1 : i) - at(ix > -NX ? i - 1 : i)) / (2 * STEP), hz = (at(iz < NZ - 1 ? i + COLS : i) - at(iz > 0 ? i - COLS : i)) / (2 * STEP);
      const lit = Math.max(0, (-hx * L[0] + L[1] - hz * L[2]) / (Math.hypot(hx, 1, hz) * lightLength));
      dotX[count] = sx; dotY[count] = sy; dotR[count] = radius * dot;
      dotBucket[count++] = Math.round(clamp(.1 + .95 * lit, 0, 1) * (SHADES - 1)) * FOGS + fog;
    }
    for (let j = 1; j < k; j++) {
      const x0 = rowX[j - 1], x1 = rowX[j], y0 = rowY[j - 1], y1 = rowY[j];
      for (let px = Math.max(0, Math.ceil(x0)); px <= Math.min(W, Math.floor(x1)); px++) {
        const sy = y0 + (y1 - y0) * (px - x0) / (x1 - x0 || 1);
        if (sy < horizon[px]) horizon[px] = sy;
      }
    }
  }
  const ground = g.createLinearGradient(0, 80, 0, H);
  ground.addColorStop(0, `rgb(${p.g0.map(Math.round)})`); ground.addColorStop(1, `rgb(${p.g1.map(Math.round)})`);
  g.fillStyle = ground; g.beginPath(); g.moveTo(0, H);
  for (let x = 0; x <= W; x++) g.lineTo(x, Math.min(H, horizon[x]));
  g.lineTo(W, H); g.fill();
  // Points that share a shade are drawn together.
  for (let shade = 0; shade < SHADES; shade++) for (let fog = 0; fog < FOGS; fog++) {
    const bucket = shade * FOGS + fog, b = shade / (SHADES - 1), t = Math.pow(b, 1.25);
    g.fillStyle = `rgba(${p.lo.map((v, i) => Math.round(v + (p.hi[i] - v) * t))},${((.16 + .84 * b) * (fog / (FOGS - 1)) * p.dim).toFixed(3)})`;
    g.beginPath();
    for (let i = 0; i < count; i++) if (dotBucket[i] === bucket) { g.moveTo(dotX[i] + dotR[i], dotY[i]); g.arc(dotX[i], dotY[i], dotR[i], 0, 7); }
    g.fill();
  }
}

// The aurora: three curtains that drift. The page blurs them.
const bands = [{ y: 150, a: 46, k: .011, p: 1.2, c: '70,255,170', len: 150, v: .00021 }, { y: 96, a: 30, k: .017, p: 4, c: '90,200,255', len: 110, v: -.00016 }, { y: 210, a: 36, k: .009, p: 2.6, c: '160,120,255', len: 90, v: .00012 }];
const jitterRandom = rng(21), jitter = bands.map(() => Array.from({ length: 140 }, () => .5 + jitterRandom() * .5));
function lights(g: CanvasRenderingContext2D, amount: number, time: number) {
  g.clearRect(0, 0, W, 560);
  if (amount < .01) return;
  bands.forEach((b, n) => {
    const len = b.len * (.35 + .65 * amount);
    for (let x = -10, j = 0; x < W + 10; x += 3, j++) {
      const drift = time * b.v, y = b.y + b.a * Math.sin(x * b.k + b.p + drift) + 14 * Math.sin(x * .05 + b.p + drift * 2.3);
      const strength = amount * (.25 + .75 * Math.abs(Math.sin(x * .021 + b.p * 2 + drift * 1.4)) * jitter[n][j]);
      const ray = g.createLinearGradient(0, y - len, 0, y + 26);
      ray.addColorStop(0, `rgba(${b.c},0)`); ray.addColorStop(.75, `rgba(${b.c},${(.72 * strength).toFixed(3)})`); ray.addColorStop(1, `rgba(${b.c},0)`);
      g.fillStyle = ray; g.fillRect(x, y - len, 3.4, len + 26);
    }
  });
}

const ease = (t: number) => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const MORPH_MS = 1100;
// How many times slower than usual a change of scene plays, for the design page: its slow
// motion, and near nothing while a phone is taken to its screen out of sight. Read when a change
// starts, so whoever provides it can change it in place.
export const LandscapePace = React.createContext({ slow: 1 });

// `leans` is for a phone, whose camera moves a little with the way it is held; a browser has no such sense.
// A page's backdrop is the picture's middle, drawn larger and blurred by this many of the
// design's points as seen on the screen: the wallet's dawn much further than the vault's night,
// which has less in it to lose. It is blurred by that much less before it is enlarged. Its
// lightness is one number: below nothing it is that share of the way to near-black, above it
// that much brighter.
const softBlur = (scene: Scene) => scene === 'wallet' ? 221 : 73, SOFT_LIGHT = -.1;
// With `soft` the picture is a page's backdrop: blurred until only its colours are left.
export function Landscape({ scene, scrub = null, mask, soft = false }: { scene: Scene; scrub?: Scrub; mask?: string; leans?: boolean; soft?: boolean }) {
  const root = useRef<HTMLDivElement>(null), land = useRef<HTMLCanvasElement>(null), sky = useRef<HTMLCanvasElement>(null);
  const blur = softBlur(scene), zoom = 1 + blur / 180, light: number = SOFT_LIGHT;
  // What is on screen now, and the change under way, kept outside React: frames do not render.
  const pace = React.useContext(LandscapePace);
  const state = useRef({ now: looks[scene], from: looks[scene], to: looks[scene], started: 0, length: 0, scrubFrom: null as Look | null, scrub: null as Scrub, scrubbed: 0, dirty: true, height: 844 });
  useEffect(() => {
    const s = state.current;
    if (scrub) {
      if (!s.scrubFrom) s.scrubFrom = s.now;
      s.scrub = scrub; s.scrubbed = scrub.t; s.length = 0; s.dirty = true;
      return;
    }
    // Let go of a drag: finish what is left of the change, or settle back, in proportion.
    const carried = s.scrub ? (s.scrub.to === scene ? 1 - s.scrubbed : s.scrubbed) : 1;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    s.scrubFrom = null; s.scrub = null;
    s.from = s.now; s.to = looks[scene]; s.started = performance.now(); s.length = still ? 1 : Math.max(260, MORPH_MS * carried) * pace.slow;
  }, [scene, scrub?.to, scrub?.t]);
  useEffect(() => {
    const host = root.current!, landContext = land.current!.getContext('2d')!, skyContext = sky.current!.getContext('2d')!;
    const layers = Array.from(host.querySelectorAll<HTMLDivElement>('[data-sky]'));
    let frame = 0, tick = 0, shown = '';
    const masked = Boolean(mask);
    const size = () => {
      if (!land.current) return;
      const width = host.clientWidth || W, k = width / W, height = Math.round((host.clientHeight || 844) / k);
      state.current.height = height; state.current.dirty = true;
      const scaled = host.firstElementChild as HTMLDivElement;
      scaled.style.transform = `scale(${k})`; scaled.style.height = `${height}px`;
      land.current!.width = W * 2; land.current!.height = height * 2; land.current!.style.height = `${height}px`;
    };
    size();
    const observer = new ResizeObserver(size); observer.observe(host);
    // Off the screen there is nothing to paint: a page of many phones only pays for those in view.
    let inView = true;
    const watcher = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      inView = entries.some(entry => entry.isIntersecting);
      if (inView) state.current.dirty = true;
    });
    watcher?.observe(host);
    const paint = (time: number) => {
      frame = requestAnimationFrame(paint);
      if (!inView) return;
      const s = state.current;
      let moving = false;
      if (s.scrub && s.scrubFrom) { if (!s.dirty) return; s.now = blend(s.scrubFrom, looks[s.scrub.to], s.scrub.t); moving = true; }
      else if (s.length) { const t = Math.min(1, (time - s.started) / s.length); s.now = blend(s.from, s.to, ease(t)); if (t === 1) s.length = 0; moving = true; }
      // At rest only the stars and the aurora move, and the stars slowly.
      const stars = s.now.stars > .01 && ++tick % 3 === 0;
      if (moving || s.dirty || stars) draw(landContext, s.now, time, s.height);
      if (moving || s.dirty || s.now.aurora > .01) lights(skyContext, s.now.aurora, time);
      const key = s.now.skies.map(v => v.toFixed(3)).join() + s.now.bg.map(Math.round).join();
      if (key !== shown) { shown = key; layers.forEach((layer, i) => { layer.style.opacity = String(s.now.skies[i]); }); if (!masked) host.style.backgroundColor = `rgb(${s.now.bg.map(Math.round)})`; }
      s.dirty = false;
    };
    frame = requestAnimationFrame(paint);
    return () => { cancelAnimationFrame(frame); observer.disconnect(); watcher?.disconnect(); };
  }, []);
  const fill: React.CSSProperties = { position: 'absolute', left: 0, top: 0, width: W, height: 560 };
  return <div ref={root} aria-hidden style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none', ...(mask ? { maskImage: mask, WebkitMaskImage: mask, zIndex: 5 } : {}) }}>
    <div style={{ position: 'absolute', left: 0, top: 0, width: W, transformOrigin: '0 0' }}>
      {/* Larger than the screen while it is blurred, so the blur's faded edges fall outside it. */}
      {/* A blur fades out towards the picture's edges, which would let the dark behind it show at
          the corners of the screen: the filter after it makes what the blur left whole again. */}
      {soft && <svg width="0" height="0" style={{ position: 'absolute' }}><filter id="anzen-soft-whole" colorInterpolationFilters="sRGB">
        <feComponentTransfer><feFuncA type="linear" slope="255"/></feComponentTransfer></filter></svg>}
      <div style={{ position: 'absolute', left: 0, top: 0, width: W, height: '100%',
        filter: soft ? `blur(${(blur / zoom).toFixed(1)}px) url(#anzen-soft-whole) saturate(1.3) brightness(${1 + Math.max(0, light)})` : 'none', transform: soft ? `scale(${zoom.toFixed(3)})` : 'none' }}>
        {skies.map((background, i) => <div key={i} data-sky style={{ ...fill, background, opacity: looks[scene].skies[i] }}/>)}
        <canvas ref={sky} width={W} height={560} style={{ ...fill, filter: 'blur(9px)', mixBlendMode: 'screen' }}/>
        <canvas ref={land} width={W * 2} height={1688} style={{ position: 'absolute', left: 0, top: 0, width: W }}/>
      </div>
      {/* And dimmed just enough for white text to read on it. */}
      {soft && light < 0 && <div style={{ position: 'absolute', left: 0, top: 0, width: W, height: '100%', background: `rgba(10,8,20,${-light})` }}/>}
    </div>
  </div>;
}

// The same picture again, laid over the screen's content and shown only in a band at the top and
// a band at the bottom (heights in points), each fading away towards the middle: what scrolls
// under the bar at the top, or under the buttons at the bottom, fades into the landscape.
export function LandscapeFade({ scene, scrub = null, top, bottom }: { scene: Scene; scrub?: Scrub; top: number; bottom: number; leans?: boolean }) {
  const under = bottom > 0 ? `transparent calc(100% - ${bottom}px), rgba(0,0,0,.62) calc(100% - ${bottom * .78}px), #000 calc(100% - ${bottom * .5}px), #000 100%` : 'transparent 100%';
  const mask = `linear-gradient(to bottom, #000 0, #000 ${top * .5}px, rgba(0,0,0,.62) ${top * .78}px, transparent ${top}px, ${under})`;
  return <Landscape scene={scene} scrub={scrub} mask={mask}/>;
}
