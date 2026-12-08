-- ============================================================
-- X1 GHOST — Configuração do vendedor (armazenamento durável)
-- Rodar no Supabase Dashboard → SQL Editor → Run
--
-- POR QUE: até 08/12/2026 a config do vendedor era guardada em
-- `public_metadata.agentConfig` do Clerk. O Clerk aceita no máximo
-- 8.192 bytes (medido: 8.047 bytes OK / 8.247 bytes -> HTTP 422).
-- A config completa estourou o limite, o PATCH falhou, o erro era
-- engolido e a API respondia "salvou" — mas nada era gravado.
-- No reload, a aba "Checkout e Pagamentos" aparecia vazia.
--
-- AGORA: a config vive aqui (fonte da verdade). O Clerk é apenas
-- um espelho enxuto. Enquanto esta tabela não existir, o sistema
-- usa `public_attendances` com o slug reservado `seller-config-<userId>`
-- como fallback automático (sem erro para o vendedor).
-- ============================================================

create table if not exists public.seller_configs (
  user_id     text primary key,
  payload     jsonb not null default '{}'::jsonb,
  updated_at  timestamptz
);

-- Segurança: bloqueia acesso anônimo/autenticado via API pública.
-- O servidor usa a SERVICE_ROLE_KEY, que ignora RLS.
alter table public.seller_configs enable row level security;

-- Diagnóstico rápido (deve retornar 1 linha):
-- select user_id, updated_at, pg_column_size(payload) as bytes
-- from public.seller_configs;
