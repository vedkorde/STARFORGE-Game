
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Engine, SECTORS, type HudState } from '@/lib/engine';

const RESUME_FROM_SAVED = true;

interface Player {
  name: string;
  email: string;
}

interface Profile {
  name: string;
  email: string;
  score: number;
  best: number;
  plays: number;
}

interface BoardRow {
  name: string;
  score: number;
  sector: number;
}

const initial: HudState = {
  score: 0,
  best: 0,
  hp: 100,
  lv: 0,
  combo: 1,
  boost: 0,
  shield: 0,
  boss: -1,
  banner: false,
  phase: 'ready',
  newBest: false,
};

const pad = (n: number) => String(n).padStart(6, '0');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });

  const d = await r.json().catch(() => ({}));

  if (!r.ok) {
    throw new Error(
      (d as { error?: string }).error || 'Something went wrong'
    );
  }

  return d as T;
}

export default function Game() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<Engine | null>(null);

  const [hud, setHud] = useState<HudState>(initial);
  const [sound, setSound] = useState(false);
  const [full, setFull] = useState(false);

  const [player, setPlayer] = useState<Player | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [editing, setEditing] = useState(false);

  const [form, setForm] = useState<Player>({
    name: '',
    email: '',
  });

  const [errors, setErrors] = useState<Partial<Player>>({});
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');

  const [save, setSave] = useState<
    'idle' | 'saving' | 'saved' | 'error'
  >('idle');

  const [board, setBoard] = useState<BoardRow[]>([]);

  const latest = useRef({ hud, player });
  latest.current = { hud, player };

  const loadBoard = useCallback(async () => {
    try {
      const response = await fetch('/api/leaderboard', {
        cache: 'no-store',
      });

      if (!response.ok) {
        throw new Error('Could not load leaderboard');
      }

      const data = await response.json();

      setBoard(
        Array.isArray(data?.top) ? data.top : []
      );
    } catch (error) {
      console.error('Leaderboard error:', error);
      setBoard([]);
    }
  }, []);

  const begin = useCallback((p: Profile) => {
    setProfile(p);
    setSave('idle');

    engine.current?.setBest(p.best);

    engine.current?.start(
      RESUME_FROM_SAVED ? p.score : 0
    );
  }, []);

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
            .catch((error) => {
              if (!active) return;

              console.error('Player loading error:', error);
            });
        }
      }
    } catch (error) {
      console.error('Local storage error:', error);
    }

    const fs = () => {
      setFull(Boolean(document.fullscreenElement));
    };

    document.addEventListener('fullscreenchange', fs);

    return () => {
      active = false;
      e.destroy();

      if (engine.current === e) {
        engine.current = null;
      }

      document.removeEventListener('fullscreenchange', fs);
    };
  }, [loadBoard]);

  useEffect(() => {
    if (hud.phase !== 'over') return;

    const { hud: h, player: p } = latest.current;

    if (!p) return;

    setSave('saving');

    post<{ profile: Profile }>('/api/score', {
      ...p,
      score: h.score,
      sector: h.lv + 1,
    })
      .then((d) => {
        setProfile(d.profile);
        setSave('saved');
        void loadBoard();
      })
      .catch((error) => {
        console.error('Score saving error:', error);
        setSave('error');
      });
  }, [hud.phase, loadBoard]);

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();

    if (busy) return;

    const clean: Player = {
      name: form.name.trim(),
      email: form.email.trim().toLowerCase(),
    };

    const er: Partial<Player> = {};

    if (clean.name.length < 2) {
      er.name = 'Enter your name';
    }

    if (!EMAIL.test(clean.email)) {
      er.email = 'Enter a valid email';
    }

    setErrors(er);
    setFormError('');

    if (Object.keys(er).length) return;

    setBusy(true);

    try {
      const d = await post<{ profile: Profile }>(
        '/api/player',
        clean
      );

      try {
        localStorage.setItem(
          'nebula-player',
          JSON.stringify(clean)
        );
      } catch {
      }

      setPlayer(clean);
      setEditing(false);
      begin(d.profile);
    } catch (e) {
      setFormError(
        e instanceof Error
          ? e.message
          : 'Could not connect. Try again.'
      );
    } finally {
      setBusy(false);
    }
  };

  const toggleFull = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void document.documentElement
        .requestFullscreen?.()
        .catch(() => undefined);
    }
  };

  const sec = SECTORS[hud.lv];

  const playing =
    hud.phase === 'playing' ||
    hud.phase === 'paused';

  const showForm = !player || editing || !profile;

  const field = (
    k: keyof Player,
    label: string,
    type: string,
    ac: string,
    ph: string
  ) => (
    <label className="field">
      <span>{label}</span>

      <input
        type={type}
        autoComplete={ac}
        placeholder={ph}
        value={form[k]}
        aria-invalid={Boolean(errors[k])}
        onChange={(e) => {
          setForm({
            ...form,
            [k]: e.target.value,
          });

          if (errors[k]) {
            setErrors({
              ...errors,
              [k]: undefined,
            });
          }
        }}
      />

      {errors[k] && (
        <em role="alert">{errors[k]}</em>
      )}
    </label>
  );

  const boardList = (rows: BoardRow[]) => (
    <ol className="board">
      {rows.map((r, i) => (
        <li key={i} className={`r${i + 1}`}>
          <span>{i + 1}</span>
          <b>{r.name}</b>
          <small>S{r.sector}</small>
          <i>{pad(r.score)}</i>
        </li>
      ))}
    </ol>
  );

  return (
    <main
      className="stage"
      style={{
        ['--sec' as string]: sec.a,
        ['--sec2' as string]: sec.b,
      }}
    >
      <canvas
        ref={canvas}
        className="canvas"
        aria-label="STARFORGE game board"
      />

      {playing && (
        <>
          <header className="hud">
            <div className="glass score">
              <span className="lbl">Score</span>

              <strong>{pad(hud.score)}</strong>

              <span className="hi">
                Highest {pad(Math.max(hud.best, hud.score))}
              </span>
            </div>

            {hud.combo > 1 && (
              <div key={hud.combo} className="combo">
                ×{hud.combo}
              </div>
            )}

            <div className="spacer" />

            <button
              className="icon"
              onClick={() => engine.current?.togglePause()}
              aria-label="Pause"
            >
              {hud.phase === 'paused' ? '▶' : '❚❚'}
            </button>

            <button
              className="icon"
              onClick={() => {
                engine.current?.setSound(!sound);
                setSound(!sound);
              }}
              aria-label="Toggle sound"
            >
              {sound ? '♪' : '✕'}
            </button>

            <button
              className="icon"
              onClick={toggleFull}
              aria-label="Toggle full screen"
            >
              {full ? '⤡' : '⤢'}
            </button>
          </header>

          <div className="mid">
            <div className="sector">
              <em />
              Sector {hud.lv + 1} · {sec.name}
            </div>

            <div
              className="hull"
              role="progressbar"
              aria-label="Hull"
              aria-valuenow={hud.hp}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className={
                  hud.hp < 30 ? 'fill low' : 'fill'
                }
                style={{
                  width: `${hud.hp}%`,
                }}
              />
            </div>

            {hud.boss >= 0 && (
              <div className="boss">
                <span>Warlord</span>

                <div>
                  <div
                    style={{
                      width: `${hud.boss * 100}%`,
                    }}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="timers">
            {hud.boost > 0 && (
              <span>Triple shot {hud.boost}s</span>
            )}

            {hud.shield > 0 && (
              <span className="sh">
                Shield {hud.shield}s
              </span>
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

            <button
              className="launch"
              onClick={() => engine.current?.togglePause()}
            >
              Resume
            </button>
          </div>
        </div>
      )}

      {hud.phase === 'ready' && (
        <div className="overlay login">
          <div className="wrap">
            <div className="event-branding">
              <img className="technex-brand" src="/technex-logo.webp" alt="TECHNEX 2026" />
              <img className="edition-brand" src="/logo_topnav_20th.webp" alt="20th Edition" />
            </div>
            <div className="presents"><span>Presents</span></div>
            <h1 className="logo">STARFORGE</h1>

            <p className="sub starforge-tagline"><span>Forge Your Destiny</span></p>

            <div className="menu">
              {showForm ? (
                <form
                  className="glass card"
                  onSubmit={submit}
                  noValidate
                >
                  <h2>Enter your details to fly</h2>

                  {field(
                    'name',
                    'Name',
                    'text',
                    'name',
                    'Your name'
                  )}

                  {field(
                    'email',
                    'Email',
                    'email',
                    'email',
                    'you@example.com'
                  )}

                  {formError && (
                    <p className="err" role="alert">
                      {formError}
                    </p>
                  )}

                  <button
                    className="launch"
                    type="submit"
                    disabled={busy}
                  >
                    {busy ? 'Connecting…' : 'Play game'}
                  </button>

                  <p className="fine">
                    Your progress and scores are saved to your email.
                  </p>
                </form>
              ) : (
                <div className="glass card">
                  <h2>
                    Welcome back, {profile!.name.split(' ')[0]}
                  </h2>

                  <div className="stats">
                    <div>
                      <span>Highest score</span>
                      <strong>{pad(profile!.best)}</strong>
                    </div>

                    <div>
                      <span>
                        {RESUME_FROM_SAVED
                          ? 'Continue from'
                          : 'Plays'}
                      </span>

                      <strong>
                        {RESUME_FROM_SAVED
                          ? pad(profile!.score)
                          : profile!.plays}
                      </strong>
                    </div>
                  </div>

                  <button
                    className="launch"
                    onClick={() => begin(profile!)}
                  >
                    Play game
                  </button>

                  <button
                    className="link"
                    onClick={() => setEditing(true)}
                  >
                    Not you? Change player
                  </button>
                </div>
              )}

              <div className="glass card lb">
                <h2>Scoreboard</h2>

                {Array.isArray(board) && board.length > 0 ? (
                  boardList(board)
                ) : (
                  <p className="fine">
                    No scores yet. Be the first.
                  </p>
                )}
              </div>
            </div>

            <p className="hint">
              Drag or use WASD to steer. Your ship fires on its own.
            </p>
          </div>
        </div>
      )}

      {hud.phase === 'over' && (
        <div className="overlay dim">
          <div className="wrap">
            <h2 className="card-title">Ship destroyed </h2>

            <p className="sub">
              Reached sector {hud.lv + 1} · {sec.name}
            </p>

            <div className="result">
              <div>
                <span>Score</span>
                <strong>{pad(hud.score)}</strong>
              </div>

              <div>
                <span>Highest</span>
                <strong>{pad(hud.best)}</strong>
              </div>
            </div>

            {hud.newBest && (
              <p className="record">New highest score</p>
            )}

            <p className="fine" role="status">
              {save === 'saving' && 'Saving your score…'}

              {save === 'saved' && 'Score saved to your profile'}

              {save === 'error' &&
                'Could not save your score. Check your connection.'}
            </p>

            {Array.isArray(board) &&
              board.length > 0 &&
              boardList(board.slice(0, 5))}

            <div className="row">
              <button
                className="launch"
                onClick={() => profile && begin(profile)}
              >
                Fly again
              </button>

              <button
                className="link"
                onClick={() => engine.current?.toMenu()}
              >
                Main menu
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
