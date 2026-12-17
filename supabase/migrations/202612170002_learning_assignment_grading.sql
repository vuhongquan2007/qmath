alter table public.learning_assignment_submissions
  add column if not exists score numeric(5, 2)
    check (score is null or (score >= 0 and score <= 10)),
  add column if not exists feedback text not null default '',
  add column if not exists graded_at timestamptz,
  add column if not exists graded_by text;
