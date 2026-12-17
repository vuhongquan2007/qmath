create table if not exists public.learning_assignments (
  id text primary key,
  title text not null,
  description text not null default '',
  duration_minutes integer not null default 0
    check (duration_minutes >= 0 and duration_minutes <= 1440),
  auto_submit_on_timeout boolean not null default true,
  questions jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.learning_assignment_submissions (
  id text primary key,
  assignment_id text not null references public.learning_assignments(id) on delete cascade,
  student_id text not null,
  submitted_at timestamptz not null default now(),
  answers jsonb not null default '{}'::jsonb,
  attachments jsonb not null default '{}'::jsonb,
  unique (assignment_id, student_id)
);

create index if not exists learning_assignment_submissions_assignment_idx
  on public.learning_assignment_submissions (assignment_id, submitted_at desc);

alter table public.learning_assignments enable row level security;
alter table public.learning_assignment_submissions enable row level security;

grant select, insert, update, delete on public.learning_assignments to anon, authenticated;
grant select, insert, update, delete on public.learning_assignment_submissions to anon, authenticated;

drop policy if exists "learning assignments visibility for app users" on public.learning_assignments;
create policy "learning assignments visibility for app users"
  on public.learning_assignments for select to anon, authenticated using (true);

drop policy if exists "learning assignments insert for app users" on public.learning_assignments;
create policy "learning assignments insert for app users"
  on public.learning_assignments for insert to anon, authenticated with check (true);

drop policy if exists "learning assignments updates for app users" on public.learning_assignments;
create policy "learning assignments updates for app users"
  on public.learning_assignments for update to anon, authenticated using (true) with check (true);

drop policy if exists "learning assignments delete for app users" on public.learning_assignments;
create policy "learning assignments delete for app users"
  on public.learning_assignments for delete to anon, authenticated using (true);

drop policy if exists "learning assignment submissions visibility for app users" on public.learning_assignment_submissions;
create policy "learning assignment submissions visibility for app users"
  on public.learning_assignment_submissions for select to anon, authenticated using (true);

drop policy if exists "learning assignment submissions insert for app users" on public.learning_assignment_submissions;
create policy "learning assignment submissions insert for app users"
  on public.learning_assignment_submissions for insert to anon, authenticated with check (true);

drop policy if exists "learning assignment submissions updates for app users" on public.learning_assignment_submissions;
create policy "learning assignment submissions updates for app users"
  on public.learning_assignment_submissions for update to anon, authenticated using (true) with check (true);

drop policy if exists "learning assignment submissions delete for app users" on public.learning_assignment_submissions;
create policy "learning assignment submissions delete for app users"
  on public.learning_assignment_submissions for delete to anon, authenticated using (true);
