-- DocReader AI: Supabase schema
-- Run this once in Supabase Dashboard > SQL Editor > New query > Run.

create extension if not exists "pgcrypto";

-- 1. Every document that was analysed
create table if not exists public.documents (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  kind        text not null check (kind in ('pdf', 'image', 'text')),
  mime        text,
  size_bytes  integer check (size_bytes >= 0),
  truncated   boolean not null default false,
  created_at  timestamptz not null default now()
);

-- 2. The AI analysis of a document (one row per analysis run)
create table if not exists public.analyses (
  id                   uuid primary key default gen_random_uuid(),
  document_id          uuid not null references public.documents(id) on delete cascade,
  provider             text not null,
  model                text not null,
  document_type        text,
  title                text,
  language             text,
  tone                 text,
  summary              text,
  key_points           jsonb not null default '[]'::jsonb,
  entities             jsonb not null default '{}'::jsonb,
  action_items         jsonb not null default '[]'::jsonb,
  key_fields           jsonb not null default '{}'::jsonb,
  suggested_questions  jsonb not null default '[]'::jsonb,
  created_at           timestamptz not null default now()
);

-- 3. Questions asked about a document and the AI's answers
create table if not exists public.messages (
  id           bigint generated always as identity primary key,
  document_id  uuid not null references public.documents(id) on delete cascade,
  role         text not null check (role in ('user', 'model')),
  content      text not null,
  created_at   timestamptz not null default now()
);

-- Indexes for the common lookups
create index if not exists analyses_document_idx on public.analyses (document_id);
create index if not exists messages_document_idx on public.messages (document_id, created_at);
create index if not exists documents_created_idx on public.documents (created_at desc);

-- Row Level Security: ON, with no policies. The browser (anon key) can read or write nothing.
-- Only the Express server can, using the secret service_role key, which bypasses RLS.
alter table public.documents enable row level security;
alter table public.analyses  enable row level security;
alter table public.messages  enable row level security;

-- Handy view: one row per document with its latest analysis
create or replace view public.document_overview as
select d.id, d.name, d.kind, d.size_bytes, d.created_at,
       a.document_type, a.title, a.summary, a.provider, a.model,
       (select count(*) from public.messages m where m.document_id = d.id and m.role = 'user') as questions_asked
from public.documents d
left join lateral (
  select * from public.analyses x where x.document_id = d.id order by x.created_at desc limit 1
) a on true;
