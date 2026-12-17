create table if not exists public.learning_assignment_drafts (
  assignment_id text not null references public.learning_assignments(id) on delete cascade,
  student_id text not null,
  answers jsonb not null default '{}'::jsonb,
  attachments jsonb not null default '{}'::jsonb,
  deadline_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (assignment_id, student_id)
);

create index if not exists learning_assignment_drafts_student_idx
  on public.learning_assignment_drafts (student_id, updated_at desc);

alter table public.learning_assignment_drafts enable row level security;

grant select, insert, update, delete on public.learning_assignment_drafts to anon, authenticated;

drop policy if exists "learning assignment drafts visibility for app users" on public.learning_assignment_drafts;
create policy "learning assignment drafts visibility for app users"
  on public.learning_assignment_drafts for select to anon, authenticated using (true);

drop policy if exists "learning assignment drafts insert for app users" on public.learning_assignment_drafts;
create policy "learning assignment drafts insert for app users"
  on public.learning_assignment_drafts for insert to anon, authenticated with check (true);

drop policy if exists "learning assignment drafts updates for app users" on public.learning_assignment_drafts;
create policy "learning assignment drafts updates for app users"
  on public.learning_assignment_drafts for update to anon, authenticated using (true) with check (true);

drop policy if exists "learning assignment drafts delete for app users" on public.learning_assignment_drafts;
create policy "learning assignment drafts delete for app users"
  on public.learning_assignment_drafts for delete to anon, authenticated using (true);
