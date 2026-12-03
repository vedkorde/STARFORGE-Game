
import { NextResponse } from 'next/server';
import { leaderboard } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const top = await leaderboard(10);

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
