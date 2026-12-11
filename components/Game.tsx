'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Engine, SECTORS, THRESH, type HudState } from '@/lib/engine';

const RESUME_FROM_SAVED = true;
/** Look of the whole game UI: 'gold' (default) or 'violet' */
const THEME: 'gold' | 'violet' = 'gold';
const BOARD_SIZE = 50;
const ROW_H = 64; // keep in sync with --row-h in globals.css
const BOSS_NAMES = ['Juggernaut', 'Siege Titan', 'Warlord'];
const TECHNEX_URL = process.env.NEXT_PUBLIC_TECHNEX_URL || 'https://technexsvpcet.com';

interface Player { name: string; email: string; phone?: string }
interface Profile { name: string; email: string; score: number; best: number; plays: number }
interface BoardRow { name: string; score: number; sector: number }

export interface RankInfo {
  prevRank: number | null;
  newRank: number | null;
  newBest: number;
  total: number;
  top: BoardRow[];
  cutoff: number | null;
}

const initial: HudState = {
  score: 0, best: 0, hp: 100, lv: 0, combo: 1, boost: 0, shield: 0,
  boss: -1, bossId: -1, banner: false, phase: 'ready', newBest: false,
};

const pad = (n: number) => String(n).padStart(6, '0');
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const rankOf = (score: number, rows: BoardRow[]) =>
  score > 0 ? 1 + rows.reduce((n, r) => n + (r.score > score ? 1 : 0), 0) : null;

async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error || 'Something went wrong');
  return d as T;
}

async function fetchBoard(): Promise<BoardRow[]> {
  const r = await fetch('/api/leaderboard?limit=1000', { cache: 'no-store' });
  if (!r.ok) throw new Error('Could not load leaderboard');
  const d = await r.json();
  const rows: BoardRow[] = Array.isArray(d?.top) ? d.top : [];
  return [...rows].sort((a, b) => b.score - a.score);
}

/* ------------------------------------------------------------------ */
/* small helpers                                                       */
/* ------------------------------------------------------------------ */

function useCountUp(target: number, ms = 1000, from = 0, delay = 0) {
  const [v, setV] = useState(from);
  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setV(target);
      return;
    }
    let raf = 0;
    let t0 = 0;
    const tick = (t: number) => {
      if (!t0) t0 = t;
      const k = clamp((t - t0 - delay) / ms, 0, 1);
      setV(Math.round(from + (target - from) * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    setV(from);
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, from, ms, delay]);
  return v;
}

function Icon({ d, size = 20 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
const ICON = {
  cross: 'M10 4h4v6h6v4h-6v6h-4v-6H4v-4h6z',
  bolt: 'M13 2 5 13h5l-1 9 9-12h-5z',
  shield: 'M12 2 4 5v6c0 5 3.4 9.3 8 11 4.6-1.7 8-6 8-11V5z',
  crown: 'M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z',
  star: 'M12 2l2.9 6.3 6.9.7-5.2 4.6 1.5 6.8L12 17l-6.1 3.4 1.5-6.8L2.2 9l6.9-.7z',
  arrowLeft: 'M19 11H7.83l4.88-4.88L11.3 4.7 4 12l7.3 7.3 1.41-1.42L7.83 13H19z',
};

function BackToTechnex() {
  return (
    <a className="back-technex" href={TECHNEX_URL}>
      <Icon d={ICON.arrowLeft} size={15} />
      <span>Back to Technex</span>
    </a>
  );
}

/* ------------------------------------------------------------------ */
/* Decorations: frame details + animated menu background               */
/* ------------------------------------------------------------------ */

function Deco() {
  return <span className="fx" aria-hidden="true"><b /></span>;
}

function Embers() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    // pre-rendered glow sprite (cheap to draw many times)
    const spr = document.createElement('canvas');
    spr.width = spr.height = 64;
    const sx = spr.getContext('2d');
    if (!sx) return;
    const g = sx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,244,214,1)');
    g.addColorStop(0.25, 'rgba(255,190,90,.8)');
    g.addColorStop(0.6, 'rgba(255,120,30,.25)');
    g.addColorStop(1, 'rgba(255,100,20,0)');
    sx.fillStyle = g;
    sx.fillRect(0, 0, 64, 64);

    type P = { x: number; y: number; s: number; vy: number; ph: number; sw: number; a: number };
    let w = 0, h = 0, raf = 0, last = performance.now();
    let ps: P[] = [];
    const spawn = (anywhere: boolean): P => ({
      x: Math.random() * w, y: anywhere ? Math.random() * h : h + 20,
      s: 5 + Math.random() * 16, vy: 0.25 + Math.random() * 0.8,
      ph: Math.random() * 6.28, sw: 0.3 + Math.random() * 0.9, a: 0.35 + Math.random() * 0.65,
    });
    const resize = () => {
      w = c.clientWidth; h = c.clientHeight;
      c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ps = Array.from({ length: w < 700 ? 12 : 30 }, () => spawn(true));
    };
    resize();
    window.addEventListener('resize', resize);

    const tick = (t: number) => {
      const dt = Math.min(40, t - last) / 16.7;
      last = t;
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'lighter';
      for (const p of ps) {
        p.y -= p.vy * dt;
        p.ph += 0.015 * dt;
        p.x += Math.sin(p.ph) * p.sw * dt * 0.6;
        if (p.y < -20) Object.assign(p, spawn(false));
        const fade = Math.min(1, (h - p.y) / 90, (p.y + 20) / 140);
        ctx.globalAlpha = Math.max(0, p.a * fade * (0.75 + 0.25 * Math.sin(p.ph * 3)));
        ctx.drawImage(spr, p.x - p.s / 2, p.y - p.s / 2, p.s, p.s);
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const onVis = () => {
      cancelAnimationFrame(raf);
      if (!document.hidden) { last = performance.now(); raf = requestAnimationFrame(tick); }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);
  return <canvas ref={ref} className="bg-fire" />;
}

function Backdrop({ solid }: { solid: boolean }) {
  return (
    <div className={`bg ${solid ? 'solid' : 'veil'}`} aria-hidden="true">
      {solid && <div className="bg-art" />}
      {solid && <div className="bg-grade" />}
      {solid && <div className="bg-glow" />}
      {solid && <div className="bg-stars far" />}
      {solid && <div className="bg-stars" />}
      <svg className="bg-rings" viewBox="0 0 600 600">
        <g>
          <circle cx="300" cy="300" r="290" strokeWidth="1" strokeDasharray="2 9" />
          <circle cx="300" cy="300" r="270" strokeWidth=".6" />
        </g>
        <g>
          <circle cx="300" cy="300" r="225" strokeWidth="5" strokeDasharray="170 60 40 60" opacity=".6" />
          <circle cx="300" cy="300" r="212" strokeWidth=".6" />
        </g>
        <g>
          <circle cx="300" cy="300" r="160" strokeWidth="1.5" strokeDasharray="90 40 8 40" />
          <path d="M300 128v22M300 450v22M128 300h22M450 300h22" strokeWidth="2" />
        </g>
      </svg>
      {solid && <Embers />}
      <div className="bg-hud"><i /><i /><i /><i /></div>
      <div className="bg-rail l" />
      <div className="bg-rail r" />
      <div className="bg-vignette" />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Animated leaderboard (rows slide to their new position)             */
/* ------------------------------------------------------------------ */

function RankBoard({
  rows, me, fromIndex = null, animate = false, maxHeight = 360,
}: {
  rows: BoardRow[];
  me: { name: string; score: number } | null;
  fromIndex?: number | null;
  animate?: boolean;
  maxHeight?: number;
}) {
  const list = useMemo(() => rows.slice(0, BOARD_SIZE), [rows]);
  const meIdx = me ? list.findIndex((r) => r.name === me.name && r.score === me.score) : -1;

  const items = useMemo(() => {
    const seen: Record<string, number> = {};
    return list.map((r, i) => {
      if (i === meIdx) return { id: 'me', ...r, me: true };
      const base = `${r.name}|${r.score}`;
      seen[base] = (seen[base] ?? 0) + 1;
      return { id: `${base}|${seen[base]}`, ...r, me: false };
    });
  }, [list, meIdx]);

  const afterIds = items.map((i) => i.id);
  const beforeIds = useMemo(() => {
    if (!animate || meIdx < 0) return afterIds;
    const others = afterIds.filter((id) => id !== 'me');
    if (fromIndex == null) return others; // new entry: "me" starts below the list
    const out = [...others];
    out.splice(Math.min(fromIndex, out.length), 0, 'me');
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animate, meIdx, fromIndex, items]);

  const [phase, setPhase] = useState<'before' | 'after'>(animate ? 'before' : 'after');
  useEffect(() => {
    if (!animate) { setPhase('after'); return; }
    setPhase('before');
    const t = setTimeout(() => setPhase('after'), 900);
    return () => clearTimeout(t);
  }, [animate, items.length, fromIndex]);

  const pos = (id: string) => {
    const ids = phase === 'before' ? beforeIds : afterIds;
    const i = ids.indexOf(id);
    return i < 0 ? ids.length : i;
  };

  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el || !animate || meIdx < 0) return;
    const target = (i: number) => Math.max(0, i * ROW_H - el.clientHeight / 2 + ROW_H / 2);
    if (phase === 'before') {
      const i = beforeIds.indexOf('me');
      el.scrollTop = target(i < 0 ? list.length : i);
    } else {
      el.scrollTo({ top: target(meIdx), behavior: 'smooth' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, animate, meIdx]);

  const max = Math.max(1, list[0]?.score ?? 1);
  const moved = animate && meIdx >= 0 && (fromIndex == null || fromIndex !== meIdx);

  return (
    <div className="rb-scroll" ref={scroller} style={{ maxHeight }}>
      <ol className="rb-list" style={{ height: items.length * ROW_H }}>
        {items.map((r) => {
          const p = pos(r.id);
          const hidden = r.me && phase === 'before' && moved && fromIndex == null;
          const cls = ['rb-row', p < 3 ? `top${p + 1}` : '', r.me ? 'me' : '', r.me && phase === 'after' && animate ? 'glow' : ''].join(' ');
          return (
            <li key={r.id} className={cls} style={{ transform: `translateY(${p * ROW_H}px)`, opacity: hidden ? 0 : 1 }}>
              <span className="rk">{p === 0 ? <Icon d={ICON.crown} size={16} /> : p + 1}</span>
              <div className="rmain">
                <div className="rtop">
                  <b>{r.name}</b>
                  {r.me && <em>YOU</em>}
                  <small>S{r.sector}</small>
                  <i>{pad(r.score)}</i>
                </div>
                <div className="rbar"><div style={{ width: `${(r.score / max) * 100}%` }} /></div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* How to play                                                         */
/* ------------------------------------------------------------------ */

function HowTo({ onClose, cta }: { onClose: () => void; cta: string }) {
  return (
    <div className="overlay dim howto" role="dialog" aria-modal="true" aria-labelledby="how-title">
      <div className="wrap">
        <div className="how-head">
          <h2 id="how-title" className="card-title">How to play</h2>
          <p className="sub">Survive the sectors. Destroy everything. Climb the board.</p>
        </div>

        <div className="how-grid">
          <article className="card how">
            <span className="ctag">Controls</span>
            <Deco />
            <h3><span className="hn">1</span>Controls</h3>
            <ul>
              <li><b>Phone / tablet</b> — touch and drag. Your ship follows your finger.</li>
              <li><b>Computer</b> — move the mouse, or use <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / arrow keys.</li>
              <li>Your ship <b>fires automatically</b>. Pause with <kbd>P</kbd>, <kbd>Esc</kbd> or the ❚❚ button.</li>
            </ul>
          </article>

          <article className="card how">
            <span className="ctag">Scoring</span>
            <Deco />
            <h3><span className="hn">2</span>Score &amp; combo</h3>
            <ul>
              <li>Asteroid <b>40</b> · Dart <b>60</b> · Drone <b>70</b> · Boss <b>600</b> points.</li>
              <li>Chain kills to build a <b>combo up to ×8</b>. Points are multiplied by your combo.</li>
              <li>Taking a hit, or 3 seconds without a kill, resets the combo.</li>
              <li>Every pickup you grab is worth <b>+50</b>.</li>
            </ul>
          </article>

          <article className="card how">
            <span className="ctag">Items</span>
            <Deco />
            <h3><span className="hn">3</span>Pickups</h3>
            <ul className="picks">
              <li><span className="pk"><Icon d={ICON.cross} /></span><div><b>Repair gem</b><small>Restores 30 hull.</small></div></li>
              <li><span className="pk"><Icon d={ICON.bolt} /></span><div><b>Bolt gem</b><small>Triple shot for 10 seconds.</small></div></li>
              <li><span className="pk"><Icon d={ICON.shield} /></span><div><b>Shield gem</b><small>Blocks all damage for 8 seconds.</small></div></li>
            </ul>
          </article>

          <article className="card how">
            <span className="ctag">Threats</span>
            <Deco />
            <h3><span className="hn">4</span>Dangers &amp; sectors</h3>
            <ul>
              <li><b>Hull 100.</b> Crashing costs 18, enemy bullets 10, a boss hit 22. At 0 your ship is destroyed.</li>
              <li>Drones shoot back, darts dive fast, and a <b>boss</b> arrives every few waves.</li>
              <li>Reach <b>{THRESH.slice(1).join(' · ')}</b> points to jump to the next of <b>6 sectors</b>. Each one is harder.</li>
              <li>Your progress is saved to your email, so you continue from your last score.</li>
            </ul>
          </article>
        </div>

        <button className="launch big" onClick={onClose}>{cta}</button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Game over                                                           */
/* ------------------------------------------------------------------ */

function RankPanel({ rank, save }: { rank: RankInfo | null; save: 'idle' | 'saving' | 'saved' | 'error' }) {
  const target = rank?.newRank ?? 0;
  const from = rank ? rank.prevRank ?? rank.total + 1 : 0;
  const shown = useCountUp(target, 1300, from, 700);

  if (!rank) {
    return (
      <div className="rank-panel">
        <span className="lbl">Your rank</span>
        <div className="rank-num skel"><strong>#—</strong></div>
        <p className="rank-msg">{save === 'error' ? 'Could not load your rank.' : 'Calculating your position…'}</p>
      </div>
    );
  }

  const { prevRank, newRank } = rank;
  let badge: React.ReactNode = null;
  let msg = '';
  let tone = 'same';
  if (newRank == null) {
    msg = 'Score some points to get ranked.';
  } else if (prevRank == null) {
    tone = 'new';
    badge = <span className="delta new"><Icon d={ICON.star} size={13} />NEW</span>;
    msg = `You entered the board at #${newRank} of ${rank.total}.`;
  } else if (prevRank > newRank) {
    tone = 'up';
    badge = <span className="delta up">▲ {prevRank - newRank}</span>;
    msg = `You climbed ${prevRank - newRank} place${prevRank - newRank > 1 ? 's' : ''}!`;
  } else if (prevRank < newRank) {
    tone = 'down';
    badge = <span className="delta down">▼ {newRank - prevRank}</span>;
    msg = `Other pilots passed you (${newRank - prevRank} place${newRank - prevRank > 1 ? 's' : ''}). Fly again to take it back.`;
  } else {
    badge = <span className="delta same">—</span>;
    msg = 'Holding your position.';
  }

  const outside = newRank != null && newRank > BOARD_SIZE;
  const need = outside && rank.cutoff != null ? Math.max(1, rank.cutoff - rank.newBest + 1) : 0;

  return (
    <div className={`rank-panel ${tone}`}>
      <span className="lbl">Your rank</span>
      <div className="rank-num">
        <small>#</small>
        <strong>{newRank == null ? '—' : shown}</strong>
        {badge}
      </div>
      <p className="rank-msg">{msg}</p>
      {outside && <p className="rank-need">{need.toLocaleString()} more points to reach the Top {BOARD_SIZE}</p>}
      <p className="rank-total">{rank.total} pilot{rank.total === 1 ? '' : 's'} on the board</p>
    </div>
  );
}

export function GameOverView({
  score, best, lvIndex, newBest, save, rank, meName, onAgain, onMenu, onRetry,
}: {
  score: number; best: number; lvIndex: number; newBest: boolean;
  save: 'idle' | 'saving' | 'saved' | 'error';
  rank: RankInfo | null; meName: string;
  onAgain: () => void; onMenu: () => void; onRetry: () => void;
}) {
  const sec = SECTORS[lvIndex];
  const shownScore = useCountUp(score, 1100);
  const inTop = rank?.newRank != null && rank.newRank <= BOARD_SIZE;
  const fromIndex = rank && rank.prevRank != null && rank.prevRank <= BOARD_SIZE ? rank.prevRank - 1 : null;
  const me = rank ? { name: meName, score: rank.newBest } : null;

  return (
    <div className="overlay dim over">
      <BackToTechnex />
      <div className="wrap">
        <h2 className="card-title">Ship destroyed</h2>
        <p className="sub">Reached sector {lvIndex + 1} · {sec.name}</p>

        <div className="over-grid">
          <section className="card result-card">
            <span className="ctag">Mission report</span>
            <Deco />
            <div className="score-big">
              <span className="lbl">Final score</span>
              <strong>{pad(shownScore)}</strong>
            </div>
            {newBest && <p className="record"><Icon d={ICON.star} size={14} />New highest score</p>}

            <div className="stats3">
              <div><span>Best</span><strong>{pad(Math.max(best, score))}</strong></div>
              <div><span>Sector</span><strong>{lvIndex + 1}/6</strong></div>
            </div>

            <RankPanel rank={rank} save={save} />

            <p className={`save-state ${save}`} role="status">
              {save === 'saving' && 'Saving your score…'}
              {save === 'saved' && 'Score saved to your profile'}
              {save === 'error' && (
                <>Could not save your score. <button className="inline" onClick={onRetry}>Retry</button></>
              )}
            </p>

            <div className="btnrow">
              <button className="launch" onClick={onAgain}>Fly again</button>
              <button className="btn-ghost" onClick={onMenu}>Main menu</button>
            </div>
          </section>

          <section className="card lb">
            <span className="ctag">Standings</span>
            <Deco />
            <h2>Top {BOARD_SIZE}<small>{rank ? `${rank.total} pilots` : ''}</small></h2>
            {rank ? (
              <>
                <RankBoard rows={rank.top} me={inTop ? me : null} fromIndex={fromIndex} animate={inTop} maxHeight={352} />
                {!inTop && rank.newRank != null && (
                  <div className="pinned">
                    <span className="rk">{rank.newRank}</span>
                    <b>{meName}</b><em>YOU</em>
                    <i>{pad(rank.newBest)}</i>
                  </div>
                )}
              </>
            ) : (
              <div className="skeleton">
                {Array.from({ length: 6 }).map((_, i) => <div key={i} className="skel-row" style={{ animationDelay: `${i * 90}ms` }} />)}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Arcade (desktop / landscape)                                        */
/* 1) page khulte hi intro video chalta hai                            */
/* 2) video khatam -> arcade frame poori screen pe, game uske screen   */
/*    (transparent hole) ke andar                                      */
/*                                                                     */
/* Frame poori window bharta hai: na crop, na khali jagah.             */
/* Image 3 hisson me kaati jaati hai; beech ka hissa (seedha bezel)    */
/* window ke hisaab se kheencha jaata hai, baaki hisse (joystick,      */
/* lights, kone) kabhi nahi bigadte.                                   */
/*                                                                     */
/* public/ me ye files chahiye:                                        */
/*   /game_desktop_new.webm   (intro video, desktop)                   */
/*   /game_mobile.webm        (intro video, phones only)               */
/*   /arcade.webp             (2560 x 1440, screen TRANSPARENT)        */
/* ------------------------------------------------------------------ */

const INTRO_WEBM = '/game_desktop_new.webm';
const INTRO_MP4 = '/game_desktop_new.mp4'; // backup: purane Safari ke liye (optional)
// phone-only intro (portrait 9:16) - desktop never plays this one
const INTRO_MOBILE_WEBM = '/game_mobile.webm';
const INTRO_MOBILE_MP4 = '/game_mobile.mp4'; // optional backup for old Safari
const ARCADE_IMG = '/arcade.webp';

const MIN_H = 720; // game ko kam se kam itni "virtual height" milti hai (chhoti screen pe auto scale-down)
const FRAME_BG = '#3a0001'; // video ke aas-paas / loading ke waqt ka rang

// arcade.webp ka size aur transparent screen (pixels)
const AIW = 2560, AIH = 1440;
const HOLE = { l: 89, t: 143, r: 2457, b: 1146 };
// kheenche jaane wale beech ke hisse (joystick / lights se door, sirf seedha bezel)
const STX: [number, number] = [900, 1700]; // wide window: ye columns chaudi hoti hain
const STY: [number, number] = [500, 900];  // tall window: ye rows lambi hoti hain
const BLEED = 6;      // game box hole se itna bada (frame ke neeche chhup jata hai)
const SAFE_X = 0.04;  // UI ka safe margin (game box ka fraction) - screen ke gol kinaron se bachne ke liye
const SAFE_Y = 0.05;

// game ke andar HUD/menu/logo ko screen ke rounded kinaron se kata hone se bachane wala margin
const ARC_CSS = `
.arc-inner{--pad:var(--safe-y);--padx:var(--safe-x)}
.arc-inner .hud{right:var(--safe-x)}
.arc-inner .mid{right:var(--safe-x)}
.arc-inner .overlay{padding:var(--safe-y) var(--safe-x)}

/* in-game HUD (desktop): sector + boss panel top-right, pause / sound / full-screen buttons bottom-right */
.hud-tools{display:contents}
.arc-inner .hud{bottom:var(--pad);align-items:flex-start}
.arc-inner .hud-tools{display:flex;gap:8px;position:absolute;right:0;bottom:0}
.arc-inner .mid{left:auto;right:var(--safe-x);top:var(--pad);width:min(520px,44cqw);transform:none}

/* STARFORGE logo image (replaces the old CSS text logo) - same rules for desktop + phone */
.arc-inner .logo-wrap,.mc-inner .logo-wrap{
  display:flex;justify-content:center;align-items:center;
  font-size:0;max-width:100%;margin:0!important;transform:none!important;position:relative;z-index:0;
}
.arc-inner .logo-wrap::before,.arc-inner .logo-wrap::after,
.mc-inner .logo-wrap::before,.mc-inner .logo-wrap::after{display:none!important}
.sf-logo-h{margin:0;padding:0;font-size:0;line-height:0;background:none;color:inherit}
.sf-logo-img{
  --lw:min(86cqw,380px);                     /* phone: logo width */
  display:block;width:var(--lw);max-width:100%;height:auto;
  margin:calc(var(--lw) * -.06) auto 0;   /* top glow tucks up (logo sits higher); no negative bottom so the tagline never cuts into the emblem ring */
  user-select:none;-webkit-user-drag:none;pointer-events:none;
}
.arc-inner .starforge-tagline,.mc-inner .starforge-tagline{position:relative;z-index:1}
.mc-inner .starforge-tagline{margin-top:8px}
@container scr (min-width: 761px) {
  .sf-logo-img{--lw:min(54cqw,760px,calc(100cqh * .86))}   /* wider, bigger logo on desktop (shrinks a little on short screens so the frames always fit) */
  .arc-inner .starforge-tagline{margin-top:clamp(10px,1.6cqh,18px)}
}

/* start screen: no scrollbar (it shifts everything off-centre) */
.arc-inner .overlay.login{scrollbar-width:none}
.arc-inner .overlay.login::-webkit-scrollbar{display:none}

/* compact, even spacing inside the two frames (3 fields + buttons + note must fit without touching the bottom edge) */
@container scr (min-width: 761px) {
  .arc-inner .overlay.login .card{padding:clamp(28px,4.2cqh,40px) 28px clamp(14px,2.2cqh,22px)}
  .arc-inner .overlay.login .card h2{margin-bottom:clamp(6px,1.1cqh,12px)}
  .arc-inner .overlay .card .field{margin-bottom:clamp(6px,1cqh,10px)}
  .arc-inner .overlay .card .field span{margin-bottom:4px;font-size:14px}
  .arc-inner .overlay .card .field input{padding:clamp(6px,1cqh,9px) 14px;font-size:18px}
  .arc-inner .overlay .card .launch{margin-top:clamp(6px,1cqh,10px);min-height:40px}
  .arc-inner .overlay .card .btn-ghost{margin-top:8px;min-height:36px}
  .arc-inner .overlay .card .fine{margin-top:clamp(6px,1cqh,10px)}
}

/* wide screens: logo, tagline and frames each get their own row, so nothing can sit on top of the tagline */
@container scr (min-width: 1100px) {
  .arc-inner .overlay.login .wrap{
    height:100%;min-height:0;overflow:visible;
    grid-template-rows:auto auto minmax(0,1fr);
    align-content:stretch;
    padding:clamp(2px,.8cqh,10px) clamp(24px,3cqw,48px) clamp(28px,4.8cqh,46px); /* less top space so the logo sits higher; extra room at the bottom so the frame corners are never cut */
  }
  .arc-inner .logo-wrap{transform:none;position:relative;z-index:1}
  .arc-inner .starforge-tagline{position:relative;z-index:1;margin-top:clamp(12px,1.8cqh,20px)}
  .arc-inner .menu{
    grid-column:1 / -1;grid-row:3;justify-self:center;
    align-self:start;min-height:0;max-height:100%; /* start = top spacing stays exactly as it is */
    margin-top:clamp(18px,3.2cqh,34px);
    width:100%;max-width:960px;
  }
  .arc-inner .overlay.login .card{min-height:0}
}

/* start screen frames: the sign-in / pilot frame grows to fit all its content (fields, Play game, How to play, note)
   so nothing spills out of the frame; the rankings frame matches its height and its list scrolls inside */
@container scr (min-width: 761px) {
  .arc-inner .overlay.login .menu{max-height:none!important;flex:0 0 auto!important;align-items:stretch;flex-wrap:nowrap}
  .arc-inner .overlay.login .card{height:auto!important;max-height:none!important;min-height:0!important;overflow:visible}
  .arc-inner .overlay.login .card:not(.lb){justify-content:flex-start}
  .arc-inner .overlay.login .card:not(.lb) > *{flex-shrink:0}
  .arc-inner .overlay.login .card:not(.lb){padding-bottom:clamp(20px,2.8cqh,28px)}
  .arc-inner .overlay.login .card .launch{margin-top:clamp(10px,1.4cqh,14px)}
  .arc-inner .overlay.login .card .btn-ghost{margin-top:10px}
  .arc-inner .overlay.login .card .fine{margin-top:clamp(10px,1.4cqh,14px);margin-bottom:0;text-align:center;line-height:1.45}
  .arc-inner .overlay.login .lb{contain:size layout style;min-height:0!important}
  .arc-inner .overlay.login .lb .rb-scroll{flex:1 1 0;min-height:0;max-height:none!important}
}
@container scr (min-width: 1100px) {
  .arc-inner .overlay.login .wrap{height:auto!important;min-height:100%;grid-template-rows:auto auto auto!important;align-content:start}
  .arc-inner .menu{max-height:none!important;align-self:start;margin-top:clamp(16px,2.6cqh,28px)}
}
`;

interface ArcLayout {
  k: number;
  exX: number; exY: number;                 // extra chaudai / unchai jo beech ka hissa bharta hai
  mx: (x: number) => number;                // image x -> window x
  my: (y: number) => number;                // image y -> window y
  box: { left: number; top: number; width: number; height: number };
}

function arcLayout(vw: number, vh: number): ArcLayout {
  const wide = vw / vh >= AIW / AIH;
  const k = wide ? vh / AIH : vw / AIW;
  const exX = wide ? vw - AIW * k : 0;
  const exY = wide ? 0 : vh - AIH * k;
  const stretch = (v: number, [a, b]: [number, number], ex: number) => {
    if (v <= a) return v * k;
    if (v >= b) return v * k + ex;
    return a * k + ((v - a) / (b - a)) * ((b - a) * k + ex);
  };
  const mx = (x: number) => stretch(x, STX, exX);
  const my = (y: number) => stretch(y, STY, exY);
  const l = mx(HOLE.l - BLEED), t = my(HOLE.t - BLEED), r = mx(HOLE.r + 1 + BLEED), b = my(HOLE.b + 1 + BLEED);
  return { k, exX, exY, mx, my, box: { left: l, top: t, width: r - l, height: b - t } };
}

function Arcade({ children, mobile = false }: { children: React.ReactNode; mobile?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const art = useRef<HTMLImageElement | null>(null);
  const [done, setDone] = useState(false);       // video khatam -> arcade + game dikhao
  const [blocked, setBlocked] = useState(false); // browser ne autoplay roka
  const [artReady, setArtReady] = useState(false);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [fit, setFit] = useState({ s: 1, w: 0, h: 0 }); // game ka scale + virtual size

  // phone: Chrome "Desktop site" mode renders the page ~2.5x too wide -> scale the game back up
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    if (!mobile) return;
    const update = () => {
      const { width: sw, height: sh } = window.screen;
      const real = window.innerWidth <= window.innerHeight ? Math.min(sw, sh) : Math.max(sw, sh);
      const z = real > 0 ? window.innerWidth / real : 1;
      setZoom(z > 1.15 ? Math.round(z * 100) / 100 : 1);
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [mobile]);

  // after fullscreen / address-bar / orientation changes make sure everything re-measures
  useEffect(() => {
    if (!mobile) return;
    let t1 = 0, t2 = 0;
    const nudge = () => {
      window.clearTimeout(t1); window.clearTimeout(t2);
      t1 = window.setTimeout(() => window.dispatchEvent(new Event('resize')), 120);
      t2 = window.setTimeout(() => window.dispatchEvent(new Event('resize')), 500);
    };
    document.addEventListener('fullscreenchange', nudge);
    window.addEventListener('orientationchange', nudge);
    window.visualViewport?.addEventListener('resize', nudge);
    return () => {
      window.clearTimeout(t1); window.clearTimeout(t2);
      document.removeEventListener('fullscreenchange', nudge);
      window.removeEventListener('orientationchange', nudge);
      window.visualViewport?.removeEventListener('resize', nudge);
    };
  }, [mobile]);

  // phone: first tap -> real full screen (browsers only allow it after a user gesture)
  useEffect(() => {
    if (!mobile) return;
    const goFull = () => {
      if (inDesktopSiteMode()) return; // would push the game into a small box in a corner
      const el = document.documentElement;
      if (!document.fullscreenElement && el.requestFullscreen) {
        void el.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions).catch(() => undefined);
      }
    };
    window.addEventListener('pointerup', goFull, { once: true });
    return () => window.removeEventListener('pointerup', goFull);
  }, [mobile]);

  // arcade image load
  useEffect(() => {
    let alive = true;
    const img = new Image();
    img.onload = () => { if (alive) { art.current = img; setArtReady(true); } };
    img.onerror = () => { if (alive) setArtReady(true); }; // file na mile to bhi game dikhao
    img.src = ARCADE_IMG;
    return () => { alive = false; };
  }, []);

  // window ka size
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => setSize((p) => (p.w === el.clientWidth && p.h === el.clientHeight ? p : { w: el.clientWidth, h: el.clientHeight }));
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const lay = useMemo(() => (size.w && size.h ? arcLayout(size.w, size.h) : null), [size.w, size.h]);

  // frame ko canvas pe 3 hisson me banao (sirf resize pe, game ke dauran koi kharch nahi)
  useEffect(() => {
    const c = cv.current;
    const img = art.current;
    if (!c || !img || !lay) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(size.w * dpr), ch = Math.round(size.h * dpr);
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    const g = c.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, cw, ch);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    const wide = lay.exX > 0.5;
    const tall = lay.exY > 0.5;
    const iw = img.naturalWidth || AIW, ih = img.naturalHeight || AIH;
    const sx = iw / AIW, sy = ih / AIH; // agar image ka size alag ho
    const slice = (x0: number, x1: number, y0: number, y1: number, dx0: number, dx1: number, dy0: number, dy1: number) => {
      const X0 = Math.round(dx0 * dpr), X1 = Math.round(dx1 * dpr), Y0 = Math.round(dy0 * dpr), Y1 = Math.round(dy1 * dpr);
      if (X1 <= X0 || Y1 <= Y0) return;
      g.drawImage(img, x0 * sx, y0 * sy, (x1 - x0) * sx, (y1 - y0) * sy, X0, Y0, X1 - X0, Y1 - Y0);
    };
    if (wide || !tall) {
      const [a, b] = STX;
      slice(0, a, 0, AIH, 0, lay.mx(a), 0, size.h);
      slice(a, b, 0, AIH, lay.mx(a), lay.mx(b), 0, size.h);
      slice(b, AIW, 0, AIH, lay.mx(b), size.w, 0, size.h);
    } else {
      const [a, b] = STY;
      slice(0, AIW, 0, a, 0, size.w, 0, lay.my(a));
      slice(0, AIW, a, b, 0, size.w, lay.my(a), lay.my(b));
      slice(0, AIW, b, AIH, 0, size.w, lay.my(b), size.h);
    }
  }, [lay, size.w, size.h, artReady]);

  // screen box ka size naapo: chhota ho to game ko scale-down karo taaki kuch kate nahi
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      const s = mobile ? zoom : Math.min(1, h / MIN_H); // phone: 1:1 (the phone layout is made for it), desktop: shrink on short windows
      setFit((p) => (p.s === s && Math.abs(p.w - w / s) < 0.5 && Math.abs(p.h - h / s) < 0.5 ? p : { s, w: w / s, h: h / s }));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, [mobile, zoom]);

  // size badle to game engine ko resize event bhejo
  useEffect(() => {
    const id = requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    return () => cancelAnimationFrame(id);
  }, [fit.s, fit.w, fit.h, lay]);

  // page khulte hi video: pehle sound ke saath, roka gaya to muted
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    const webm = v.canPlayType('video/webm; codecs="vp9, opus"');
    v.src = mobile ? (webm ? INTRO_MOBILE_WEBM : INTRO_MOBILE_MP4) : webm ? INTRO_WEBM : INTRO_MP4;
    v.muted = false;
    v.play().catch(() => {
      v.muted = true;
      v.play().catch(() => setBlocked(true));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- source is chosen once, when the intro starts
  }, []);

  const skip = () => {
    video.current?.pause();
    setDone(true);
  };

  const fade = 'opacity .7s ease';
  const ready = done && artReady;

  const boxStyle: React.CSSProperties = {
    position: 'absolute',
    left: lay?.box.left ?? 0,
    top: lay?.box.top ?? 0,
    width: lay?.box.width ?? 0,
    height: lay?.box.height ?? 0,
    overflow: 'hidden',
    isolation: 'isolate',
    background: '#000',
    opacity: ready ? 1 : 0,
    transition: fade,
    pointerEvents: ready ? 'auto' : 'none',
  };

  const innerStyle = {
    position: 'absolute',
    left: 0,
    top: 0,
    width: fit.w || '100%',
    height: fit.h || '100%',
    transform: fit.s !== 1 ? `scale(${fit.s})` : undefined, // < 1 = shrink (desktop), > 1 = phone "Desktop site" mode
    transformOrigin: '0 0',
    containerType: 'size',
    containerName: 'scr',
    '--safe-x': `${SAFE_X * fit.w}px`,
    '--safe-y': `${SAFE_Y * fit.h}px`,
    ...(mobile ? { '--pad': '16px', '--padx': '16px' } : null),
  } as React.CSSProperties;

  return (
    <div ref={root} style={{ position: 'absolute', inset: 0, background: FRAME_BG, overflow: 'hidden' }}>
      <style>{ARC_CSS}</style>

      {/* 1) game (frame ke neeche, transparent screen se dikhta hai) */}
      <div ref={box} style={boxStyle}>
        <div className={mobile ? 'mc-inner' : 'arc-inner'} style={innerStyle}>
          {children}
        </div>
      </div>

      {/* 2) arcade frame: poori window, game ke upar. Screen transparent hai -> kinare sharp */}
      <canvas
        ref={cv}
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          opacity: ready ? 1 : 0,
          transition: fade,
        }}
      />

      {/* 3) intro video: poori screen cover karti hai (koi khali patti nahi), khatam hone par fade out */}
      <video
        ref={video}
        playsInline
        preload="auto"
        onPlay={() => setBlocked(false)}
        onEnded={() => setDone(true)}
        onError={() => setDone(true)} // file na mile to seedha game dikha do
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: mobile ? 'contain' : 'cover', // phone portrait: show the whole video, nothing cropped
          objectPosition: 'center',
          opacity: done ? 0 : 1,
          transition: fade,
          pointerEvents: 'none',
        }}
      />

      {!done && (
        <button
          onClick={skip}
          style={{
            position: 'absolute',
            right: 16,
            bottom: 16,
            zIndex: 5,
            padding: '8px 16px',
            background: 'rgba(0,0,0,.55)',
            border: '1px solid rgba(255,255,255,.4)',
            color: '#fff',
            fontSize: 12,
            letterSpacing: '.14em',
            textTransform: 'uppercase',
          }}
        >
          Skip ›
        </button>
      )}

      {!done && blocked && (
        <button
          onClick={() => {
            const v = video.current;
            if (v) {
              v.muted = false;
              void v.play().then(() => setBlocked(false)).catch(() => skip());
            }
          }}
          style={{
            position: 'absolute',
            left: '50%',
            top: '50%',
            transform: 'translate(-50%, -50%)',
            zIndex: 5,
            padding: '14px 28px',
            background: 'rgba(0,0,0,.65)',
            border: '1px solid rgba(255,200,120,.8)',
            color: '#ffe4b0',
            fontSize: 16,
            letterSpacing: '.1em',
            textTransform: 'uppercase',
          }}
        >
          ▶ Tap to start
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Mobile console (portrait phones only)                               */
/* Desktop / landscape keep the <Arcade> shell above, untouched.       */
/* The game runs inside the yellow screen of the console image.        */
/*                                                                     */
/* public/ me ye file chahiye:                                         */
/*   /console-mobile.webp   (console frame, screen is TRANSPARENT)     */
/* ------------------------------------------------------------------ */

// Portrait phones / narrow windows get the console. Everything else gets <Arcade>.
const MOBILE_Q = '(max-width: 820px) and (max-aspect-ratio: 1/1)';

// A phone is a phone even in Chrome's "Desktop site" mode: that mode fakes a wide page
// (~980px) and a desktop user-agent, but the real screen size stays the same.
const PHONE_MAX = 600; // short side of the real screen, in CSS px (phones ~360-430, tablets 744+)
function isPhone() {
  const touch = navigator.maxTouchPoints > 0 || window.matchMedia('(pointer: coarse)').matches;
  const short = Math.min(window.screen.width, window.screen.height);
  return touch && short > 0 && short <= PHONE_MAX;
}
// Chrome "Desktop site" mode on a phone: page is laid out ~2.5x too wide. Real fullscreen
// shrinks the whole page into a corner in this mode, so we never request it there.
function inDesktopSiteMode() {
  const { width: sw, height: sh } = window.screen;
  const real = window.innerWidth <= window.innerHeight ? Math.min(sw, sh) : Math.max(sw, sh);
  return real > 0 && window.innerWidth / real > 1.15 && isPhone();
}
const wantsMobileShell = () => isPhone() || window.matchMedia(MOBILE_Q).matches;

/* ------------------------------------------------------------------ */
/* Main component                                                      */
/* ------------------------------------------------------------------ */

function GameInner({ mobile }: { mobile: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<Engine | null>(null);

  const [hud, setHud] = useState<HudState>(initial);

  // The engine reports its HUD every frame. Re-rendering React that often causes lag,
  // so we only push to React ~11x/second, except when something important changes.
  const hudLatest = useRef<HudState>(initial);
  const hudLast = useRef(0);
  const hudTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pushHud = useCallback((arg: HudState | ((p: HudState) => HudState)) => {
    const prev = hudLatest.current;
    const next = typeof arg === 'function' ? arg(prev) : arg;
    hudLatest.current = next;
    const urgent =
      next.phase !== prev.phase || next.lv !== prev.lv || next.banner !== prev.banner ||
      next.bossId !== prev.bossId || (next.boss >= 0) !== (prev.boss >= 0) ||
      next.newBest !== prev.newBest || next.combo !== prev.combo ||
      next.boost !== prev.boost || next.shield !== prev.shield;
    const flush = () => {
      if (hudTimer.current) { clearTimeout(hudTimer.current); hudTimer.current = null; }
      hudLast.current = performance.now();
      setHud(hudLatest.current);
    };
    if (urgent || performance.now() - hudLast.current > 90) flush();
    else if (!hudTimer.current) hudTimer.current = setTimeout(flush, 90);
  }, []);
  useEffect(() => () => { if (hudTimer.current) clearTimeout(hudTimer.current); }, []);
  const [sound, setSound] = useState(false);
  const [full, setFull] = useState(false);

  const [player, setPlayer] = useState<Player | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Player>({ name: '', email: '', phone: '' });
  const [errors, setErrors] = useState<Partial<Player>>({});
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');

  const [save, setSave] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [board, setBoard] = useState<BoardRow[]>([]);
  const [rank, setRank] = useState<RankInfo | null>(null);
  const [how, setHow] = useState<null | { mode: 'start'; profile: Profile } | { mode: 'info' }>(null);

  const latest = useRef({ hud, player, profile });
  latest.current = { hud, player, profile };
  const runRef = useRef<{ score: number; sector: number; player: Player; prevBest: number } | null>(null);

  const loadBoard = useCallback(async () => {
    try {
      setBoard(await fetchBoard());
    } catch (error) {
      console.error('Leaderboard error:', error);
      setBoard([]);
    }
  }, []);

  const begin = useCallback((p: Profile) => {
    setProfile(p);
    setSave('idle');
    setRank(null);
    engine.current?.setBest(p.best);
    engine.current?.start(RESUME_FROM_SAVED ? p.score : 0);
  }, []);

  const seenKey = (email: string) => `starforge-howto:${email}`;
  const launch = useCallback((p: Profile) => {
    let seen = false;
    try { seen = localStorage.getItem(seenKey(p.email)) === '1'; } catch { /* ignore */ }
    if (seen) begin(p);
    else setHow({ mode: 'start', profile: p });
  }, [begin]);

  const closeHow = () => {
    if (how?.mode === 'start') {
      try { localStorage.setItem(seenKey(how.profile.email), '1'); } catch { /* ignore */ }
      const p = how.profile;
      setHow(null);
      begin(p);
    } else {
      setHow(null);
    }
  };

  useEffect(() => {
    if (!canvas.current) return;
    let active = true;
    const e = new Engine(canvas.current, pushHud as unknown as typeof setHud);
    engine.current = e;
    void loadBoard();

    try {
      const raw = localStorage.getItem('nebula-player');
      if (raw) {
        const p = JSON.parse(raw) as Player;
        if (p.name && p.email) {
          setPlayer(p);
          setForm({ ...p, phone: p.phone ?? '' });
          post<{ profile: Profile }>('/api/player', p)
            .then((d) => {
              if (!active) return;
              setProfile(d.profile);
              e.setBest(d.profile.best);
            })
            .catch((error) => { if (active) console.error('Player loading error:', error); });
        }
      }
    } catch (error) {
      console.error('Local storage error:', error);
    }

    const fs = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', fs);
    return () => {
      active = false;
      e.destroy();
      if (engine.current === e) engine.current = null;
      document.removeEventListener('fullscreenchange', fs);
    };
  }, [loadBoard, pushHud]);

  /* ---- save the run, then work out the rank before / after ---- */
  const finishRun = useCallback(async () => {
    const run = runRef.current;
    if (!run) return;
    setSave('saving');
    setRank(null);
    try {
      const before = await fetchBoard().catch(() => null);
      const d = await post<{ profile: Profile }>('/api/score', {
        ...run.player, score: run.score, sector: run.sector,
      });
      setProfile(d.profile);
      setSave('saved');
      const after = await fetchBoard().catch(() => null);
      if (after) {
        setBoard(after);
        setRank({
          prevRank: run.prevBest > 0 && before ? rankOf(run.prevBest, before) : null,
          newRank: rankOf(d.profile.best, after),
          newBest: d.profile.best,
          total: after.length,
          top: after.slice(0, BOARD_SIZE),
          cutoff: after.length >= BOARD_SIZE ? after[BOARD_SIZE - 1].score : null,
        });
      }
    } catch (error) {
      console.error('Score saving error:', error);
      setSave('error');
    }
  }, []);

  useEffect(() => {
    if (hud.phase !== 'over') return;
    const { hud: h, player: p, profile: pr } = latest.current;
    if (!p) return;
    runRef.current = { score: h.score, sector: h.lv + 1, player: p, prevBest: pr?.best ?? 0 };
    void finishRun();
  }, [hud.phase, finishRun]);

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (busy) return;
    const clean: Player = { name: form.name.trim(), email: form.email.trim().toLowerCase(), phone: (form.phone ?? '').replace(/\D/g, '') };
    const er: Partial<Player> = {};
    if (clean.name.length < 2) er.name = 'Enter your name';
    if (!EMAIL.test(clean.email)) er.email = 'Enter a valid email';
    if (!/^\d{10}$/.test(clean.phone ?? '')) er.phone = 'Enter a valid 10-digit mobile number';
    setErrors(er);
    setFormError('');
    if (Object.keys(er).length) return;

    setBusy(true);
    try {
      const d = await post<{ profile: Profile }>('/api/player', clean);
      try { localStorage.setItem('nebula-player', JSON.stringify(clean)); } catch { /* ignore */ }
      setPlayer(clean);
      setEditing(false);
      setProfile(d.profile);
      launch(d.profile);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not connect. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const toggleFull = () => {
    if (!document.fullscreenElement && mobile && inDesktopSiteMode()) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  };

  const sec = SECTORS[hud.lv];
  const playing = hud.phase === 'playing' || hud.phase === 'paused';
  const showForm = !player || editing || !profile;

  const lo = THRESH[hud.lv];
  const hi = THRESH[hud.lv + 1];
  const prog = hi !== undefined ? clamp((hud.score - lo) / (hi - lo), 0, 1) : 1;
  const toNext = hi !== undefined ? Math.max(0, hi - hud.score) : 0;

  const myBest = profile?.best ?? 0;
  const myRank = rankOf(myBest, board);
  const meOnBoard = profile ? { name: profile.name, score: profile.best } : null;

  const field = (k: keyof Player, label: string, type: string, ac: string, ph: string) => (
    <label className="field">
      <span>{label}</span>
      <input
        type={type}
        autoComplete={ac}
        placeholder={ph}
        value={form[k] ?? ''}
        {...(k === 'phone' ? { inputMode: 'numeric' as const, maxLength: 10, pattern: '[0-9]*' } : null)}
        aria-invalid={Boolean(errors[k])}
        onChange={(e) => {
          setForm({ ...form, [k]: k === 'phone' ? e.target.value.replace(/\D/g, '').slice(0, 10) : e.target.value });
          if (errors[k]) setErrors({ ...errors, [k]: undefined });
        }}
      />
      {errors[k] && <em role="alert">{errors[k]}</em>}
    </label>
  );

  return (
    <main
      className="stage"
      data-theme={THEME}
      style={{ ['--sec' as string]: sec.a, ['--sec2' as string]: sec.b }}
    >
      <Arcade mobile={mobile}>
      <canvas ref={canvas} className="canvas" aria-label="STARFORGE game board" />

      {(hud.phase !== 'playing' || how) && <Backdrop solid={hud.phase === 'ready'} />}

      {playing && (
        <>
          <header className="hud">
            <div className="glass score">
              <span className="lbl">Score</span>
              <strong>{pad(hud.score)}</strong>
              <span className="hi">Highest {pad(Math.max(hud.best, hud.score))}</span>
            </div>

            {hud.combo > 1 && <div key={hud.combo} className="combo">×{hud.combo}</div>}

            <div className="spacer" />

            <div className="hud-tools">
            <button className="icon" onClick={() => engine.current?.togglePause()} aria-label="Pause">
              {hud.phase === 'paused' ? '▶' : '❚❚'}
            </button>
            <button
              className="icon"
              onClick={() => { engine.current?.setSound(!sound); setSound(!sound); }}
              aria-label="Toggle sound"
            >
              {sound ? '♪' : '✕'}
            </button>
            <button className="icon fs" onClick={toggleFull} aria-label="Toggle full screen">
              {full ? '⤡' : '⤢'}
            </button>
            </div>
          </header>

          <div className="mid">
            <div className="panel">
              <Deco />
              <div className="sector-row">
                <span className="sector-badge">{hud.lv + 1}</span>
                <div className="sector-name">
                  <small>Sector {hud.lv + 1} of {SECTORS.length}</small>
                  <b>{sec.name}</b>
                </div>
                <span className="sector-next">{hi !== undefined ? `${toNext.toLocaleString()} to next` : 'Final sector'}</span>
              </div>
              <div className="bar sbar" role="progressbar" aria-label="Sector progress" aria-valuenow={Math.round(prog * 100)} aria-valuemin={0} aria-valuemax={100}>
                <div style={{ width: `${prog * 100}%` }} />
              </div>
            </div>

            {hud.boss >= 0 && (
              <div className="boss">
                <span>{BOSS_NAMES[hud.bossId] ?? 'Warlord'}</span>
                <div className="bar"><div style={{ width: `${hud.boss * 100}%` }} /></div>
              </div>
            )}

            {(hud.boost > 0 || hud.shield > 0) && (
              <div className="timers">
                {hud.boost > 0 && <span><Icon d={ICON.bolt} size={13} />Triple shot {hud.boost}s</span>}
                {hud.shield > 0 && <span className="sh"><Icon d={ICON.shield} size={13} />Shield {hud.shield}s</span>}
              </div>
            )}
          </div>

          {!mobile && (
            <div className={`panel hull-dock${hud.hp < 30 ? ' danger' : ''}${hud.shield > 0 ? ' shielded' : ''}`}>
              <Deco />
              <span className="hl">Hull</span>
              <div className="bar hullbar" role="progressbar" aria-label="Hull" aria-valuenow={hud.hp} aria-valuemin={0} aria-valuemax={100}>
                <div className={hud.hp < 30 ? 'low' : ''} style={{ transform: `scaleX(${clamp(hud.hp, 0, 100) / 100})` }} />
              </div>
              <b>{hud.hp}%</b>
            </div>
          )}

          {mobile && (
            <div className="mc-hull" aria-hidden="true">
              <span>HULL</span>
              <div className="bar hullbar"><div className={hud.hp < 30 ? 'low' : ''} style={{ width: `${hud.hp}%` }} /></div>
              <b>{hud.hp}%</b>
            </div>
          )}

          {hud.banner && (
            <div key={hud.lv} className="banner">
              <small>Sector {hud.lv + 1}</small>
              <strong>{sec.name}</strong>
            </div>
          )}
        </>
      )}

      {hud.phase === 'paused' && (
        <div className="overlay dim">
          <div className="wrap">
            <h2 className="card-title">Paused</h2>
            <div className="btnrow center">
              <button className="launch" onClick={() => engine.current?.togglePause()}>Resume</button>
              <button className="btn-ghost" onClick={() => engine.current?.toMenu()}>Main menu</button>
            </div>
          </div>
        </div>
      )}

      {hud.phase === 'ready' && (
        <div className={`overlay login${showForm ? '' : ' has-pilot'}`}>
          <BackToTechnex />
          <div className="wrap">
            <div className="logo-wrap">
              <span className="sf-halo" aria-hidden="true" />
              <span className="sf-line l" aria-hidden="true" />
              <h1 className="logo sf-text">
                Starforge
                <svg className="sf-star big" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 0C12.9 8 16 11.1 24 12C16 12.9 12.9 16 12 24C11.1 16 8 12.9 0 12C8 11.1 11.1 8 12 0Z" /></svg>
                <svg className="sf-star small" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 0C12.9 8 16 11.1 24 12C16 12.9 12.9 16 12 24C11.1 16 8 12.9 0 12C8 11.1 11.1 8 12 0Z" /></svg>
              </h1>
              <span className="sf-line r" aria-hidden="true" />
            </div>
            <p className="sub starforge-tagline"><span>Forge Your Destiny</span></p>

            <div className="menu">
              {showForm ? (
                <form className="glass card" onSubmit={submit} noValidate>
                  <span className="ctag">Sign in</span>
                  <Deco />
                  <h2>Enter your details to fly</h2>
                  {field('name', 'Name', 'text', 'name', 'Your name')}
                  {field('email', 'Email', 'email', 'email', 'you@example.com')}
                  {field('phone', 'Mobile number', 'tel', 'tel', '10-digit mobile number')}
                  {formError && <p className="err" role="alert">{formError}</p>}
                  <button className="launch" type="submit" disabled={busy}>{busy ? 'Connecting…' : 'Play game'}</button>
                  <button type="button" className="btn-ghost sm" onClick={() => setHow({ mode: 'info' })}>How to play</button>
                  <p className="fine">Your progress and scores are saved to your email.</p>
                </form>
              ) : (
                <div className="glass card">
                  <span className="ctag">Pilot</span>
                  <Deco />
                  <h2>Welcome back, {profile!.name.split(' ')[0]}</h2>
                  <div className="stats">
                    <div><span>Highest score</span><strong>{pad(profile!.best)}</strong></div>
                    <div>
                      <span>{RESUME_FROM_SAVED ? 'Continue from' : 'Plays'}</span>
                      <strong>{RESUME_FROM_SAVED ? pad(profile!.score) : profile!.plays}</strong>
                    </div>
                  </div>
                  {myRank != null && (
                    <div className="myrank">
                      <span>Your rank</span><strong>#{myRank}</strong><small>of {board.length}</small>
                    </div>
                  )}
                  <button className="launch" onClick={() => launch(profile!)}>Play game</button>
                  <button className="btn-ghost sm" onClick={() => setHow({ mode: 'info' })}>How to play</button>
                  <button className="link" onClick={() => setEditing(true)}>Not you? Change player</button>
                </div>
              )}

              <div className="glass card lb">
                <span className="ctag">Rankings</span>
                <Deco />
                <h2>Scoreboard<small>Top {BOARD_SIZE}</small></h2>
                {board.length > 0 ? (
                  <RankBoard rows={board} me={meOnBoard} maxHeight={330} />
                ) : (
                  <p className="fine">No scores yet. Be the first.</p>
                )}
                {myRank != null && myRank > BOARD_SIZE && profile && (
                  <div className="pinned">
                    <span className="rk">{myRank}</span><b>{profile.name}</b><em>YOU</em><i>{pad(profile.best)}</i>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {hud.phase === 'over' && (
        <GameOverView
          score={hud.score}
          best={hud.best}
          lvIndex={hud.lv}
          newBest={hud.newBest}
          save={save}
          rank={rank}
          meName={player?.name ?? profile?.name ?? 'You'}
          onAgain={() => profile && begin(profile)}
          onMenu={() => engine.current?.toMenu()}
          onRetry={() => void finishRun()}
        />
      )}

      {how && (
        <HowTo
          onClose={closeHow}
          cta={how.mode === 'start' ? 'Got it — launch!' : 'Close'}
        />
      )}
      </Arcade>
    </main>
  );
}

/* ------------------------------------------------------------------ */
/* Entry: phone -> console frame, everything else -> arcade (as before) */
/* ------------------------------------------------------------------ */

export default function Game() {
  const [mobile, setMobile] = useState<boolean | null>(null);

  useEffect(() => {
    const mq = window.matchMedia(MOBILE_Q);
    const sync = () => setMobile(wantsMobileShell());
    sync();
    mq.addEventListener('change', sync);
    window.addEventListener('resize', sync);
    return () => {
      mq.removeEventListener('change', sync);
      window.removeEventListener('resize', sync);
    };
  }, []);

  // first paint (server + first client render): plain dark screen, no flash of the wrong layout
  if (mobile === null) return <main className="stage" style={{ background: FRAME_BG }} />;

  return <GameInner key={mobile ? 'mobile' : 'desktop'} mobile={mobile} />;
}