
import { NextResponse } from 'next/server';
import { recordRun } from '@/lib/db';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^\d{10}$/;

export async function POST(req: Request) {
  let b: Record<string, unknown>;

  try {
    b = await req.json();
  } catch {
    return NextResponse.json(
      { error: 'Invalid request' },
      { status: 400 }
    );
  }

  const name = String(b.name ?? '').trim().slice(0, 40);
  const email = String(b.email ?? '').trim().toLowerCase().slice(0, 120);
  const phone = String(b.phone ?? '').replace(/\D/g, '');
  const score = Math.floor(Number(b.score));
  const sector = Math.floor(Number(b.sector));

  if (name.length < 2) {
    return NextResponse.json(
      { error: 'Enter your name' },
      { status: 400 }
    );
  }

  if (!EMAIL.test(email)) {
    return NextResponse.json(
      { error: 'Enter a valid email' },
      { status: 400 }
    );
  }

  if (phone && !PHONE.test(phone)) {
    return NextResponse.json(
      { error: 'Invalid phone number' },
      { status: 400 }
    );
  }

  if (!Number.isFinite(score) || score < 0 || score > 5_000_000) {
    return NextResponse.json(
      { error: 'Invalid score' },
      { status: 400 }
    );
  }

  if (!Number.isFinite(sector) || sector < 1 || sector > 6) {
    return NextResponse.json(
      { error: 'Invalid sector' },
      { status: 400 }
    );
  }

  try {
    return NextResponse.json({
      ok: true,
      profile: await recordRun(name, email, score, sector, phone || undefined),
    });
  } catch (e) {
    console.error(e);

    return NextResponse.json(
      { error: 'Could not save the score' },
      { status: 500 }
    );
  }
}
