'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Engine, SECTORS, THRESH, type HudState } from '@/lib/engine';

const RESUME_FROM_SAVED = true;
/** Look of the whole game UI: 'gold' (default) or 'violet' */
const THEME: 'gold' | 'violet' = 'gold';
const BOARD_SIZE = 50;
const ROW_H = 54;
const BOSS_NAMES = ['Juggernaut', 'Siege Titan', 'Warlord'];

interface Player { name: string; email: string }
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
};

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
        <h2 id="how-title" className="card-title">How to play</h2>
        <p className="sub">Survive the sectors. Destroy everything. Climb the board.</p>

        <div className="how-grid">
          <article className="card how">
            <span className="ctag">Controls</span>
            <h3><span className="hn">1</span>Controls</h3>
            <ul>
              <li><b>Phone / tablet</b> — touch and drag. Your ship follows your finger.</li>
              <li><b>Computer</b> — move the mouse, or use <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / arrow keys.</li>
              <li>Your ship <b>fires automatically</b>. Pause with <kbd>P</kbd>, <kbd>Esc</kbd> or the ❚❚ button.</li>
            </ul>
          </article>

          <article className="card how">
            <span className="ctag">Scoring</span>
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
            <h3><span className="hn">3</span>Pickups</h3>
            <ul className="picks">
              <li><span className="pk"><Icon d={ICON.cross} /></span><div><b>Repair gem</b><small>Restores 30 hull.</small></div></li>
              <li><span className="pk"><Icon d={ICON.bolt} /></span><div><b>Bolt gem</b><small>Triple shot for 10 seconds.</small></div></li>
              <li><span className="pk"><Icon d={ICON.shield} /></span><div><b>Shield gem</b><small>Blocks all damage for 8 seconds.</small></div></li>
            </ul>
          </article>

          <article className="card how">
            <span className="ctag">Threats</span>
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
      <div className="wrap">
        <h2 className="card-title">Ship destroyed</h2>
        <p className="sub">Reached sector {lvIndex + 1} · {sec.name}</p>

        <div className="over-grid">
          <section className="card result-card">
            <span className="ctag">Mission report</span>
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
            <h2>Top {BOARD_SIZE}<small>{rank ? `${rank.total} pilots` : ''}</small></h2>
            {rank ? (
              <>
                <RankBoard rows={rank.top} me={inTop ? me : null} fromIndex={fromIndex} animate={inTop} maxHeight={420} />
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
/* Main component                                                      */
/* ------------------------------------------------------------------ */

export default function Game() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<Engine | null>(null);

  const [hud, setHud] = useState<HudState>(initial);
  const [sound, setSound] = useState(false);
  const [full, setFull] = useState(false);

  const [player, setPlayer] = useState<Player | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Player>({ name: '', email: '' });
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
    const e = new Engine(canvas.current, setHud);
    engine.current = e;
    void loadBoard();

    try {
      const raw = localStorage.getItem('nebula-player');
      if (raw) {
        const p = JSON.parse(raw) as Player;
        if (p.name && p.email) {
          setPlayer(p);
          setForm(p);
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
  }, [loadBoard]);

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
    const clean: Player = { name: form.name.trim(), email: form.email.trim().toLowerCase() };
    const er: Partial<Player> = {};
    if (clean.name.length < 2) er.name = 'Enter your name';
    if (!EMAIL.test(clean.email)) er.email = 'Enter a valid email';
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
        value={form[k]}
        aria-invalid={Boolean(errors[k])}
        onChange={(e) => {
          setForm({ ...form, [k]: e.target.value });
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
      <canvas ref={canvas} className="canvas" aria-label="STARFORGE game board" />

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
          </header>

          <div className="mid">
            <div className="panel">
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

              <div className="hull-row">
                <span className="hl">HULL</span>
                <div className="bar hullbar" role="progressbar" aria-label="Hull" aria-valuenow={hud.hp} aria-valuemin={0} aria-valuemax={100}>
                  <div className={hud.hp < 30 ? 'low' : ''} style={{ width: `${hud.hp}%` }} />
                </div>
                <b>{hud.hp}%</b>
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
        <div className="overlay login">
          <div className="wrap">
            <div className="event-branding">
              <img className="technex-brand" src="/technex-logo-hd.webp" alt="TECHNEX 2026" />
              <img className="edition-brand" src="/logo_topnav_20th.webp" alt="20th Edition" />
            </div>
            <div className="presents"><span>Presents</span></div>
            <h1 className="logo">STARFORGE</h1>
            <p className="sub starforge-tagline"><span>Forge Your Destiny</span></p>

            <div className="menu">
              {showForm ? (
                <form className="glass card" onSubmit={submit} noValidate>
                  <span className="ctag">Sign in</span>
                  <h2>Enter your details to fly</h2>
                  {field('name', 'Name', 'text', 'name', 'Your name')}
                  {field('email', 'Email', 'email', 'email', 'you@example.com')}
                  {formError && <p className="err" role="alert">{formError}</p>}
                  <button className="launch" type="submit" disabled={busy}>{busy ? 'Connecting…' : 'Play game'}</button>
                  <button type="button" className="btn-ghost sm" onClick={() => setHow({ mode: 'info' })}>How to play</button>
                  <p className="fine">Your progress and scores are saved to your email.</p>
                </form>
              ) : (
                <div className="glass card">
                  <span className="ctag">Pilot</span>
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

            <div className="chips">
              <span><b>6</b> Sectors</span>
              <span><b>3</b> Bosses</span>
              <span>Top <b>50</b> Board</span>
            </div>

            <p className="hint">Drag or use WASD to steer. Your ship fires on its own.</p>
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
    </main>
  );
}