-- Run once in Supabase: SQL Editor -> New query -> Run
create table if not exists public.players (
  email       text primary key,                 -- lower-case email identifies the player
  name        text not null,
  total_score integer not null default 0,       -- score the player resumes from
  high_score  integer not null default 0,       -- highest score ever reached
  plays       integer not null default 0,
  sector      integer not null default 1,       -- last sector reached
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists players_high_score_idx on public.players (high_score desc);
-- RLS on with no policies: only your server (service role key) can read or write.
alter table public.players enable row level security;
