
import { NextResponse } from 'next/server';
import { upsertPlayer } from '@/lib/db';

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

  if (!PHONE.test(phone)) {
    return NextResponse.json(
      { error: 'Enter a valid 10-digit mobile number' },
      { status: 400 }
    );
  }

  try {
    return NextResponse.json({
      profile: await upsertPlayer(name, email, phone),
    });
  } catch (e) {
    console.error(e);

    return NextResponse.json(
      { error: 'Could not reach the database' },
      { status: 500 }
    );
  }
}
