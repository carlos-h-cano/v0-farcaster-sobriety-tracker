-- Sober mini app: one row per Farcaster user.
-- Run this once in Supabase → SQL Editor → New query → Run.

create table if not exists public.sober_users (
  fid                 bigint primary key,           -- Farcaster ID (verified by Quick Auth)
  username            text,
  display_name        text,
  pfp_url             text,
  sobriety_start_date date not null,
  checkin_dates       date[] not null default '{}',
  last_checkin        date,
  total_checkins      integer not null default 0,
  total_points        integer not null default 0,
  show_on_leaderboard boolean not null default true,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- Fast leaderboard: longest sober (earliest start date) first.
create index if not exists sober_users_leaderboard_idx
  on public.sober_users (sobriety_start_date, total_checkins desc)
  where show_on_leaderboard;

-- Lock the table down. Only the app's server (using the secret/service key)
-- can read or write; the public "anon" key gets nothing.
alter table public.sober_users enable row level security;

-- Record a check-in atomically, so a double tap can never count twice.
create or replace function public.sober_checkin(p_fid bigint, p_date date)
returns public.sober_users
language sql
security definer
set search_path = public
as $$
  update public.sober_users
     set checkin_dates  = array_append(checkin_dates, p_date),
         last_checkin   = greatest(coalesce(last_checkin, p_date), p_date),
         total_checkins = total_checkins + 1,
         total_points   = total_points + 10,
         updated_at     = now()
   where fid = p_fid
     and not (p_date = any(checkin_dates))
  returning *;
$$;

revoke all on function public.sober_checkin(bigint, date) from public, anon, authenticated;
