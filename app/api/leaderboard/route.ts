// Put this at: app/api/leaderboard/route.ts  (replaces your current file)
import { NextResponse } from 'next/server';
import { leaderboard } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    // ?limit=50 -> top 50. Default stays 10. Capped at 1000 (used to work out every player's rank).
    const raw = Number(new URL(req.url).searchParams.get('limit'));
    const limit = Number.isFinite(raw) && raw > 0 ? Math.min(Math.floor(raw), 1000) : 10;
    const top = await leaderboard(limit);

    return NextResponse.json({
      top: Array.isArray(top) ? top : [],
    });
  } catch (error) {
    console.error('Leaderboard error:', error);

    return NextResponse.json(
      {
        top: [],
        error: 'Could not load leaderboard',
      },
      { status: 500 }
    );
  }
}