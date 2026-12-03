# Nebula: Cosmic Ascension (Next.js + TypeScript)

Full-screen space shooter. Players enter name, email and phone before flying; every score is saved to a database.

## Run locally
```bash
npm install
npm run dev        # http://localhost:3000  (scores go to .data/scores.json)
```

## Database (production)
1. Create a free project at supabase.com and run `supabase.sql` in the SQL Editor.
2. Add `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (see `.env.example`) in your host's environment settings.
3. `npm run build && npm start`

Rows are written by the server only (`app/api/score/route.ts`). Keep the service role key secret.
View data in Supabase: Table Editor -> scores.

## Images
- `public/nebula-bg.webp`: in-game background
- `public/login-bg.webp`: registration / start screen background

## Structure
- `lib/engine.ts` game engine and Canvas rendering
- `lib/db.ts` database access
- `components/Game.tsx` HUD, form, menus
- `app/api/score`, `app/api/leaderboard` API routes
