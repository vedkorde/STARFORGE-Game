
import { promises as fs } from 'fs';
import path from 'path';

interface PlayerRow {
  email: string;
  name: string;
  phone: string | null;
  total_score: number;
  high_score: number;
  plays: number;
  sector: number;
}

export interface Profile {
  name: string;
  email: string;
  score: number;
  best: number;
  plays: number;
}

export interface BoardRow {
  name: string;
  score: number;
  sector: number;
}

const SB_URL = process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const useSupabase = Boolean(SB_URL && SB_KEY);
const FILE = path.join(process.cwd(), '.data', 'players.json');

const sb = (query: string, init?: RequestInit) =>
  fetch(`${SB_URL}/rest/v1/players${query}`, {
    ...init,
    cache: 'no-store',
    headers: {
      apikey: SB_KEY!,
      Authorization: `Bearer ${SB_KEY}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });

const toProfile = (r: PlayerRow): Profile => ({
  name: r.name,
  email: r.email,
  score: r.total_score,
  best: r.high_score,
  plays: r.plays,
});

async function readFile(): Promise<Record<string, PlayerRow>> {
  try {
    return JSON.parse(await fs.readFile(FILE, 'utf8'));
  } catch {
    return {};
  }
}

async function writeFile(all: Record<string, PlayerRow>) {
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  await fs.writeFile(FILE, JSON.stringify(all));
}

async function getRow(email: string): Promise<PlayerRow | null> {
  if (useSupabase) {
    const r = await sb(`?email=eq.${encodeURIComponent(email)}&select=*`);

    if (!r.ok) {
      throw new Error(`Supabase read failed: ${r.status} ${await r.text()}`);
    }

    return ((await r.json()) as PlayerRow[])[0] ?? null;
  }

  return (await readFile())[email] ?? null;
}

async function insertRow(row: PlayerRow) {
  if (useSupabase) {
    const r = await sb('', {
      method: 'POST',
      body: JSON.stringify(row),
      headers: { Prefer: 'return=minimal' },
    });

    if (!r.ok) {
      throw new Error(`Supabase insert failed: ${r.status} ${await r.text()}`);
    }

    return;
  }

  const all = await readFile();
  all[row.email] = row;
  await writeFile(all);
}

async function patchRow(email: string, patch: Partial<PlayerRow>) {
  if (useSupabase) {
    const r = await sb(`?email=eq.${encodeURIComponent(email)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        ...patch,
        updated_at: new Date().toISOString(),
      }),
      headers: { Prefer: 'return=minimal' },
    });

    if (!r.ok) {
      throw new Error(`Supabase update failed: ${r.status} ${await r.text()}`);
    }

    return;
  }

  const all = await readFile();
  all[email] = { ...all[email], ...patch };
  await writeFile(all);
}

/** Creates or updates a player profile. */
export async function upsertPlayer(
  name: string,
  email: string,
  phone: string
): Promise<Profile> {
  const cur = await getRow(email);

  if (cur) {
    const patch: Partial<PlayerRow> = {};

    if (cur.name !== name) patch.name = name;
    if (cur.phone !== phone) patch.phone = phone;

    if (Object.keys(patch).length > 0) {
      await patchRow(email, patch);
      Object.assign(cur, patch);
    }

    return toProfile(cur);
  }

  const row: PlayerRow = {
    email,
    name,
    phone,
    total_score: 0,
    high_score: 0,
    plays: 0,
    sector: 1,
  };

  await insertRow(row);
  return toProfile(row);
}

/** Saves the score and preserves the player's phone number. */
export async function recordRun(
  name: string,
  email: string,
  score: number,
  sector: number,
  phone?: string
): Promise<Profile> {
  const cur = await getRow(email);

  if (!cur) {
    const row: PlayerRow = {
      email,
      name,
      phone: phone || null,
      total_score: score,
      high_score: score,
      plays: 1,
      sector,
    };

    await insertRow(row);
    return toProfile(row);
  }

  const next: Partial<PlayerRow> = {
    name,
    total_score: score,
    high_score: Math.max(cur.high_score, score),
    plays: cur.plays + 1,
    sector: score >= cur.high_score ? sector : cur.sector,
  };

  if (phone) next.phone = phone;

  await patchRow(email, next);

  return toProfile({ ...cur, ...next });
}

/** Players ranked by highest score. Emails and phone numbers are never returned. */
export async function leaderboard(limit = 10): Promise<BoardRow[]> {
  let rows: PlayerRow[];

  if (useSupabase) {
    const r = await sb(
      `?select=name,high_score,sector&high_score=gt.0&order=high_score.desc&limit=${limit}`
    );

    if (!r.ok) {
      throw new Error(`Supabase read failed: ${r.status}`);
    }

    rows = await r.json();
  } else {
    rows = Object.values(await readFile())
      .filter((p) => p.high_score > 0)
      .sort((a, b) => b.high_score - a.high_score)
      .slice(0, limit);
  }

  return rows.map((p) => ({
    name: p.name,
    score: p.high_score,
    sector: p.sector,
  }));
}
