-- X1 GHOST — Persistência durável de pedidos, eventos e webhooks (Pacote 2)
--
-- Execute no Supabase (SQL Editor) para habilitar o backend primário dos
-- pedidos. Sem estas tabelas o sistema tenta o Vercel Blob
-- (BLOB_READ_WRITE_TOKEN). Em produção, sem nenhum dos dois, criar pedido
-- falha com erro claro em vez de gerar um Pix que nunca será confirmado.
--
-- Variáveis de ambiente (Vercel + .env local):
--   SUPABASE_URL=https://<projeto>.supabase.co
--   SUPABASE_SERVICE_ROLE_KEY=<service_role key>   (server-side, NUNCA no frontend)
-- Alternativa:
--   BLOB_READ_WRITE_TOKEN=<token do Vercel Blob>
--
-- Segredos de webhook (opcionais, um por gateway):
--   PAYMENT_WEBHOOK_SECRET      -> fallback genérico
--   KIWIFY_WEBHOOK_SECRET
--   KIRVANO_WEBHOOK_SECRET
--   HOTMART_WEBHOOK_SECRET / HOTMART_HOTTOK
--   STRIPE_WEBHOOK_SECRET
--
-- Segurança: o acesso é feito apenas com service_role no servidor. O navegador
-- do comprador nunca lê estas tabelas diretamente (RLS sem políticas públicas).

-- ---------------------------------------------------------------------------
-- Pedidos
-- ---------------------------------------------------------------------------
create table if not exists public.orders (
  id                text primary key,
  public_id         text not null unique,
  seller_id         text not null,
  slug              text,
  buyer_session_id  text not null,
  product_name      text not null,
  amount_cents      bigint not null check (amount_cents > 0),
  currency          text not null default 'BRL',
  method            text not null
                    check (method in ('pix_manual', 'external_link')),
  financial_status  text not null default 'pending'
                    check (financial_status in (
                      'created', 'pending', 'processing', 'confirmed',
                      'failed', 'expired', 'cancelled', 'refunded'
                    )),
  delivery_status   text not null default 'locked'
                    check (delivery_status in (
                      'locked', 'pending_delivery', 'delivered', 'revoked'
                    )),
  -- Documento completo do pedido (comprovante, entrega, metadados).
  payload           jsonb not null default '{}'::jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists orders_seller_created_idx
  on public.orders (seller_id, created_at desc);

create index if not exists orders_status_idx
  on public.orders (financial_status);

-- Busca de pedido pendente para idempotência entre lambdas.
create index if not exists orders_pending_lookup_idx
  on public.orders (slug, buyer_session_id, product_name, financial_status, created_at desc);

create or replace function public.orders_touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists orders_touch on public.orders;
create trigger orders_touch
  before update on public.orders
  for each row execute function public.orders_touch_updated_at();

-- ---------------------------------------------------------------------------
-- Eventos / auditoria financeira
-- ---------------------------------------------------------------------------
create table if not exists public.order_events (
  id          text primary key,
  order_id    text not null,
  seller_id   text not null,
  action      text not null,
  actor       text,
  details     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists order_events_order_idx
  on public.order_events (order_id, created_at asc);

create index if not exists order_events_seller_idx
  on public.order_events (seller_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Idempotência de webhooks (chave única por evento do gateway)
-- ---------------------------------------------------------------------------
create table if not exists public.webhook_events (
  event_id    text primary key,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- RLS: somente service_role (backend) acessa.
-- ---------------------------------------------------------------------------
alter table public.orders enable row level security;
alter table public.order_events enable row level security;
alter table public.webhook_events enable row level security;
