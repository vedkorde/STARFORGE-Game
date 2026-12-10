let W = 480;
const H = 720;

export type Phase = 'ready' | 'playing' | 'paused' | 'over';
export interface HudState {
  score: number; best: number; hp: number; lv: number; combo: number;
  boost: number; shield: number; boss: number; bossId: number; banner: boolean; phase: Phase; newBest: boolean;
}
export interface Sector { name: string; a: string; b: string; c: string; bg: string }

export const SECTORS: Sector[] = [
  { name: 'Aqua Frontier', a: '#3de8ff', b: '#4b6bff', c: '#7a3cff', bg: '#040817' },
  { name: 'Amber Drift', a: '#ffb454', b: '#ff6a3d', c: '#c2307a', bg: '#0d0709' },
  { name: 'Violet Veil', a: '#c77dff', b: '#7b4dff', c: '#ff4fa3', bg: '#080515' },
  { name: 'Emerald Reach', a: '#4dffc3', b: '#18b7a0', c: '#3a7bff', bg: '#031311' },
  { name: 'Crimson Storm', a: '#ff5a7e', b: '#ff3d3d', c: '#ffa14d', bg: '#12050a' },
  { name: 'Infinite Void', a: '#ffffff', b: '#9aa7ff', c: '#ff7ad9', bg: '#03030a' },
];
export const THRESH = [0, 500, 1200, 2400, 4000, 6000];
const DROP_COL = ['#6dffba', '#ffd36b', '#8fb4ff'];
const FOE = '#ff4fa3';
const COARSE = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
/** true = use /player-ship image if it exists (falls back to the built-in vector ship) */
const USE_IMAGE_SHIP = true;
const BOSS_ACC = ['#ff9a1f', '#3fc8ff', '#ff3d78'];

type Kind = 'rock' | 'drone' | 'dart' | 'boss';
interface Enemy { x: number; y: number; r: number; kind: Kind; hp: number; max: number; v: number; a: number; age: number; f: number; hit: number; sx: number; seed: number; step: number }
interface Shot { x: number; y: number; vx: number; vy: number }
interface Particle { x: number; y: number; vx: number; vy: number; l: number; max: number; s: number; col: string; ring?: boolean }
interface Drop { x: number; y: number; type: 0 | 1 | 2 }
interface Star { x: number; y: number; z: number; ph: number }
interface Comet { x: number; y: number; vx: number; vy: number; l: number }

const R = (a: number, b: number) => a + Math.random() * (b - a);
const C = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const hexA = (h: string, a: number) => {
  const n = parseInt(h.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};
const rng = (seed: number) => () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export class Engine {
  private g: CanvasRenderingContext2D;
  private layers: HTMLCanvasElement[] = [];
  private layerW = 0;
  private raf = 0; private last = 0; private emitT = 0; private bannerKey = -1;
  private ac?: AudioContext;
  private cleanup: Array<() => void> = [];
  private p = { x: W / 2, y: H - 150, tx: W / 2, ty: H - 150 };
  private keys = new Set<string>();
  private en: Enemy[] = []; private shots: Shot[] = []; private eb: Shot[] = [];
  private fx: Particle[] = []; private drops: Drop[] = [];
  private stars: Star[] = [];
  private img: HTMLImageElement | null = null;
  private ship: HTMLImageElement | null = null;
  private pbg: HTMLCanvasElement | null = null;
  private vig: HTMLCanvasElement | null = null;
  private vigW = 0;
  private bossSpr: HTMLCanvasElement[] = [];
  private rockSpr: HTMLCanvasElement[] = [];
  private bossDelay = 0;
  private bossCount = 0;
  private nextBossScore = 500;
  private trailT = 0;
  private comet: Comet | null = null; private cometT = 6;
  phase: Phase = 'ready';
  sound = false;
  private score = 0; private best = 0; private hp = 100; private lv = 0; private prevLv = 0; private fade = 1;
  private streak = 0; private comboT = 0; private t = 0; private bgT = 0;
  private spawn = 0; private fire = 0; private boost = 0; private shield = 0; private inv = 0;
  private shake = 0; private flash = 0; private flashCol = '#ffffff'; private banner = 0;
  private newBest = false;

  constructor(private cv: HTMLCanvasElement, private onHud: (h: HudState) => void) {
    this.g = cv.getContext('2d')!;
    // Mobile: stop the browser from scrolling / zooming / selecting while dragging on the canvas
    cv.style.touchAction = 'none';
    cv.style.userSelect = 'none';
    (cv.style as CSSStyleDeclaration & { webkitUserSelect?: string; webkitTapHighlightColor?: string }).webkitUserSelect = 'none';
    (cv.style as CSSStyleDeclaration & { webkitTapHighlightColor?: string }).webkitTapHighlightColor = 'transparent';
    this.resize();
    this.loadBg(['/nebula-bg.webp']);
    if (USE_IMAGE_SHIP) this.loadShip(['/player-ship.webp', '/player-ship.png']);
    this.bind();
    const rs = () => this.resize();
    window.addEventListener('resize', rs); this.cleanup.push(() => window.removeEventListener('resize', rs));
    window.addEventListener('orientationchange', rs); this.cleanup.push(() => window.removeEventListener('orientationchange', rs));
    const vv = window.visualViewport;
    if (vv) { vv.addEventListener('resize', rs); this.cleanup.push(() => vv.removeEventListener('resize', rs)); }
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(rs); ro.observe(cv); this.cleanup.push(() => ro.disconnect());
    }
    this.raf = requestAnimationFrame(this.loop);
    this.emit(true);
  }

  /** Phones / narrow portrait screens get lighter effects for smooth FPS */
  private get lite() { return W < 640 || COARSE; }
  private get bulletCap() { return this.lite ? Math.min(76, 42 + this.bossCount * 4) : Math.min(120, 65 + this.bossCount * 6); }

  private loadShip(paths: string[]) {
    const [src, ...rest] = paths;
    if (!src) return;
    const img = new Image();
    img.onload = () => { if (img.naturalWidth > 0) this.ship = img; else this.loadShip(rest); };
    img.onerror = () => this.loadShip(rest);
    img.src = src;
  }

  private loadBg(srcs: string[]) {
    const [src, ...rest] = srcs; if (!src) return;
    const i = new Image(); i.onload = () => { this.img = i; this.buildPortrait(); }; i.onerror = () => this.loadBg(rest); i.src = src;
  }

  private resize() {
    const box = this.cv.getBoundingClientRect();
    const aw = Math.max(1, Math.round(box.width || window.innerWidth));
    const ah = Math.max(1, Math.round(box.height || window.innerHeight));
    const dpr = Math.min(this.lite ? 1.5 : 2, window.devicePixelRatio || 1), old = W;
    W = Math.round(C((H * aw) / ah, 300, 1400));
    const cw = Math.round(aw * dpr), ch = Math.round(ah * dpr);
    if (this.cv.width !== cw || this.cv.height !== ch) { this.cv.width = cw; this.cv.height = ch; }
    this.g.setTransform((dpr * aw) / W, 0, 0, (dpr * ah) / H, 0, 0);
    const k = W / old;
    if (k !== 1) {
      this.p.x *= k; this.p.tx *= k;
      for (const l of [this.en, this.shots, this.eb, this.fx, this.drops, this.stars] as { x: number }[][]) for (const o of l) o.x *= k;
    }
    const want = Math.round(W * (this.lite ? 0.24 : 0.32));
    while (this.stars.length < want) this.stars.push({ x: R(0, W), y: R(0, H), z: R(0.25, 1), ph: R(0, 6.28) });
    this.stars.length = want;
    // Rebuilding nebula layers is expensive: only do it when the logical width really changed
    if (!this.layers.length || Math.abs(W - this.layerW) > 2) {
      this.layers = SECTORS.map((sec, i) => this.nebula(sec, 11 + i * 7));
      this.layerW = W;
      this.buildPortrait();
    }
  }

  private buildPortrait() {
    const img = this.img; this.pbg = null;
    if (!img || W / H >= 0.9) return;
    // one single image, scaled to COVER the whole portrait screen (centre crop) - no seams, no bands
    const k = this.lite ? 1.5 : 2, cw = Math.round(W * k), ch = Math.round(H * k);
    const c = document.createElement('canvas'); c.width = cw; c.height = ch;
    const g = c.getContext('2d')!, aspect = cw / ch;
    let sh = img.height, sw = sh * aspect;
    if (sw > img.width) { sw = img.width; sh = sw / aspect; }
    const sx = (img.width - sw) * 0.5, sy = (img.height - sh) * 0.5;
    g.fillStyle = '#021412'; g.fillRect(0, 0, cw, ch);
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);
    this.pbg = c;
  }

  destroy() { cancelAnimationFrame(this.raf); this.cleanup.forEach((f) => f()); }

  start(from = 0) {
    this.score = from; let l0 = 0; THRESH.forEach((t, i) => { if (from >= t) l0 = i; });
    this.lv = this.prevLv = l0; this.bossDelay = 8; this.bossCount = 0; this.nextBossScore = l0 > 0 ? from : 500; this.trailT = 0; this.fade = 1; this.streak = 0; this.comboT = 0; this.hp = 100;
    this.boost = this.shield = this.inv = 0; this.spawn = 0.6; this.fire = 0; this.banner = 3; this.comet = null;
    this.newBest = false; this.shake = 0; this.flash = 0;
    this.en = []; this.shots = []; this.eb = []; this.drops = []; this.fx = [];
    this.p = { x: W / 2, y: H - 150, tx: W / 2, ty: H - 150 };
    this.keys.clear(); this.phase = 'playing'; this.tone(440, 0.15, 'triangle'); this.emit(true);
  }
  togglePause() {
    if (this.phase === 'playing') { this.phase = 'paused'; this.keys.clear(); }
    else if (this.phase === 'paused') this.phase = 'playing';
    this.emit(true);
  }
  setBest(n: number) { this.best = Math.max(0, n); this.newBest = false; this.emit(true); }
  toMenu() { this.phase = 'ready'; this.emit(true); }
  setSound(on: boolean) { this.sound = on; this.tone(600, 0.1); }

  private get combo() { return Math.min(8, 1 + Math.floor(this.streak / 4)); }

  private emit(force = false) {
    if (this.score > this.best) { this.best = this.score; this.newBest = true; }
    const boss = this.en.find((e) => e.kind === 'boss');
    this.onHud({
      score: this.score, best: this.best, hp: Math.round(this.hp), lv: this.lv, combo: this.combo,
      boost: Math.ceil(this.boost), shield: Math.ceil(this.shield), boss: boss ? boss.hp / boss.max : -1, bossId: boss ? boss.seed : -1,
      banner: this.banner > 0 && this.phase === 'playing', phase: this.phase, newBest: this.newBest && this.score > 0,
    });
    void force;
  }

  private bind() {
    const on = <K extends keyof WindowEventMap>(t: Window, e: K, f: (ev: WindowEventMap[K]) => void) => {
      t.addEventListener(e, f as EventListener); this.cleanup.push(() => t.removeEventListener(e, f as EventListener));
    };
    const norm = (k: string) => (k.length === 1 ? k.toLowerCase() : k);
    const move = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'w', 'a', 's', 'd'];
    on(window, 'keydown', (e) => {
      if ((e.target as HTMLElement | null)?.closest?.('input,textarea')) return;
      const k = norm(e.key);
      if (move.includes(k)) { e.preventDefault(); this.keys.add(k); }
      else if ((k === 'Escape' || k === 'p') && !e.repeat) this.togglePause();
      else if ((k === 'Enter' || k === ' ') && this.phase === 'over' && !(e.target as HTMLElement | null)?.closest?.('button')) { e.preventDefault(); this.start(); }
    });
    on(window, 'keyup', (e) => this.keys.delete(norm(e.key)));
    on(window, 'blur', () => this.keys.clear());
    const vis = () => { if (document.hidden && this.phase === 'playing') this.togglePause(); };
    document.addEventListener('visibilitychange', vis); this.cleanup.push(() => document.removeEventListener('visibilitychange', vis));
    on(window, 'pagehide', () => { if (this.phase === 'playing') this.togglePause(); });

    const cv = this.cv;
    const point = (e: PointerEvent) => {
      const b = cv.getBoundingClientRect();
      this.p.tx = C(((e.clientX - b.left) / b.width) * W, Math.min(62, W * 0.2), W - Math.min(62, W * 0.2));
      // On touch screens the ship floats above the finger so it stays visible
      this.p.ty = C(((e.clientY - b.top) / b.height) * H - (e.pointerType === 'touch' ? 80 : 0), 125, H - 65);
    };
    const down = (e: PointerEvent) => {
      if (this.phase !== 'playing') return;
      try { cv.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      e.preventDefault(); point(e);
      // Unlock audio on first touch (required by iOS / Android browsers)
      if (this.sound && this.ac && this.ac.state === 'suspended') void this.ac.resume();
    };
    const mv = (e: PointerEvent) => {
      if (this.phase === 'playing' && (e.pointerType === 'mouse' || cv.hasPointerCapture(e.pointerId))) { e.preventDefault(); point(e); }
    };
    const up = (e: PointerEvent) => { try { cv.releasePointerCapture(e.pointerId); } catch { /* ignore */ } };
    const ctx = (e: Event) => e.preventDefault();
    cv.addEventListener('pointerdown', down); cv.addEventListener('pointermove', mv);
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('contextmenu', ctx);
    this.cleanup.push(() => {
      cv.removeEventListener('pointerdown', down); cv.removeEventListener('pointermove', mv);
      cv.removeEventListener('pointerup', up); cv.removeEventListener('pointercancel', up);
      cv.removeEventListener('contextmenu', ctx);
    });
  }

  private tone(f: number, dur = 0.12, type: OscillatorType = 'sine', vol = 0.035) {
    if (!this.sound) return;
    try {
      const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ac = this.ac || new Ctor();
      if (this.ac.state === 'suspended') void this.ac.resume();
      const o = this.ac.createOscillator(), v = this.ac.createGain(), n = this.ac.currentTime;
      o.type = type; o.frequency.setValueAtTime(f, n); o.frequency.exponentialRampToValueAtTime(f * 0.6, n + dur);
      v.gain.setValueAtTime(vol, n); v.gain.exponentialRampToValueAtTime(0.001, n + dur);
      o.connect(v); v.connect(this.ac.destination); o.start(); o.stop(n + dur + 0.02);
    } catch { /* audio unavailable */ }
  }

  private burst(x: number, y: number, cols: string[], n: number, speed = 190) {
    const cap = this.lite ? 120 : 180;
    if (this.lite) n = Math.ceil(n * 0.7);
    for (let i = 0; i < n && this.fx.length < cap; i++) {
      const a = R(0, 6.283), v = R(speed * 0.15, speed), l = R(0.3, 0.9);
      this.fx.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, l, max: l, s: R(1.2, 3.2), col: cols[i % cols.length] });
    }
  }
  private ring(x: number, y: number, col: string, size: number) {
    this.fx.push({ x, y, vx: 0, vy: 0, l: 0.5, max: 0.5, s: size, col, ring: true });
  }
  private explode(x: number, y: number, big = false) {
    const s = SECTORS[this.lv];
    this.burst(x, y, [s.a, FOE, '#ffffff', '#ffd36b'], big ? 44 : 14, big ? 320 : 200);
    this.ring(x, y, s.a, big ? 150 : 52);
    if (big) this.ring(x, y, FOE, 100);
    this.shake = Math.max(this.shake, big ? 0.7 : 0.14);
  }

  private makeEnemy(kind: Kind) {
    const lv = this.lv, p = this.p;
    const base = { kind, a: 0, age: 0, f: R(1.2, 2.6), hit: 0, sx: 0, seed: R(0, 100), step: 0 };
    if (kind === 'boss') {
      const hp = 40 + lv * 20 + Math.min(180, this.bossCount * 9);
      this.bossCount++;
      this.en.push({ ...base, seed: (this.bossCount - 1) % 3, x: W / 2, y: 65, r: 52, hp, max: hp, v: 0, f: 1.5 });
    } else if (kind === 'rock') {
      const r = R(16, 29), hp = 2 + Math.floor(r / 13) + Math.floor(lv / 2), x = R(r, W - r);
      this.en.push({ ...base, x, y: -r - 10, r, hp, max: hp, v: R(55, 100) + lv * 12, sx: R(-28, 28) });
    } else if (kind === 'drone') {
      const hp = 3 + Math.floor(lv / 2), x = R(30, W - 30);
      this.en.push({ ...base, x, y: -30, r: 19, hp, max: hp, v: R(60, 90) + lv * 8 });
    } else {
      const x = R(30, W - 30);
      this.en.push({ ...base, x, y: -30, r: 14, hp: 2, max: 2, v: 190 + lv * 14, sx: (p.x - x) * 0.4 });
    }
  }

  private inside(e: Enemy, x: number, y: number, pad: number) {
    if (e.kind === 'boss') { const dx = (x - e.x) / (92 + pad), dy = (y - e.y) / (48 + pad); return dx * dx + dy * dy < 1; }
    return Math.hypot(x - e.x, y - e.y) < e.r + pad;
  }

  private hurt(n: number) {
    if (this.inv > 0 || this.phase !== 'playing') return;
    if (this.shield > 0) { this.ring(this.p.x, this.p.y, '#8fb4ff', 70); this.tone(300, 0.1, 'triangle'); return; }
    this.hp = Math.max(0, this.hp - n); this.inv = 1.1; this.streak = 0; this.comboT = 0;
    this.shake = 0.5; this.flash = 0.35; this.flashCol = '#ff3d5a';
    this.burst(this.p.x, this.p.y, ['#ff5a7e', '#ffd36b', '#ffffff'], 14); this.tone(90, 0.25, 'sawtooth', 0.05);
    if (this.hp <= 0) {
      this.phase = 'over'; this.explode(this.p.x, this.p.y, true);
      this.tone(60, 0.6, 'sawtooth', 0.06);
      try { navigator.vibrate?.(120); } catch { /* ignore */ }
    }
    this.emit(true);
  }

  private bossAttack(e: Enemy) {
    const lv = Math.max(1, this.lv), p = this.p, enr = e.hp < e.max * 0.5 ? 0.82 : 1, sp = 150 + lv * 14 + Math.min(35, this.bossCount * 3), by = e.y + 70, A = Math.PI / 2;
    const fire = (x: number, a: number, v = sp) => { if (this.eb.length < this.bulletCap) this.eb.push({ x, y: by, vx: Math.cos(a) * v, vy: Math.sin(a) * v }); };
    const aim = (x: number) => Math.atan2(p.y - by, p.x - x);
    e.step++;
    if (lv === 1) {
      for (let q = -1; q <= 1; q++) fire(e.x, A + q * 0.3);
      e.f = 1.9 * enr;
    } else if (lv === 2) {
      if (e.step % 2) for (let q = -2; q <= 2; q++) fire(e.x, A + q * 0.26);
      else for (const wx of [-70, 70]) { const a = aim(e.x + wx); fire(e.x + wx, a - 0.08); fire(e.x + wx, a + 0.08); }
      e.f = 1.6 * enr;
    } else if (lv === 3) {
      const a = A + Math.sin(e.step * 0.45) * 0.95;
      fire(e.x + (e.step % 2 ? -50 : 50), a);
      if (e.step % 12 === 0) for (let q = -1; q <= 1; q++) fire(e.x, aim(e.x) + q * 0.15, sp + 20);
      e.f = 0.2 * enr;
    } else if (lv === 4) {
      if (e.step % 7 === 0) for (let q = 0; q < 14; q++) fire(e.x, (q / 14) * 6.283, sp * 0.8);
      else for (const wx of [-70, 70]) fire(e.x + wx, aim(e.x + wx), sp + 20);
      e.f = (e.step % 7 === 0 ? 0.9 : 0.55) * enr;
    } else {
      if (e.step % 14 === 0) {
        const cells = Math.floor(W / 34), gap = Math.floor(R(2, cells - 2));
        for (let k = 0; k < cells; k++) if (Math.abs(k - gap) > 1) fire(k * 34 + 17, A, 135);
        e.f = 1.4;
      } else if (e.step % 5 === 0) {
        for (let q = -2; q <= 2; q++) fire(e.x, aim(e.x) + q * 0.18, sp + 25);
        e.f = 0.5 * enr;
      } else {
        const a = A + Math.sin(e.step * 0.4) * 1.0; fire(e.x - 55, a); fire(e.x + 55, A - (a - A));
        e.f = 0.24 * enr;
      }
    }
    if (this.bossCount > 1 && e.step % 3 === 0) {
      const extra = Math.min(6, this.bossCount - 1);
      for (let j = 0; j < extra; j++) fire(e.x, A + (j - (extra - 1) / 2) * 0.32, sp * 0.85);
    }
    e.f = Math.max(0.22, e.f * Math.max(0.8, 1 - this.bossCount * 0.015));
    this.tone(150, 0.12, 'square', 0.015);
  }

  private kill(e: Enemy) {
    const base = { rock: 40, drone: 70, dart: 60, boss: 600 }[e.kind];
    this.score += base * this.combo; this.streak++; this.comboT = 3;
    if (e.kind === 'boss') {
      this.bossDelay = 6.5;
      this.nextBossScore = Math.min(this.score + 450 + this.lv * 100, THRESH.find(t => t > this.score) ?? Infinity);
    }
    this.explode(e.x, e.y, e.kind === 'boss'); this.tone(e.kind === 'boss' ? 90 : 210, e.kind === 'boss' ? 0.5 : 0.16, 'sawtooth');
    const n = e.kind === 'boss' ? 2 : Math.random() < 0.2 ? 1 : 0;
    for (let i = 0; i < n; i++) this.drops.push({ x: e.x + i * 24 - 12, y: e.y, type: Math.floor(R(0, 3)) as 0 | 1 | 2 });
  }

  private update(d: number) {
    const p = this.p, s = SECTORS[this.lv];
    this.t += d; this.inv = Math.max(0, this.inv - d); this.shield = Math.max(0, this.shield - d);
    this.boost = Math.max(0, this.boost - d); this.banner = Math.max(0, this.banner - d);
    this.flash = Math.max(0, this.flash - d); this.shake = Math.max(0, this.shake - d * 1.6);
    if (this.comboT > 0 && (this.comboT -= d) <= 0) this.streak = 0;

    const kx = +(this.keys.has('ArrowRight') || this.keys.has('d')) - +(this.keys.has('ArrowLeft') || this.keys.has('a'));
    const ky = +(this.keys.has('ArrowDown') || this.keys.has('s')) - +(this.keys.has('ArrowUp') || this.keys.has('w'));
    p.tx = C(p.tx + kx * 340 * d, Math.min(62, W * 0.2), W - Math.min(62, W * 0.2)); p.ty = C(p.ty + ky * 340 * d, 125, H - 65);
    const k = 1 - Math.exp(-16 * d);
    p.x += (p.tx - p.x) * k; p.y += (p.ty - p.y) * k;

    this.trailT -= d;
    if (this.trailT <= 0 && this.fx.length < (this.lite ? 100 : 150)) {
      this.trailT = this.lite ? 0.07 : 0.045;
      for (const m of [-1, 1]) this.fx.push({ x: p.x + m * 22, y: p.y + 44, vx: R(-10, 10), vy: R(110, 180), l: 0.25, max: 0.25, s: R(1.2, 2.5), col: m > 0 ? '#ffb454' : '#ff6a4d' });
    }

    let l = 0; THRESH.forEach((t, i) => { if (this.score >= t) l = i; });
    if (l !== this.lv) {
      this.prevLv = this.lv; this.lv = l; this.fade = 0; this.banner = 3.2;
      this.flash = 0.45; this.flashCol = SECTORS[l].a; this.ring(p.x, p.y, SECTORS[l].a, 340); this.tone(740, 0.35, 'triangle', 0.045);
    }
    if (!this.en.some(e => e.kind === 'boss')) {
      this.bossDelay = Math.max(0, this.bossDelay - d);
      if (this.bossDelay <= 0 || (this.bossCount > 0 && this.bossDelay <= 4.5 && this.score >= this.nextBossScore)) {
        this.makeEnemy('boss');
      }
    }

    const bossUp = this.en.some((e) => e.kind === 'boss');
    this.spawn -= d;
    if (this.spawn <= 0 && this.en.length < 22) {
      const roll = Math.random();
      this.makeEnemy(roll < 0.5 ? 'rock' : roll < 0.8 || this.lv === 0 ? 'drone' : 'dart');
      this.spawn = Math.max(0.3, 0.9 - this.lv * 0.08) * (bossUp ? 1.8 : 1);
    }

    this.fire -= d;
    if (this.fire <= 0) {
      this.fire = this.boost > 0 ? 0.12 : 0.2;
      for (const vx of this.boost > 0 ? [-110, 0, 110] : [0]) if (this.shots.length < 90) this.shots.push({ x: p.x + vx * 0.08, y: p.y - 28, vx, vy: -620 });
      this.tone(880, 0.05, 'square', 0.008);
    }

    for (let i = this.shots.length - 1; i >= 0; i--) {
      const b = this.shots[i]; b.y += b.vy * d; b.x += b.vx * d;
      if (b.y < -20 || b.x < -10 || b.x > W + 10) { this.shots.splice(i, 1); continue; }
      for (let j = this.en.length - 1; j >= 0; j--) {
        const e = this.en[j];
        if (this.inside(e, b.x, b.y, 5)) {
          this.shots.splice(i, 1); e.hp--; e.hit = 0.09; this.burst(b.x, b.y, [s.a, '#ffffff'], 5, 120);
          if (e.hp <= 0) { this.kill(e); this.en.splice(j, 1); }
          break;
        }
      }
    }

    for (let i = this.en.length - 1; i >= 0; i--) {
      const e = this.en[i]; e.age += d; e.hit = Math.max(0, e.hit - d); e.f -= d;
      if (e.kind === 'rock') { e.y += e.v * d; e.x += e.sx * d; e.a += d * (e.sx >= 0 ? 0.8 : -0.8); }
      else if (e.kind === 'drone') {
        e.y += e.v * d; e.x = C(e.x + Math.sin(e.age * 2 + e.seed) * 70 * d, e.r, W - e.r);
        if (e.f < 0 && e.y > 20 && e.y < H - 260 && this.eb.length < this.bulletCap) {
          e.f = R(2.6, 4) * (this.lv >= 1 ? 0.8 : 1) * (this.lv >= 3 ? 0.8 : 1);
          const ang = this.lv >= 2 ? C(Math.atan2(p.y - e.y, p.x - e.x), Math.PI * 0.3, Math.PI * 0.7) : Math.PI / 2, v = 165 + this.lv * 14;
          for (const o of this.lv >= 4 ? [-0.14, 0.14] : [0]) this.eb.push({ x: e.x, y: e.y + 20, vx: Math.cos(ang + o) * v, vy: Math.sin(ang + o) * v });
        }
      } else if (e.kind === 'dart') { e.y += e.v * d; e.x += e.sx * d; }
      else {
        e.y = Math.min(185, e.y + 125 * d); e.x = W / 2 + Math.sin(e.age * (0.7 + Math.min(0.25, this.bossCount * 0.025))) * Math.max(20, Math.min(150, (W - 200) / 2));
        if (e.f < 0 && e.y >= 150) this.bossAttack(e);
      }
      if (this.inside(e, p.x, p.y, 12)) { this.hurt(e.kind === 'boss' ? 22 : 18); if (e.kind !== 'boss' && this.phase !== 'ready') { this.explode(e.x, e.y); this.en.splice(i, 1); } }
      else if (e.y > H + 80 || e.x < -80 || e.x > W + 80) this.en.splice(i, 1);
    }

    for (let i = this.eb.length - 1; i >= 0; i--) {
      const b = this.eb[i]; b.x += b.vx * d; b.y += b.vy * d;
      if (dist(b, p) < 16) { this.eb.splice(i, 1); this.hurt(10); }
      else if (b.y > H + 20 || b.y < -30 || b.x < -20 || b.x > W + 20) this.eb.splice(i, 1);
    }

    for (let i = this.drops.length - 1; i >= 0; i--) {
      const a = this.drops[i]; a.y += 70 * d;
      if (dist(a, p) < 38) {
        if (a.type === 0) this.hp = Math.min(100, this.hp + 30);
        if (a.type === 1) this.boost = 10;
        if (a.type === 2) this.shield = 8;
        this.score += 50; this.ring(a.x, a.y, DROP_COL[a.type], 80); this.burst(a.x, a.y, [DROP_COL[a.type], '#ffffff'], 14, 140);
        this.tone(660, 0.12, 'triangle'); this.drops.splice(i, 1);
      } else if (a.y > H + 20) this.drops.splice(i, 1);
    }

    this.emitT -= d;
    if (this.emitT <= 0) { this.emitT = 0.1; this.emit(); }
  }

  private loop = (n: number) => {
    const d = Math.min(0.033, (n - (this.last || n)) / 1000); this.last = n;
    if (this.phase !== 'paused') {
      this.bgT += d; this.fade = Math.min(1, this.fade + d * 0.8);
      for (const s of this.stars) { s.y += s.z * 70 * d; if (s.y > H) { s.y = -4; s.x = R(0, W); } }
      this.cometT -= d;
      if (this.cometT <= 0 && !this.comet) { this.comet = { x: R(100, W), y: -20, vx: R(-260, -160), vy: R(300, 380), l: 1.6 }; this.cometT = R(7, 14); }
      if (this.comet) { this.comet.x += this.comet.vx * d; this.comet.y += this.comet.vy * d; if ((this.comet.l -= d) <= 0) this.comet = null; }
      for (let i = this.fx.length - 1; i >= 0; i--) {
        const f = this.fx[i]; f.x += f.vx * d; f.y += f.vy * d; f.vx *= 1 - d * 1.5; f.vy *= 1 - d * 1.5; if ((f.l -= d) <= 0) this.fx.splice(i, 1);
      }
      if (this.phase === 'playing') this.update(d);
      else { this.shake = Math.max(0, this.shake - d * 1.6); this.flash = Math.max(0, this.flash - d); this.t += d; }
      if (this.bannerKey !== this.lv) this.bannerKey = this.lv;
    }
    this.draw();
    this.raf = requestAnimationFrame(this.loop);
  };

  private nebula(s: Sector, seed: number) {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d')!, r = rng(seed);
    g.fillStyle = s.bg; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 10; i++) {
      const x = r() * W, y = r() * H, rad = 120 + r() * 200, col = [s.a, s.b, s.c][i % 3], al = 0.14 + r() * 0.15;
      for (const oy of [-H, 0, H]) {
        const q = g.createRadialGradient(x, y + oy, 0, x, y + oy, rad);
        q.addColorStop(0, hexA(col, al)); q.addColorStop(0.55, hexA(col, al * 0.35)); q.addColorStop(1, hexA(col, 0));
        g.fillStyle = q; g.fillRect(x - rad, y + oy - rad, rad * 2, rad * 2);
      }
    }
    for (let i = 0; i < 260; i++) { g.fillStyle = hexA('#ffffff', r() * 0.22); g.fillRect(r() * W, r() * H, 1, 1); }
    return c;
  }

  private glowSpr = new Map<string, HTMLCanvasElement>();
  private glow(x: number, y: number, r: number, col: string, a = 0.5) {
    const g = this.g;
    let spr = this.glowSpr.get(col);
    if (!spr) {
      spr = document.createElement('canvas'); spr.width = spr.height = 64;
      const c = spr.getContext('2d')!, q = c.createRadialGradient(32, 32, 0, 32, 32, 32);
      q.addColorStop(0, hexA(col, 1)); q.addColorStop(1, hexA(col, 0));
      c.fillStyle = q; c.fillRect(0, 0, 64, 64);
      this.glowSpr.set(col, spr);
    }
    const pa = g.globalAlpha; g.globalAlpha = pa * a;
    g.drawImage(spr, x - r, y - r, r * 2, r * 2);
    g.globalAlpha = pa;
  }
  private poly(pts: number[][], fill: string | CanvasGradient, stroke?: string, lw = 1.2) {
    const g = this.g; g.beginPath();
    pts.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]))); g.closePath();
    g.fillStyle = fill; g.fill();
    if (stroke) { g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); }
  }

  private drawBg() {
    const g = this.g, s = SECTORS[this.lv], off = (this.bgT * 16) % H, img = this.img;
    if (img) {
      if (this.pbg) {
        const z = 1.06;
        g.drawImage(this.pbg, (W - W * z) / 2 + Math.sin(this.bgT * 0.1) * W * 0.02, (H - H * z) / 2 + Math.sin(this.bgT * 0.07) * H * 0.012, W * z, H * z);
      } else {
        const sc = Math.max(W / img.width, H / img.height) * 1.18, dw = img.width * sc, dh = img.height * sc;
        g.drawImage(img, (W - dw) / 2 + Math.sin(this.bgT * 0.05) * (dw - W) * 0.4, (H - dh) / 2 + Math.sin(this.bgT * 0.035 + 1) * (dh - H) * 0.4, dw, dh);
      }
      g.fillStyle = hexA(s.bg, 0.22); g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'lighter';
      for (const [li, al] of [[this.prevLv, 0.3 * (1 - this.fade)], [this.lv, 0.3 * this.fade]] as [number, number][]) {
        if (al <= 0) continue; g.globalAlpha = al; g.drawImage(this.layers[li], 0, off - H, W, H); g.drawImage(this.layers[li], 0, off, W, H);
      }
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    } else {
      if (this.fade < 1) { g.drawImage(this.layers[this.prevLv], 0, off - H); g.drawImage(this.layers[this.prevLv], 0, off); }
      g.globalAlpha = this.fade; g.drawImage(this.layers[this.lv], 0, off - H); g.drawImage(this.layers[this.lv], 0, off); g.globalAlpha = 1;
      const r = 78, x = W * 0.75 + Math.sin(this.bgT * 0.05) * 20, y = ((this.bgT * 7) % (H + 360)) - 180;
      g.save(); g.translate(x, y); g.rotate(-0.35);
      this.glow(0, 0, r * 1.8, s.a, 0.16);
      g.strokeStyle = hexA(s.a, 0.3); g.lineWidth = 8; g.beginPath(); g.ellipse(0, 0, r * 1.7, r * 0.34, 0, Math.PI, Math.PI * 2); g.stroke();
      const q = g.createRadialGradient(-r * 0.4, -r * 0.45, r * 0.1, 0, 0, r);
      q.addColorStop(0, hexA(s.a, 0.95)); q.addColorStop(0.45, hexA(s.b, 0.75)); q.addColorStop(1, hexA(s.bg, 1));
      g.fillStyle = q; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill();
      g.save(); g.clip();
      for (let i = 0; i < 7; i++) { g.fillStyle = hexA(s.c, 0.07 + 0.05 * (i % 2)); g.fillRect(-r, -r + i * r * 0.3 + Math.sin(i + this.bgT * 0.2) * 4, r * 2, r * 0.13); }
      g.restore();
      g.strokeStyle = hexA(s.a, 0.5); g.lineWidth = 8; g.beginPath(); g.ellipse(0, 0, r * 1.7, r * 0.34, 0, 0, Math.PI); g.stroke();
      g.restore();
    }
    g.globalCompositeOperation = 'lighter';
    for (const st of this.stars) {
      const tw = 0.55 + 0.45 * Math.sin(this.bgT * 2 + st.ph);
      g.fillStyle = hexA(st.z > 0.7 ? '#ffffff' : s.b, 0.35 + 0.65 * st.z * tw);
      g.fillRect(st.x, st.y, st.z * 1.6, st.z * (2 + st.z * 5));
    }
    if (this.comet) {
      const c = this.comet, n = Math.hypot(c.vx, c.vy), tx = c.x - (c.vx / n) * 90, ty = c.y - (c.vy / n) * 90;
      const lg = g.createLinearGradient(c.x, c.y, tx, ty); lg.addColorStop(0, hexA('#ffffff', 0.9)); lg.addColorStop(1, hexA(s.a, 0));
      g.strokeStyle = lg; g.lineWidth = 2; g.beginPath(); g.moveTo(c.x, c.y); g.lineTo(tx, ty); g.stroke();
    }
    g.globalCompositeOperation = 'source-over';
  }

  private drawPlayer(x: number, y: number) {
    if (USE_IMAGE_SHIP && this.ship) { this.drawShip(x, y, this.ship); return; }
    this.drawJet(x, y);
  }

  private drawShip(x: number, y: number, img: HTMLImageElement) {
    const g = this.g, tilt = C((this.p.tx - this.p.x) / 60, -1, 1), sw = Math.min(148, W * 0.4), sh = (sw * img.height) / img.width * 0.86;
    g.save(); g.translate(x, y); g.rotate(tilt * 0.12);
    g.globalCompositeOperation = 'lighter';
    const fl = 36 + Math.sin(this.t * 22) * 5 + (this.boost > 0 ? 12 : 0);
    for (const nx of [-21, 21]) {
      const q = g.createLinearGradient(0, sh * 0.34, 0, sh * 0.34 + fl);
      q.addColorStop(0, hexA('#ffffff', 1)); q.addColorStop(0.2, hexA('#ffd9a0', 0.9)); q.addColorStop(0.55, hexA('#ff5a3a', 0.6)); q.addColorStop(1, hexA('#ff3d4d', 0));
      this.poly([[nx - 5, sh * 0.34], [nx, sh * 0.34 + fl], [nx + 5, sh * 0.34]], q);
      this.glow(nx, sh * 0.38, 16, '#ff8a4a', 0.8);
    }
    this.glow(0, 4, 74, '#ff3d4d', 0.16);
    this.glow(0, -6, 64, SECTORS[this.lv].a, 0.12);
    g.globalCompositeOperation = 'source-over';
    if (!this.lite) { g.shadowColor = 'rgba(255,60,80,.45)'; g.shadowBlur = 8; }
    g.drawImage(img, -sw / 2, -sh / 2, sw, sh);
    g.shadowBlur = 0;
    g.globalCompositeOperation = 'lighter';
    const blink = 0.5 + 0.5 * Math.sin(this.t * 6);
    this.glow(0, -11, 24, '#ff3b4d', 0.3 + 0.2 * blink);
    for (const m of [-1, 1]) this.glow(m * 23, -16, 11, '#ff4d5e', 0.4 + 0.5 * blink);
    g.restore();
  }

  private drawJet(x: number, y: number) {
    const g = this.g, s = SECTORS[this.lv], tilt = C((this.p.tx - this.p.x) / 60, -1, 1);
    g.save(); g.translate(x, y); g.rotate(tilt * 0.14); g.scale(1.3, 1.3);
    g.globalCompositeOperation = 'lighter';
    const fl = 32 + Math.sin(this.t * 70) * 6 + (this.boost > 0 ? 10 : 0);
    for (const nx of [-7, 7]) {
      const q = g.createLinearGradient(0, 28, 0, 28 + fl); q.addColorStop(0, hexA('#ffffff', 1)); q.addColorStop(0.25, hexA('#9fe8ff', 0.9)); q.addColorStop(0.6, hexA(s.a, 0.55)); q.addColorStop(1, hexA(s.a, 0));
      this.poly([[nx - 4, 28], [nx, 28 + fl], [nx + 4, 28]], q);
      this.glow(nx, 30, 15, '#bff3ff', 0.75);
    }
    this.glow(0, 34, 50, s.a, 0.38);
    g.globalCompositeOperation = 'source-over';
    for (const m of [-1, 1]) {
      const fin = g.createLinearGradient(m * 8, 12, m * 22, 32); fin.addColorStop(0, '#9aa6cc'); fin.addColorStop(1, '#2a3354');
      this.poly([[m * 9, 12], [m * 23, 31], [m * 18, 33], [m * 8, 27]], fin, 'rgba(10,14,35,.7)', 0.8);
      const wg = g.createLinearGradient(m * 6, -6, m * 40, 30); wg.addColorStop(0, '#f0f4ff'); wg.addColorStop(0.45, '#7f8cb8'); wg.addColorStop(1, '#232b4d');
      this.poly([[m * 7, -8], [m * 42, 27], [m * 40, 35], [m * 26, 32], [m * 8, 21]], wg, 'rgba(10,14,35,.75)', 1);
      g.strokeStyle = hexA(s.a, 0.95); g.lineWidth = 1.8; g.beginPath(); g.moveTo(m * 9, -4); g.lineTo(m * 40, 26); g.stroke();
      g.strokeStyle = 'rgba(8,12,30,.45)'; g.lineWidth = 0.8; g.beginPath(); g.moveTo(m * 12, 6); g.lineTo(m * 34, 30); g.moveTo(m * 20, -2); g.lineTo(m * 36, 20); g.stroke();
      g.fillStyle = '#ffd36b'; g.fillRect(m * 28 - 1.5, 14, 3, 11);
      // small wing-root armour plate (light touch-up)
      this.poly([[m * 8, 2], [m * 20, 14], [m * 17, 22], [m * 8, 16]], '#39426a', hexA(s.a, 0.7), 0.8);
    }
    const bg = g.createLinearGradient(-11, 0, 11, 0); bg.addColorStop(0, '#2d3556'); bg.addColorStop(0.3, '#aab6da'); bg.addColorStop(0.55, '#f6f9ff'); bg.addColorStop(1, '#4a5578');
    this.poly([[0, -48], [4, -34], [8, -9], [10, 14], [7, 29], [0, 31], [-7, 29], [-10, 14], [-8, -9], [-4, -34]], bg, 'rgba(10,14,35,.8)', 1);
    for (const m of [-1, 1]) this.poly([[m * 8.5, -2], [m * 13, 9], [m * 10, 19], [m * 8, 12]], '#0b0f22', 'rgba(150,170,230,.5)', 0.7);
    g.strokeStyle = 'rgba(8,12,30,.4)'; g.lineWidth = 0.8; g.beginPath(); g.moveTo(0, -30); g.lineTo(0, -24); g.moveTo(-8, 4); g.lineTo(8, 4); g.moveTo(-9, 18); g.lineTo(9, 18); g.stroke();
    for (const nx of [-7, 7]) { g.fillStyle = '#10142a'; g.beginPath(); g.arc(nx, 29, 4.2, 0, 7); g.fill(); g.strokeStyle = '#8a97c4'; g.lineWidth = 1; g.stroke(); }
    const cg = g.createLinearGradient(-4, -26, 4, 0); cg.addColorStop(0, '#06122c'); cg.addColorStop(0.5, s.a); cg.addColorStop(1, '#0a1840');
    g.fillStyle = cg; g.beginPath(); g.ellipse(0, -15, 4.4, 12, 0, 0, 7); g.fill();
    g.fillStyle = 'rgba(255,255,255,.75)'; g.beginPath(); g.ellipse(-1.4, -19, 1.2, 5, 0.1, 0, 7); g.fill();
    g.globalCompositeOperation = 'lighter';
    this.glow(0, -15, 16, s.a, 0.3);
    const blink = 0.5 + 0.5 * Math.sin(this.t * 7);
    this.glow(-41, 33, 10, '#ff3d4d', 0.4 + 0.6 * blink); this.glow(41, 33, 10, '#4dff88', 0.4 + 0.6 * blink);
    g.restore();
  }

  /** HEAVY battle-armour bosses: thick plating, shoulder pauldrons, twin cannons, reactor core */
  private bossSprite(i: number) {
    if (this.bossSpr[i]) return this.bossSpr[i];
    const c = document.createElement('canvas'); c.width = 380; c.height = 240;
    const g = c.getContext('2d')!, ac = BOSS_ACC[i];
    g.translate(190, 120); g.lineJoin = 'round';
    const steel = (x0: number, y0: number, x1: number, y1: number) => {
      const q = g.createLinearGradient(x0, y0, x1, y1);
      q.addColorStop(0, '#9aa8c2'); q.addColorStop(0.28, '#4a566f'); q.addColorStop(0.65, '#1a2234'); q.addColorStop(1, '#070a12'); return q;
    };
    const dark = '#0a0e1a';
    const shape = (pts: number[][], fill: string | CanvasGradient, stroke: string | null = '#aab6d0', lw = 2, gb = 0) => {
      g.beginPath(); pts.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath();
      g.fillStyle = fill; g.fill();
      if (stroke) { g.shadowColor = ac; g.shadowBlur = gb; g.strokeStyle = stroke; g.lineWidth = lw; g.stroke(); g.shadowBlur = 0; }
    };
    const orb = (x: number, y: number, r: number) => {
      const q = g.createRadialGradient(x, y, 0, x, y, r);
      q.addColorStop(0, '#ffffff'); q.addColorStop(0.35, ac); q.addColorStop(1, hexA(ac, 0));
      g.fillStyle = q; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    };
    const rivets = (pts: number[][]) => { g.fillStyle = 'rgba(230,238,255,.7)'; for (const [x, y] of pts) { g.beginPath(); g.arc(x, y, 1.8, 0, 7); g.fill(); } };
    const slits = (x: number, y: number, n: number, dx: number) => { for (let k = 0; k < n; k++) shape([[x + k * dx, y], [x + k * dx + 7, y - 2], [x + k * dx + 9, y + 14], [x + k * dx + 2, y + 16]], ac, null); };
    const barrel = (x: number, y0: number, y1: number, w: number) => {
      shape([[x - w, y0], [x + w, y0], [x + w * 0.8, y1], [x - w * 0.8, y1]], steel(x - w, 0, x + w, 0), '#c6d0e6', 1.6, 6);
      shape([[x - w * 1.25, y1 - 6], [x + w * 1.25, y1 - 6], [x + w * 1.1, y1 + 4], [x - w * 1.1, y1 + 4]], '#10151f', ac, 1.6, 8);
      orb(x, y1 + 6, 12);
    };

    for (const m of [-1, 1]) {
      g.save(); g.scale(m, 1);
      if (i === 0) {
        // ===== JUGGERNAUT (forge orange): massive slab wings, double cannons =====
        shape([[18, -96], [60, -102], [68, -80], [22, -74]], '#141b2a', ac, 1.6, 6); orb(40, -100, 10);
        shape([[16, -70], [70, -92], [150, -90], [184, -60], [186, -10], [170, 30], [140, 44], [96, 40], [60, 60], [24, 52]], steel(16, -90, 186, 60), ac, 2.8, 12);
        shape([[24, -78], [90, -102], [134, -88], [114, -52], [56, -46], [28, -34]], steel(24, -100, 134, -34), '#e0e8fa', 2.2, 10);
        shape([[42, -28], [150, -50], [172, -10], [150, 24], [90, 18], [46, 28]], dark, ac, 1.6, 6);
        slits(62, -18, 4, 15);
        barrel(121, 28, 98, 9); barrel(151, 22, 86, 7);
        rivets([[40, -66], [70, -82], [100, -92], [128, -80], [160, -52], [172, -20], [166, 8], [60, 46], [100, 34]]);
        g.strokeStyle = hexA(ac, 0.85); g.lineWidth = 1.6; g.beginPath(); g.moveTo(34, -52); g.lineTo(130, -70); g.moveTo(180, -40); g.lineTo(180, 10); g.stroke();
        orb(186, -34, 9);
      } else if (i === 1) {
        // ===== SIEGE TITAN (ice blue): armoured dome shoulders, mortar pod launchers =====
        shape([[18, -74], [60, -100], [120, -96], [176, -70], [188, -20], [180, 34], [150, 66], [110, 74], [84, 50], [44, 62], [22, 44]], steel(18, -100, 188, 74), ac, 2.8, 12);
        shape([[40, -76], [100, -96], [144, -72], [140, -34], [84, -26], [46, -40]], steel(40, -96, 144, -26), '#e0ecff', 2.2, 10);
        shape([[126, -22], [182, -22], [182, 54], [126, 54]], dark, ac, 2, 8);
        for (const [tx, ty] of [[142, -2], [166, -2], [142, 34], [166, 34]]) {
          g.fillStyle = '#02050c'; g.beginPath(); g.arc(tx, ty, 10, 0, 7); g.fill();
          g.strokeStyle = ac; g.lineWidth = 2.4; g.shadowColor = ac; g.shadowBlur = 8; g.stroke(); g.shadowBlur = 0; orb(tx, ty, 7);
        }
        shape([[62, 48], [112, 72], [98, 114], [54, 90]], steel(54, 48, 112, 114), ac, 2.2, 8); orb(76, 112, 11);
        slits(50, -14, 3, 16);
        rivets([[52, -62], [90, -84], [132, -80], [172, -52], [176, 20], [150, 60], [96, 62], [40, 52]]);
        g.strokeStyle = hexA(ac, 0.85); g.lineWidth = 1.6; g.beginPath(); g.moveTo(30, -56); g.lineTo(140, -78); g.stroke();
        orb(188, -20, 9);
      } else {
        // ===== WARLORD (crimson-magenta): spiked claw wings, horned crown =====
        shape([[18, -60], [56, -96], [96, -74], [140, -92], [176, -62], [186, -20], [172, 20], [184, 58], [140, 48], [116, 100], [80, 60], [50, 74], [24, 56]], steel(18, -110, 186, 100), ac, 2.8, 14);
        shape([[40, -52], [100, -64], [150, -40], [166, 0], [138, 26], [80, 22], [46, 30]], dark, ac, 1.6, 8);
        for (const [sx, sy] of [[96, -74], [140, -92], [176, -62]]) shape([[sx - 12, sy + 4], [sx + 8, sy - 24], [sx + 20, sy + 6]], steel(sx - 12, sy - 24, sx + 20, sy + 6), '#ffe0ea', 1.6, 8);
        shape([[116, 46], [150, 52], [138, 112], [112, 98]], steel(112, 46, 150, 112), ac, 2, 8); orb(125, 108, 10);
        barrel(88, 30, 92, 7);
        slits(60, -34, 3, 16);
        rivets([[50, -78], [98, -70], [150, -80], [180, -40], [176, 10], [120, 70], [60, 62]]);
        g.strokeStyle = hexA(ac, 0.85); g.lineWidth = 1.6; g.beginPath(); g.moveTo(34, -40); g.lineTo(112, -80); g.moveTo(160, 24); g.lineTo(130, 60); g.stroke();
        orb(186, -20, 8); orb(184, 58, 8);
      }
      g.restore();
    }

    // ---- heavy central hull ----
    const hull = i === 0
      ? [[0, -108], [44, -78], [62, -20], [50, 48], [26, 92], [0, 106], [-26, 92], [-50, 48], [-62, -20], [-44, -78]]
      : i === 1
        ? [[0, -100], [54, -72], [70, -20], [54, 50], [28, 98], [0, 110], [-28, 98], [-54, 50], [-70, -20], [-54, -72]]
        : [[0, -112], [30, -86], [58, -40], [48, 30], [24, 90], [0, 112], [-24, 90], [-48, 30], [-58, -40], [-30, -86]];
    shape(hull, steel(-60, -110, 60, 110), '#dfe7fa', 3, 14);
    shape(i === 2 ? [[0, -84], [28, -44], [20, 26], [0, 62], [-20, 26], [-28, -44]] : [[0, -78], [34, -42], [26, 24], [0, 54], [-26, 24], [-34, -42]], dark, ac, 2.6, 12);
    g.strokeStyle = hexA(ac, 0.8); g.lineWidth = 1.6; g.beginPath(); g.moveTo(-34, 70); g.lineTo(0, 88); g.lineTo(34, 70); g.moveTo(-26, 52); g.lineTo(0, 66); g.lineTo(26, 52); g.stroke();
    rivets([[-40, -50], [40, -50], [-46, 10], [46, 10], [-30, 70], [30, 70]]);
    if (i === 0) shape([[-16, -108], [0, -120], [16, -108]], steel(0, -120, 0, -100), ac, 1.8, 8);
    if (i === 1) { shape([[-30, -64], [30, -64], [24, -50], [-24, -50]], ac, '#ffffff', 1.2, 12); }
    if (i === 2) { for (const m of [-1, 1]) shape([[m * 22, -92], [m * 40, -118], [m * 46, -80]], steel(0, -118, m * 46, -80), '#ffe0ea', 1.6, 8); }
    // reactor core
    const core = g.createRadialGradient(0, -12, 2, 0, -12, 30);
    core.addColorStop(0, '#ffffff'); core.addColorStop(0.3, ac); core.addColorStop(1, '#14080e');
    g.fillStyle = core; g.beginPath(); g.arc(0, -12, 26, 0, 7); g.fill();
    g.strokeStyle = '#e8eefc'; g.lineWidth = 3; g.shadowColor = ac; g.shadowBlur = 14; g.beginPath(); g.arc(0, -12, 28, 0, 7); g.stroke(); g.shadowBlur = 0;
    return (this.bossSpr[i] = c);
  }

  /** Pre-rendered, lit & textured asteroid (6 unique variants, drawn once then reused) */
  private rockSprite(i: number) {
    if (this.rockSpr[i]) return this.rockSpr[i];
    const S = 160, c = document.createElement('canvas'); c.width = c.height = S;
    const g = c.getContext('2d')!, r = rng(101 + i * 37), m = S / 2, R0 = S * 0.42;
    const pts: number[][] = [];
    for (let k = 0; k < 14; k++) { const a = (k / 14) * 6.283, rr = R0 * (0.8 + r() * 0.2); pts.push([m + Math.cos(a) * rr, m + Math.sin(a) * rr]); }
    const path = () => { g.beginPath(); pts.forEach((q, k) => (k ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]))); g.closePath(); };
    g.save(); path(); g.clip();
    const base = g.createRadialGradient(m - R0 * 0.4, m - R0 * 0.45, 4, m, m, R0 * 1.15);
    base.addColorStop(0, '#e3d2b8'); base.addColorStop(0.35, '#9a7d72'); base.addColorStop(0.7, '#43324a'); base.addColorStop(1, '#120c1a');
    g.fillStyle = base; g.fillRect(0, 0, S, S);
    for (let k = 0; k < 60; k++) {
      g.fillStyle = r() > 0.5 ? 'rgba(255,235,210,.07)' : 'rgba(10,5,20,.12)';
      g.beginPath(); g.arc(m + (r() - 0.5) * R0 * 2, m + (r() - 0.5) * R0 * 2, 2 + r() * 7, 0, 7); g.fill();
    }
    for (let k = 0; k < 5; k++) {
      const cx = m + (r() - 0.5) * R0 * 1.3, cy = m + (r() - 0.5) * R0 * 1.3, cr = 6 + r() * 12;
      const q = g.createRadialGradient(cx + cr * 0.2, cy + cr * 0.2, 1, cx, cy, cr);
      q.addColorStop(0, 'rgba(8,4,16,.75)'); q.addColorStop(1, 'rgba(8,4,16,.15)');
      g.fillStyle = q; g.beginPath(); g.arc(cx, cy, cr, 0, 7); g.fill();
      g.strokeStyle = 'rgba(255,230,200,.45)'; g.lineWidth = 1.4; g.beginPath(); g.arc(cx, cy, cr, 0.2, 1.9); g.stroke();
      g.strokeStyle = 'rgba(0,0,0,.5)'; g.beginPath(); g.arc(cx, cy, cr, 3.3, 5); g.stroke();
    }
    for (let k = 0; k < 3; k++) {
      let x = m + (r() - 0.5) * R0 * 0.5, y = m + (r() - 0.5) * R0 * 0.5, a = r() * 6.283;
      g.beginPath(); g.moveTo(x, y);
      for (let s = 0; s < 6; s++) { a += (r() - 0.5) * 1.2; x += Math.cos(a) * 11; y += Math.sin(a) * 11; g.lineTo(x, y); }
      g.shadowColor = '#ff7a3d'; g.shadowBlur = 8; g.strokeStyle = 'rgba(255,122,61,.9)'; g.lineWidth = 2.4; g.stroke();
      g.shadowBlur = 0; g.strokeStyle = 'rgba(255,230,180,.9)'; g.lineWidth = 0.9; g.stroke();
    }
    const sh = g.createLinearGradient(m - R0, m - R0, m + R0, m + R0);
    sh.addColorStop(0.35, 'rgba(5,3,12,0)'); sh.addColorStop(1, 'rgba(5,3,12,.6)');
    g.fillStyle = sh; g.fillRect(0, 0, S, S);
    g.restore();
    path(); g.strokeStyle = 'rgba(255,205,160,.4)'; g.lineWidth = 1.6; g.stroke();
    return (this.rockSpr[i] = c);
  }

  private drawEnemy(e: Enemy) {
    const g = this.g, s = SECTORS[this.lv];
    g.save(); g.translate(e.x, e.y);
    if (e.kind === 'rock') {
      g.globalCompositeOperation = 'lighter';
      this.glow(0, 0, e.r * 1.8, s.a, 0.2);
      g.globalCompositeOperation = 'source-over';
      g.rotate(e.a);
      const sc = e.r / 67, spr = this.rockSprite(Math.floor(e.seed) % 6);
      g.drawImage(spr, -80 * sc, -80 * sc, 160 * sc, 160 * sc);
    } else if (e.kind === 'drone') {
      g.rotate(Math.PI);
      for (const m of [-1, 1]) {
        const wg = g.createLinearGradient(m * 4, 0, m * 26, 14); wg.addColorStop(0, '#c58bb5'); wg.addColorStop(0.5, '#6b2a63'); wg.addColorStop(1, '#1e0b27');
        this.poly([[m * 5, -8], [m * 26, 14], [m * 22, 20], [m * 8, 12]], wg, 'rgba(255,79,163,.8)', 1);
      }
      const q = g.createLinearGradient(-9, 0, 9, 0); q.addColorStop(0, '#2a1033'); q.addColorStop(0.5, '#d9a3cb'); q.addColorStop(1, '#2a1033');
      this.poly([[0, -24], [6, -8], [8, 12], [0, 20], [-8, 12], [-6, -8]], q, FOE, 1.2);
      g.fillStyle = '#12020f'; g.fillRect(-2.5, -14, 5, 10);
      g.globalCompositeOperation = 'lighter'; this.glow(0, -10, 12, FOE, 0.95); this.glow(-5, 20, 9, '#ff9ad0', 0.7); this.glow(5, 20, 9, '#ff9ad0', 0.7);
    } else if (e.kind === 'dart') {
      g.globalCompositeOperation = 'lighter';
      const q = g.createLinearGradient(0, 0, 0, -56); q.addColorStop(0, hexA('#ffb454', 0.9)); q.addColorStop(1, hexA('#ff6a3d', 0));
      this.poly([[-5, -4], [0, -56], [5, -4]], q); this.glow(0, -2, 16, '#ffb454', 0.6); g.globalCompositeOperation = 'source-over';
      const dg = g.createLinearGradient(-10, 0, 10, 0); dg.addColorStop(0, '#8a4a1e'); dg.addColorStop(0.5, '#ffe2b0'); dg.addColorStop(1, '#8a4a1e');
      this.poly([[0, 20], [11, -12], [4, -7], [0, -10], [-4, -7], [-11, -12]], dg, '#fff1d0', 0.9);
    } else {
      const sc = 200 / 380, pulse = 0.5 + 0.5 * Math.sin(this.t * 4);
      const accent = BOSS_ACC[e.seed];
      g.scale(sc, sc);
      g.drawImage(this.bossSprite(e.seed), -190, -120);
      g.strokeStyle = hexA(accent, 0.45); g.lineWidth = 2; g.beginPath(); g.ellipse(0,0,184,112,0,0,Math.PI*2); g.setLineDash([16,24]); g.lineDashOffset = -this.t*35; g.stroke(); g.setLineDash([]);
      g.globalCompositeOperation = 'lighter';
      this.glow(0, -12, 46, accent, 0.5 + pulse * 0.2);
      for (const m of [-1,1]) this.glow(m * 110, -36, 28, accent, 0.5 + pulse * 0.15);
      g.save(); g.translate(0,-12); g.rotate(this.t * 0.8);
      g.strokeStyle = '#ffffff'; g.lineWidth = 2.5;
      for (let j=0;j<4;j++) { g.beginPath(); g.arc(0,0,38,j*Math.PI/2,j*Math.PI/2+0.75); g.stroke(); }
      g.restore();
    }
    g.restore();
    if (e.hit > 0) { g.save(); g.globalCompositeOperation = 'lighter'; this.glow(e.x, e.y, e.r * 1.4, '#ffffff', 0.6); g.restore(); }
  }

  /** Glass-gem ability pickup: trail, spinning rings, orbiting sparks, vector icons */
  private drawDrop(a: Drop) {
    const g = this.g, c = DROP_COL[a.type], t = this.t, pulse = 0.5 + 0.5 * Math.sin(t * 4 + a.x);
    g.save(); g.translate(a.x, a.y + Math.sin(t * 3 + a.x) * 2);
    g.globalCompositeOperation = 'lighter';
    const tr = g.createLinearGradient(0, -64, 0, -6); tr.addColorStop(0, hexA(c, 0)); tr.addColorStop(1, hexA(c, 0.4));
    this.poly([[0, -64], [9, -6], [-9, -6]], tr);
    this.glow(0, 0, 46 + pulse * 8, c, 0.5);
    g.save(); g.rotate(t * 1.4); g.strokeStyle = hexA(c, 0.95); g.lineWidth = 2.4; g.lineCap = 'round';
    for (let j = 0; j < 3; j++) { g.beginPath(); g.arc(0, 0, 27, j * 2.094, j * 2.094 + 1.1); g.stroke(); }
    g.restore();
    g.save(); g.rotate(-t * 2.1); g.strokeStyle = 'rgba(255,255,255,.5)'; g.lineWidth = 1; g.setLineDash([2, 6]);
    g.beginPath(); g.arc(0, 0, 33, 0, 7); g.stroke(); g.restore();
    for (let j = 0; j < 3; j++) {
      const an = t * 2.5 + j * 2.094, sx = Math.cos(an) * 33, sy = Math.sin(an) * 33;
      this.glow(sx, sy, 7, '#ffffff', 0.8);
    }
    g.globalCompositeOperation = 'source-over';
    const hex = Array.from({ length: 6 }, (_, i) => [Math.cos((i * Math.PI) / 3 - Math.PI / 2) * 19, Math.sin((i * Math.PI) / 3 - Math.PI / 2) * 19]);
    const body = g.createRadialGradient(-6, -8, 2, 0, 0, 21);
    body.addColorStop(0, '#ffffff'); body.addColorStop(0.35, c); body.addColorStop(1, '#0a1022');
    this.poly(hex, body, 'rgba(255,255,255,.9)', 1.6);
    this.poly(hex.map(([x, y]) => [x * 0.72, y * 0.72]), 'rgba(255,255,255,0)', hexA('#ffffff', 0.35), 1);
    this.poly([hex[5], hex[0], [0, -2], [-8, 2]], 'rgba(255,255,255,.28)');
    g.fillStyle = '#071022';
    if (a.type === 0) { g.fillRect(-3.3, -9, 6.6, 18); g.fillRect(-9, -3.3, 18, 6.6); }
    else if (a.type === 1) this.poly([[2, -10], [-6, 2], [-1, 2], [-3, 10], [6, -3], [0, -3]], '#071022');
    else {
      g.beginPath(); g.moveTo(0, -10); g.lineTo(8, -6); g.quadraticCurveTo(8, 5, 0, 10);
      g.quadraticCurveTo(-8, 5, -8, -6); g.closePath(); g.fill();
    }
    g.restore();
  }

  private draw() {
    const g = this.g, s = SECTORS[this.lv], live = this.phase === 'playing' || this.phase === 'paused';
    g.save();
    if (this.shake > 0) g.translate(R(-1, 1) * this.shake * 12, R(-1, 1) * this.shake * 12);
    this.drawBg();

    if (live) for (const a of this.drops) this.drawDrop(a);
    if (live) for (const e of this.en) this.drawEnemy(e);

    g.globalCompositeOperation = 'lighter';
    for (const b of this.eb) {
      g.save(); g.translate(b.x,b.y); g.rotate(Math.atan2(b.vy,b.vx) - Math.PI/2);
      this.poly([[0,-15],[6,-2],[0,10],[-6,-2]],hexA(FOE,.24));
      this.poly([[0,-10],[3.5,-1],[0,7],[-3.5,-1]],'#ff648d');
      this.poly([[0,-5],[1.3,0],[0,5],[-1.3,0]],'#fff1df');
      g.restore();
    }
    for (const b of this.shots) {
      this.glow(b.x, b.y, 18, s.a, 0.5);
      const q = g.createLinearGradient(b.x, b.y - 14, b.x, b.y + 14); q.addColorStop(0, '#ffffff'); q.addColorStop(1, hexA(s.a, 0));
      g.fillStyle = q; this.poly([[b.x,b.y-16],[b.x+3,b.y-5],[b.x,b.y+15],[b.x-3,b.y-5]],q);
    }
    g.globalCompositeOperation = 'source-over';

    if (this.phase === 'playing' || this.phase === 'paused') {
      if (this.inv <= 0 || Math.floor(this.t * 16) % 2 === 0) this.drawPlayer(this.p.x, this.p.y);
      if (this.shield > 0 && (this.shield > 2 || Math.floor(this.t * 10) % 2 === 0)) {
        g.save(); g.globalCompositeOperation = 'lighter'; this.glow(this.p.x, this.p.y, 76, '#8fb4ff', 0.3);
        g.strokeStyle = hexA('#8fb4ff', 0.85); g.lineWidth = 2; g.setLineDash([18, 8]); g.lineDashOffset = -this.t * 25; g.beginPath(); g.arc(this.p.x, this.p.y, 70, 0, 7); g.stroke(); g.restore();
      }
    }

    g.globalCompositeOperation = 'lighter';
    for (const f of this.fx) {
      const k = f.l / f.max;
      if (f.ring) { g.globalAlpha = k * 0.8; g.strokeStyle = f.col; g.lineWidth = 3 * k + 0.5; g.beginPath(); g.arc(f.x, f.y, f.s * (1 - k), 0, 7); g.stroke(); }
      else { g.globalAlpha = k; g.strokeStyle = f.col; g.lineWidth = Math.max(0.7,f.s*k); g.beginPath(); g.moveTo(f.x,f.y); g.lineTo(f.x-f.vx*0.045,f.y-f.vy*0.045); g.stroke(); }
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';

    if (!this.vig || this.vigW !== W) {
      const vc = document.createElement('canvas'); vc.width = W + 40; vc.height = H + 40;
      const vg = vc.getContext('2d')!, v = vg.createRadialGradient(W / 2 + 20, H / 2 + 20, H * 0.35, W / 2 + 20, H / 2 + 20, H * 0.78);
      v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,.5)');
      vg.fillStyle = v; vg.fillRect(0, 0, W + 40, H + 40);
      this.vig = vc; this.vigW = W;
    }
    g.drawImage(this.vig, -20, -20);
    if (this.flash > 0) { g.globalAlpha = this.flash * 0.5; g.fillStyle = this.flashCol; g.fillRect(-20, -20, W + 40, H + 40); g.globalAlpha = 1; }
    g.restore();
  }
}