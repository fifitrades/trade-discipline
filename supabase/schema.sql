-- Run this entire file in Supabase Dashboard > SQL Editor.
-- It is safe to run more than once, and safe to run on a database that already
-- has some of these tables: every statement is "create if not exists" or
-- "add column if not exists".
-- Each user can read and modify only their own rows.

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  daily_loss_limit numeric(12,2) not null default 300 check (daily_loss_limit > 0),
  max_trades integer not null default 2 check (max_trades between 1 and 10),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles add column if not exists current_equity numeric(14,2) not null default 0;
-- Normal position size in LOTS (decimals allowed, e.g. 0.80). The size guard steps DOWN from this after a loss.
-- The column keeps its original name, base_contracts, but stores lots.
alter table public.profiles add column if not exists base_contracts numeric(10,2) not null default 1;
alter table public.profiles drop constraint if exists profiles_base_contracts_check;
alter table public.profiles alter column base_contracts type numeric(10,2) using base_contracts::numeric;
alter table public.profiles add constraint profiles_base_contracts_check check (base_contracts >= 0.01 and base_contracts <= 100);

-- Optional daily goal: none, a fixed amount, or a percent of balance (compounding).
alter table public.profiles add column if not exists goal_mode text;
alter table public.profiles add column if not exists goal_value numeric(14,2);
update public.profiles set goal_mode = 'percent', goal_value = 30 where goal_mode is null;
update public.profiles set goal_value = 0 where goal_value is null;
alter table public.profiles alter column goal_mode set default 'none';
alter table public.profiles alter column goal_mode set not null;
alter table public.profiles alter column goal_value set default 0;
alter table public.profiles alter column goal_value set not null;
alter table public.profiles drop constraint if exists profiles_goal_mode_check;
alter table public.profiles add constraint profiles_goal_mode_check check (goal_mode in ('none','amount','percent'));
alter table public.profiles drop constraint if exists profiles_goal_value_check;
alter table public.profiles add constraint profiles_goal_value_check check (goal_value >= 0 and (goal_mode <> 'percent' or goal_value <= 100));

-- ---------------------------------------------------------------------------
-- trades
-- ---------------------------------------------------------------------------
create table if not exists public.trades (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  trade_date date not null default current_date,
  symbol text not null default 'XAUUSD',
  direction text not null check (direction in ('Long','Short')),
  pnl numeric(12,2) not null,
  setup_valid boolean not null default true,
  confirmation_waited boolean not null default true,
  emotion text not null default 'Calm',
  notes text not null default '',
  created_at timestamptz not null default now()
);
alter table public.trades add column if not exists trade_time time;
-- Exit date and time (optional), for trades held past the entry day or just to record when you got out.
-- A trade's profit or loss is booked on its exit date when one is logged.
alter table public.trades add column if not exists exit_date date;
alter table public.trades add column if not exists exit_time time;
alter table public.trades drop constraint if exists trades_exit_after_entry_check;
alter table public.trades add constraint trades_exit_after_entry_check check (exit_date is null or exit_date >= trade_date);
-- Position size actually used, in LOTS (decimals allowed), and whether it broke the size guard when logged.
-- The column keeps its original name, contracts, but stores lots.
alter table public.trades add column if not exists contracts numeric(10,2);
alter table public.trades drop constraint if exists trades_contracts_check;
alter table public.trades alter column contracts type numeric(10,2) using contracts::numeric;
alter table public.trades add constraint trades_contracts_check check (contracts is null or contracts >= 0.01);
alter table public.trades add column if not exists size_rule_broken boolean not null default false;

create index if not exists trades_user_date_idx on public.trades(user_id, trade_date desc);
create index if not exists trades_user_created_idx on public.trades(user_id, created_at desc);

-- ---------------------------------------------------------------------------
-- cash_movements (deposits / withdrawals)
-- NOTE: reconstructed from how the app uses this table. "if not exists" means
-- it will not touch a table you already created.
-- ---------------------------------------------------------------------------
create table if not exists public.cash_movements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  movement_date date not null default current_date,
  movement_type text not null check (movement_type in ('deposit','withdrawal')),
  amount numeric(14,2) not null check (amount > 0),
  notes text not null default '',
  created_at timestamptz not null default now()
);
-- True when a deposit was made on a day that was net negative at the time.
alter table public.cash_movements add column if not exists after_loss_day boolean not null default false;
create index if not exists cash_movements_user_date_idx on public.cash_movements(user_id, movement_date desc);

-- ---------------------------------------------------------------------------
-- compounding_days
-- NOTE: reconstructed from how the app uses this table.
-- ---------------------------------------------------------------------------
create table if not exists public.compounding_days (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  trading_date date not null,
  starting_balance numeric(14,2) not null,
  target_percent numeric(6,2) not null default 30,
  closing_balance numeric(14,2),
  created_at timestamptz not null default now(),
  unique (user_id, trading_date)
);

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.trades enable row level security;
alter table public.cash_movements enable row level security;
alter table public.compounding_days enable row level security;

drop policy if exists "Users can view their own profile" on public.profiles;
create policy "Users can view their own profile" on public.profiles for select using (auth.uid() = id);
drop policy if exists "Users can insert their own profile" on public.profiles;
create policy "Users can insert their own profile" on public.profiles for insert with check (auth.uid() = id);
drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile" on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "Users can view their own trades" on public.trades;
create policy "Users can view their own trades" on public.trades for select using (auth.uid() = user_id);
drop policy if exists "Users can insert their own trades" on public.trades;
create policy "Users can insert their own trades" on public.trades for insert with check (auth.uid() = user_id);
drop policy if exists "Users can update their own trades" on public.trades;
create policy "Users can update their own trades" on public.trades for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users can delete their own trades" on public.trades;
create policy "Users can delete their own trades" on public.trades for delete using (auth.uid() = user_id);

drop policy if exists "Users can view their own cash movements" on public.cash_movements;
create policy "Users can view their own cash movements" on public.cash_movements for select using (auth.uid() = user_id);
drop policy if exists "Users can insert their own cash movements" on public.cash_movements;
create policy "Users can insert their own cash movements" on public.cash_movements for insert with check (auth.uid() = user_id);
drop policy if exists "Users can update their own cash movements" on public.cash_movements;
create policy "Users can update their own cash movements" on public.cash_movements for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users can delete their own cash movements" on public.cash_movements;
create policy "Users can delete their own cash movements" on public.cash_movements for delete using (auth.uid() = user_id);

drop policy if exists "Users can view their own compounding days" on public.compounding_days;
create policy "Users can view their own compounding days" on public.compounding_days for select using (auth.uid() = user_id);
drop policy if exists "Users can insert their own compounding days" on public.compounding_days;
create policy "Users can insert their own compounding days" on public.compounding_days for insert with check (auth.uid() = user_id);
drop policy if exists "Users can update their own compounding days" on public.compounding_days;
create policy "Users can update their own compounding days" on public.compounding_days for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Tilt guard (added Dec 2026)
-- ---------------------------------------------------------------------------
-- Set when a trade for today was logged while the app said STOP ('stop'), during the cooldown after a loss
-- ('cooldown'), or after the daily target was reached ('after-target'). Null for normal trades.
alter table public.trades add column if not exists broke_lock text;
-- False for imported trades you have not reviewed yet. They are left out of the rule-following stats.
alter table public.trades add column if not exists reviewed boolean not null default true;
alter table public.trades drop constraint if exists trades_broke_lock_check;
alter table public.trades add constraint trades_broke_lock_check check (broke_lock is null or broke_lock in ('stop','cooldown','after-target'));

-- Notebook: as many entries per day as you like, each with a mood (1 awful .. 5 great), tags and free text.
-- Entries on red days are shown back to you on the STOP screen.
create table if not exists public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  entry_date date not null default current_date,
  entry_time time,
  mood smallint not null default 3 check (mood between 1 and 5),
  tags text[] not null default '{}',
  body text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists journal_entries_user_date_idx on public.journal_entries(user_id, entry_date desc);
alter table public.journal_entries enable row level security;
drop policy if exists "Users can view their own journal entries" on public.journal_entries;
create policy "Users can view their own journal entries" on public.journal_entries for select using (auth.uid() = user_id);
drop policy if exists "Users can insert their own journal entries" on public.journal_entries;
create policy "Users can insert their own journal entries" on public.journal_entries for insert with check (auth.uid() = user_id);
drop policy if exists "Users can update their own journal entries" on public.journal_entries;
create policy "Users can update their own journal entries" on public.journal_entries for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Users can delete their own journal entries" on public.journal_entries;
create policy "Users can delete their own journal entries" on public.journal_entries for delete using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Daily journal, weekly review, fresh start (Dec 2026)
-- ---------------------------------------------------------------------------
-- Fresh start: the app counts trades and deposits from this date. Null = count everything.
alter table public.profiles add column if not exists fresh_start_date date;

-- One pre-session check-in + post-session review per day. The unique (user_id, journal_date) rule means
-- a day can never have two journals: saving again updates the same row.
create table if not exists public.session_journals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  journal_date date not null,
  market text not null default '',
  feelings text not null default '',
  body_flags text[] not null default '{}',
  clarity smallint check (clarity between 0 and 10),
  energy smallint check (energy between 0 and 10),
  emotional_state text not null default '',
  on_mind text not null default '',
  q_calm boolean, q_valid_setup boolean, q_accept_loss boolean, q_patient boolean,
  scenario_answer text not null default '',
  decision text check (decision in ('no_trade','observe','ready')),
  decision_why text not null default '',
  overrode_advice boolean not null default false,
  plan_setup text not null default '', plan_entry text not null default '', plan_stop text not null default '',
  plan_target text not null default '', plan_risk text not null default '',
  plan_max_loss numeric(14,2) check (plan_max_loss is null or plan_max_loss > 0),
  plan_max_trades integer check (plan_max_trades is null or plan_max_trades >= 1),
  size_ok boolean,
  post_result numeric(14,2),
  post_followed_plan boolean,
  post_did_well text not null default '', post_change text not null default '', post_lesson text not null default '',
  post_completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, journal_date)
);

-- One weekly review per week (week_start = the Monday).
create table if not exists public.weekly_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  week_start date not null,
  common_state text not null default '', physical_signs text not null default '',
  overtrade_tempt text not null default '', stayed_patient text not null default '',
  proud_decision text not null default '', struggled_rule text not null default '',
  practise_behaviour text not null default '', reminder text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, week_start)
);

alter table public.session_journals enable row level security;
alter table public.weekly_reviews enable row level security;

drop policy if exists "Own session journals" on public.session_journals;
create policy "Own session journals" on public.session_journals for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "Own weekly reviews" on public.weekly_reviews;
create policy "Own weekly reviews" on public.weekly_reviews for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Tilt Risk Score (Dec 2026)
alter table public.session_journals add column if not exists sleep_poor boolean;
alter table public.session_journals add column if not exists money_pressure boolean;
alter table public.session_journals add column if not exists upset_today boolean;
alter table public.session_journals add column if not exists last_session_red boolean;
alter table public.session_journals add column if not exists risk_score smallint check (risk_score between 0 and 100);
