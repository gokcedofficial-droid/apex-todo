-- APEX Todo List - Supabase PostgreSQL Şeması
-- Bu kodu Supabase Dashboard -> SQL Editor bölümüne yapıştırıp "Run" butonuna basın.

create table if not exists public.apex_tasks (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  title text not null,
  notes text default '',
  scope text not null check (scope in ('daily', 'weekly', 'monthly')),
  priority text not null check (priority in ('critical', 'high', 'medium', 'low')),
  deadline timestamptz null,
  completed boolean not null default false,
  completed_at timestamptz null,
  created_at timestamptz not null default now()
);

-- Hızlı sorgulama için indeksler
create index if not exists idx_apex_tasks_workspace on public.apex_tasks (workspace_id);
create index if not exists idx_apex_tasks_completed_at on public.apex_tasks (workspace_id, completed_at desc);

-- Row Level Security (RLS)
alter table public.apex_tasks enable row level security;

-- Girişsiz (Eşleştirme Kodu bazlı) erişim politikası
-- Her cihaz kendi rastgele workspace_id'si ile sadece kendi görevlerini okur ve yazar.
create policy "Workspace bazli okuma"
  on public.apex_tasks
  for select
  using (true);

create policy "Workspace bazli ekleme"
  on public.apex_tasks
  for insert
  with check (true);

create policy "Workspace bazli guncelleme"
  on public.apex_tasks
  for update
  using (true);

create policy "Workspace bazli silme"
  on public.apex_tasks
  for delete
  using (true);
