-- ============================================================
-- X1 GHOST — Tabelas duráveis no Supabase (fallback do Vercel Blob)
-- Rodar no Supabase Dashboard → SQL Editor → Run
--
-- Com estas tabelas, publicações e pedidos passam a gravar no
-- Supabase (código já prefere Supabase antes do Blob), então o
-- SaaS volta a publicar mesmo com o store Blob suspenso.
-- RLS habilitada sem policies públicas: só a service role key
-- (que o servidor usa) acessa. Anon/authenticated: nada.
-- ============================================================

-- 1) Publicações dos atendimentos (usado por server/src/publicationStore.js)
create table if not exists public.public_attendances (
  slug        text primary key,
  seller_id   text,
  status      text,
  mode        text,
  payload     jsonb not null default '{}'::jsonb,
  updated_at  timestamptz
);

-- 2) Pedidos (usado por server/src/orderRepository.js)
create table if not exists public.orders (
  id                text primary key,
  public_id         text,
  seller_id         text,
  slug              text,
  buyer_session_id  text,
  product_name      text,
  amount_cents      bigint,
  currency          text,
  method            text,
  financial_status  text,
  delivery_status   text,
  payload           jsonb not null default '{}'::jsonb,
  created_at        timestamptz,
  updated_at        timestamptz
);
create index if not exists orders_seller_id_idx   on public.orders (seller_id);
create index if not exists orders_slug_idx        on public.orders (slug);
create index if not exists orders_public_id_idx   on public.orders (public_id);
create index if not exists orders_financial_idx   on public.orders (financial_status);

-- 3) Eventos/auditoria dos pedidos (upsert idempotente por id)
create table if not exists public.order_events (
  id          text primary key,
  order_id    text,
  seller_id   text,
  action      text,
  actor       text,
  details     jsonb default '{}'::jsonb,
  created_at  timestamptz
);
create index if not exists order_events_order_idx on public.order_events (order_id);

-- 4) Deduplicação de eventos de webhook (idempotência)
create table if not exists public.webhook_events (
  event_id    text primary key,
  created_at  timestamptz default now()
);

-- Segurança: bloqueia acesso anônimo/autenticado via API pública.
-- O servidor usa a SERVICE_ROLE_KEY, que ignora RLS.
alter table public.public_attendances enable row level security;
alter table public.orders             enable row level security;
alter table public.order_events       enable row level security;
alter table public.webhook_events     enable row level security;
