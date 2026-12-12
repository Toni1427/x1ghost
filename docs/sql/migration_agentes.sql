-- ============================================================================
-- X1 GHOST — Migração: estrutura de até 3 agentes por vendedor
-- ============================================================================
-- COLE ESTE ARQUIVO INTEIRO NO SQL Editor do Supabase e clique em Run.
-- https://supabase.com/dashboard/#/projects/<seu-projeto>/sql
--
-- Ordem de execução:
-- 1. Cria tabela public.agents
-- 2. Adiciona coluna agent_id em public.orders
-- 3. Habilita RLS e cria políticas de segurança
-- 4. Cria função count_active_agents
-- ============================================================================

-- 1️⃣ Tabela de agentes (um registro por agente, ligado ao seller)
create table if not exists public.agents (
  id               uuid primary key default gen_random_uuid(),
  seller_id        uuid not null references auth.users(id) on delete cascade,
  slug             text not null unique,
  product_name     text not null,
  description      text,
  benefits         jsonb default '[]'::jsonb,
  initial_greeting text not null default 'Olá! Bem‑vindo.',
  price_cents      bigint not null check (price_cents > 0),
  checkout_link    text not null,
  sale_mode        text not null default 'external' check (sale_mode in ('external', 'direct')),
  status           text not null default 'active' check (status in ('active', 'inactive')),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists agents_slug_idx      on public.agents (slug);
create index if not exists agents_seller_idx   on public.agents (seller_id);

-- 2️⃣ Pedidos passam a pertencer a um agente específico (além do usuário)
alter table public.orders
  add column if not exists agent_id uuid references public.agents(id) on delete set null;

create index if not exists orders_agent_id_idx on public.orders (agent_id);

-- 3️⃣ Row Level Security — cada vendedor só vê/edita seus próprios agentes e pedidos
alter table public.agents enable row level security;
alter table public.orders enable row level security;

-- Agentes: só o seller autenticado acessa
create policy if not exists "agents_select_own" on public.agents
  using (seller_id = auth.uid());

create policy if not exists "agents_insert_own" on public.agents
  using (seller_id = auth.uid())
  with check (seller_id = auth.uid());

create policy if not exists "agents_update_own" on public.agents
  using (seller_id = auth.uid())
  with check (seller_id = auth.uid());

create policy if not exists "agents_delete_own" on public.agents
  using (seller_id = auth.uid());

-- Pedidos: só pode ver/editar pedidos cujo agente pertença ao seller corrente
create policy if not exists "orders_select_own" on public.orders
  using (
    exists (
      select 1 from public.agents a
      where a.id = agent_id and a.seller_id = auth.uid()
    )
  );

create policy if not exists "orders_insert_own" on public.orders
  using (
    exists (
      select 1 from public.agents a
      where a.id = agent_id and a.seller_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.agents a
      where a.id = agent_id and a.seller_id = auth.uid()
    )
  );

create policy if not exists "orders_update_own" on public.orders
  using (
    exists (
      select 1 from public.agents a
      where a.id = agent_id and a.seller_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.agents a
      where a.id = agent_id and a.seller_id = auth.uid()
    )
  );

create policy if not exists "orders_delete_own" on public.orders
  using (
    exists (
      select 1 from public.agents a
      where a.id = agent_id and a.seller_id = auth.uid()
    )
  );

-- 4️⃣ Função para contar agentes ativos de um seller (usa no limite de 3)
create or replace function public.count_active_agents(seller_id uuid)
returns integer
language sql
stable
as $$
  select coalesce(count(*), 0)
  from public.agents
  where seller_id = $1
    and status = 'active';
$$;