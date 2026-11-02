-- X1 GHOST — Persistência do atendimento público (link /c/:slug)
--
-- Execute este SQL no Supabase (SQL Editor) para habilitar o backend primário
-- de publicação. Sem esta tabela, o publish tenta o Vercel Blob
-- (BLOB_READ_WRITE_TOKEN). Em produção, sem nenhum dos dois, a publicação falha
-- com erro claro em vez de retornar sucesso falso.
--
-- Variáveis de ambiente necessárias (Vercel + .env local):
--   SUPABASE_URL=https://<projeto>.supabase.co
--   SUPABASE_SERVICE_ROLE_KEY=<service_role key>   (server-side, NUNCA no frontend)
-- Alternativa:
--   BLOB_READ_WRITE_TOKEN=<token do Vercel Blob>
--
-- Observação de segurança: a tabela guarda o briefing completo do vendedor
-- (payload.raw_text). Por isso o acesso é feito apenas com service_role no
-- servidor; o navegador do comprador nunca lê esta tabela diretamente.

create table if not exists public.public_attendances (
  slug         text primary key,
  seller_id    text not null,
  status       text not null default 'active'
               check (status in ('active', 'paused', 'unpublished')),
  mode         text not null default 'autonomous'
               check (mode in ('autonomous', 'funnel')),
  payload      jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists public_attendances_seller_idx
  on public.public_attendances (seller_id);

create index if not exists public_attendances_status_idx
  on public.public_attendances (status);

-- Mantém updated_at coerente mesmo em updates feitos fora do app.
create or replace function public.public_attendances_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists public_attendances_touch on public.public_attendances;
create trigger public_attendances_touch
  before update on public.public_attendances
  for each row execute function public.public_attendances_touch_updated_at();

-- Row Level Security: o backend usa service_role (ignora RLS).
-- Sem políticas para anon/authenticated, leituras diretas do navegador ficam bloqueadas.
alter table public.public_attendances enable row level security;
