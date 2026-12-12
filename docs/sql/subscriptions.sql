-- ============================================================================
-- X1 GHOST — Tabela de planos por assinatura (public.subscriptions)
-- ============================================================================
-- COLE ESTE ARQUIVO INTEIRO NO SQL Editor do Supabase e clique em Run.
-- https://supabase.com/dashboard/#/projects/<seu-projeto>/sql
--
-- Tabela: public.subscriptions
--   Registra a assinatura ativa de cada vendedor (seller_id = ID do Clerk, tipo text).
--   Planos: essencial (R$ 59,90/mês, 1 agente ativo) e profissional
--           (R$ 89,90/mês, 3 agentes ativos).
--   Sem assinatura ativa: o painel exibe tela de assinatura e os agentes
--   existentes ficam pausados (não atendem novos compradores).
--
-- Segurança:
--   - RLS ligado.
--   - Nenhuma política para anon/authenticated: o navegador nunca lê esta tabela.
--   - O servidor acessa exclusivamente com SUPABASE_SERVICE_ROLE_KEY (ignora RLS).
-- ============================================================================

-- 1️⃣ Tabela de assinaturas (uma linha por vendedor)
create table if not exists public.subscriptions (
  id                 uuid primary key default gen_random_uuid(),
  seller_id          text not null unique,
  plan               text not null check (plan in ('essencial', 'profissional')),
  status             text not null check (status in ('active', 'canceled', 'expired', 'past_due')),
  price_cents        bigint not null check (price_cents > 0),
  current_period_start timestamptz,
  current_period_end   timestamptz,
  canceled_at        timestamptz,
  updated_at         timestamptz not null default now(),
  created_at         timestamptz not null default now()
);

create index if not exists subscriptions_seller_idx on public.subscriptions (seller_id);
create index if not exists subscriptions_status_idx on public.subscriptions (status);
create index if not exists subscriptions_period_end_idx on public.subscriptions (current_period_end);

-- 2️⃣ Row Level Security — somente o service_role do servidor acessa.
--    Não há políticas para anon/authenticated: leitura direta do navegador fica bloqueada.
alter table public.subscriptions enable row level security;

-- Mantém updated_at coerente mesmo em updates feitos fora do app.
create or replace function public.subscriptions_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists subscriptions_touch on public.subscriptions;
create trigger subscriptions_touch
  before update on public.subscriptions
  for each row execute function public.subscriptions_touch_updated_at();

-- 3️⃣ Grants para o service_role (usado pelo servidor via SUPABASE_SERVICE_ROLE_KEY)
grant all on table public.subscriptions to service_role;
grant usage, select on sequence public.subscriptions_id_seq to service_role;

-- 4️⃣ Links de assinatura pendentes de vínculo
--    O webhook da Kiwify grava aqui quando o email da compra não casa com
--    nenhum seller_id cadastrado no Clerk. O dono revisa e vincula manualmente
--    (atualiza seller_id e status = 'linked' quando confirmar a identidade).
create table if not exists public.subscription_pending_links (
  id             uuid primary key default gen_random_uuid(),
  email          text not null,
  product_id     text,
  plan           text check (plan in ('essencial', 'profissional')),
  event_type     text,
  status         text not null default 'pending' check (status in ('pending', 'linked')),
  seller_id      text, -- preenchido quando o vínculo é confirmado
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index if not exists subscription_pending_links_email_idx on public.subscription_pending_links (email);
create index if not exists subscription_pending_links_status_idx on public.subscription_pending_links (status);

alter table public.subscription_pending_links enable row level security;
grant all on table public.subscription_pending_links to service_role;

-- ============================================================================
-- COMO ATIVAR / MUDAR O PLANO MANUALMENTE (passo a passo)
-- ============================================================================
-- O dono pode ativar/alterar o plano de um vendedor direto no SQL Editor do
-- Supabase (ou via webhook da Kiwify, que insere/atualiza esta mesma tabela).
--
-- Exemplo — ativar plano Essencial para o seller user_abc123:
--
--   insert into public.subscriptions
--     (seller_id, plan, status, price_cents, current_period_start, current_period_end)
--   values
--     ('user_abc123', 'essencial', 'active', 5990, now(), now() + interval '1 month')
--   on conflict (seller_id) do update
--     set plan = excluded.plan,
--         status = excluded.status,
--         price_cents = excluded.price_cents,
--         current_period_start = excluded.current_period_start,
--         current_period_end = excluded.current_period_end,
--         canceled_at = null,
--         updated_at = now();
--
-- Exemplo — cancelar (revogar) o plano:
--
--   update public.subscriptions
--      set status = 'canceled', canceled_at = now(), updated_at = now()
--    where seller_id = 'user_abc123';
--
-- Exemplo — expirar (venceu e não renovou):
--
--   update public.subscriptions
--      set status = 'expired', updated_at = now()
--    where seller_id = 'user_abc123' and current_period_end < now();
--
-- ============================================================================
-- ATIVAÇÃO DO PLANO DO DONO (rode este bloco para o seu próprio acesso)
-- ============================================================================
-- Substitua '<SEU_SELLER_ID>' pelo seu ID do Clerk (seller_id, tipo text)
-- e '<SEU_EMAIL>' pelo email do seu login no X1 Ghost.
-- Ativa o plano Profissional ativo por 1 ano.
--
-- Sem assinatura ativa, o painel de um vendedor comum bloqueia. O acesso do
-- dono continua liberado porque este plano está ativo na tabela subscriptions.
--
-- insert into public.subscriptions
--   (seller_id, plan, status, price_cents, current_period_start, current_period_end)
-- values
--   ('<SEU_SELLER_ID>', 'profissional', 'active', 8990, now(), now() + interval '1 year')
-- on conflict (seller_id) do update
--   set plan = 'profissional',
--       status = 'active',
--       price_cents = 8990,
--       current_period_start = now(),
--       current_period_end = now() + interval '1 year',
--       canceled_at = null,
--       updated_at = now();
--
-- Confirmação (deve retornar 1 linha com status 'active'):
--
--   select seller_id, plan, status, price_cents, current_period_end
--   from public.subscriptions
--   where seller_id = '<SEU_SELLER_ID>';
-- ============================================================================
