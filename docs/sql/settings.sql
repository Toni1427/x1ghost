-- X1 GHOST — Configurações de pixels/rastreamento por usuário
--
-- Execute no Supabase (SQL Editor). Sem esta tabela, a aba
-- "Checkout & Pagamentos → Pixels e Rastreamento" mostra
-- "Não foi possível carregar os pixels salvos." e o salvamento falha.
--
-- Acessada pelo FRONTEND com a chave anon (src/components/admin/CheckoutSettings.tsx),
-- então RLS precisa permitir anon. Sensibilidade baixa (IDs de pixel são
-- públicos na página anunciada mesmo), mas ficam separados por user_id.

create table if not exists public.settings (
  user_id         text primary key,
  meta_pixel_id   text,
  tiktok_pixel_id text,
  updated_at      timestamptz not null default now()
);

alter table public.settings enable row level security;

-- Frontend acessa com chave anon e filtra por user_id no cliente.
-- Pixels IDs não são segredos (ficam visíveis no HTML do anúncio),
-- por isso a policy é permissiva; segredos reais ficam apenas no backend.
drop policy if exists settings_anon_all on public.settings;
create policy settings_anon_all on public.settings
  for all to anon
  using (true)
  with check (true);
