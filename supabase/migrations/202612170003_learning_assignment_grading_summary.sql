alter table public.learning_assignment_submissions
  add column if not exists grading_summary jsonb not null default '{}'::jsonb;
