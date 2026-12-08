# 📌 STATUS DO PROJETO — X1 GHOST (E:\kraque)

> **Última atualização:** 08/12/2026 — diagnóstico do BUG DE RELOAD (causa raiz encontrada) + 4 bugs críticos corrigidos.
> **Propósito deste arquivo:** memória permanente. Ao retomar os trabalhos, LER ISTO PRIMEIRO.
>
> ⚠️ O caminho mudou: o projeto está em **`E:\kraque`** (o `D:\kraque` não existe mais — disco substituído).

## 🚨 DIAGNÓSTICO 08/12/2026 — BUG DE RELOAD: CAUSA RAIZ CONFIRMADA

### Bug #1 — A config do vendedor estourava o limite do Clerk e era perdida (prioridade máxima)
**Causa raiz:** `api/agent/config.js` grava a config inteira em `public_metadata.agentConfig` do Clerk.
**Limite do Clerk (medido empiricamente neste projeto): 8.192 bytes** (8 KB) — vale para `public_metadata` E `private_metadata`.
- `GET /v1/users/{id}/metadata` → 8.047 bytes = **OK** · 8.247 bytes = **422 "exceeds the maximum allowed size of 8192 bytes"**.
- A config do dono estava em **7.913 bytes** (só 279 bytes de folga). O `flow.nodes` (funil inteiro, ~4 KB) é inútil no modo `autonomous`.
- Quando o payload passa de 8 KB, o PATCH no Clerk falha com **422** → o `catch` só fazia `console.warn` → a API respondia **200 "success"** → o painel dizia "salvo!" → **nada era gravado**.
- No reload, o GET lia o Clerk (config antiga, **sem `payment_config`**) → **aba Checkout e Pagamentos vazia**. O `memoryCache` da lambda quente mascarava o problema por alguns minutos.
- Assinatura confirmada: o `agentConfig` salvo no Clerk hoje **não tem** `payment_config`, `agent_structured_data` nem `agent_additional_instructions` — exatamente as escritas que bateram no limite.
- **Fix aplicado:** store durável novo (`server/src/sellerConfigStore.js`) no Supabase + Clerk virou só espelho enxuto; e a API **não mente mais** — se não gravou, devolve erro.

### Bug #2 — A suíte de testes escrevia no Supabase de PRODUÇÃO
- `publicationStore.js`/`orderRepository.js` importam `dotenv/config` → carregam o `.env` real (SUPABASE de produção).
- `tests/pacote1.test.js` e `tests/etapa5.test.js` chamam `savePublication()` sem isolar o storage → gravavam `public_attendances`.
- Resultado observado na produção: linha `meu-atendimento | seller_id: test-seller | "Produto Teste" | R$ 1,00` — **o link público servia dados de teste**. Em 08/12 a produção servia `Produto Teste` em `x1ghost.com/c/meu-atendimento`.
- **Fix aplicado:** os stores recusam backend durável quando `NODE_TEST_CONTEXT` está setado (rodando sob `node --test`).

### Bug #3 — "Salvar Checkout e Publicar" quebrava com 503 em produção
Logs da Vercel (08/12 00:49–01:02): `Supabase: TypeError: fetch failed | Vercel Blob: This store has been suspended` → POST `/api/funnel/publish` → 503.
- O **Blob está suspenso** (escrita bloqueada; `head`/`list` funcionam, `put` falha).
- O **Supabase falhava de forma intermitente a partir da Vercel** (`fetch failed`), embora funcione da máquina local (8/8 requests OK).
- **Fix aplicado:** retry com backoff nas operações Supabase + o diagnóstico agora mostra o backend real.

### Bug #4 — FlowBuilder não reidratava o estado ao carregar a config
- Os `useState` inicializam com `defaultFlow` no mount; a config do servidor chega **depois** (async).
- Só `defaultMethod` e `integratedProvider.provider` eram sincronizados (useEffect L333-343). Pix (chave/recebedor/banco/comprovante), entrega (tipo/arquivo/url/instruções) e **`public_slug`** NÃO eram → ao recarregar, o painel mostrava campos vazios e o **slug errado** (risco de publicar no slug errado).
- **Fix aplicado:** reidratação completa via `src/lib/checkoutState.ts` (função pura, com teste).

### Bug #5 — Chat do comprador voltava ao início ao recarregar
- `ChatContainer` restaurava as mensagens do `buyerSession`, mas **não** restaurava `hasStarted` → o bloco `{!hasStarted ? ...}` (L879) escondia a conversa e mostrava "INICIAR ATENDIMENTO".
- **Fix aplicado:** `hasStarted` volta junto com as mensagens.

## 🔧 O que foi feito nesta sessão (08/12/2026)
1. `server/src/testIsolation.js` (novo) + guard nos stores → **testes nunca mais tocam produção**.
2. `server/src/sellerConfigStore.js` (novo) → config do vendedor durável no Supabase (`seller_configs`), com fallback automático em `public_attendances` (prefixo reservado `seller-config-`) até o dono rodar o SQL.
3. `api/agent/config.js` → GET/POST usam o store durável; Clerk vira espelho enxuto (sem `nodes`); falha de gravação vira erro de verdade.
4. `server/src/retry.js` (novo) → retry com backoff para rede instável (Supabase).
5. `src/lib/checkoutState.ts` (novo) + `FlowBuilder.tsx` → reidratação completa da aba Checkout.
6. `src/components/chat/ChatContainer.tsx` → restaura `hasStarted` no chat público.
7. `docs/sql/seller_configs.sql` (novo) → tabela do store de config.

## ⏳ Pendências (ordem)
1. **Rodar `docs/sql/seller_configs.sql` no Supabase** (SQL Editor → Run) — o fallback em `public_attendances` funciona, mas a tabela própria é o caminho definitivo.
2. **Rodar `docs/sql/settings.sql` no Supabase** — a tabela `settings` **NÃO existe** (404 PGRST205) → a aba "Pixels e Rastreamento" não carrega.
3. **Blob suspenso**: dashboard Vercel → Storage → store `store_9mWglPqGSAq2rx1l` → descobrir o motivo (limite do Hobby). Uploads de PDF/avatar dependem dele; Supabase Storage já é o caminho principal.
4. **Publicar o fix em produção** (`vercel --prod`) e revalidar: salvar checkout → recarregar → config continua; publicar → link `/c/{slug}` responde.
5. **Gap MP**: gerar preferência `checkout/preferences` com `external_reference` no backend (venda via chat sem link manual).
6. **Varredura de segurança multi-tenant**: `x-user-id` + posse do slug em todo endpoint de painel.
7. **Adaptador Cakto**: implementado + testes verdes; validação REAL pendente.
8. **Aba Pedidos & Vendas**: coluna e-mail do comprador, ID do gateway, exportar CSV, limpar pedidos de teste.

## 🗂 Estado da infraestrutura (verificado 08/12/2026)
- Clerk: `pk_test_Z2FtZS1zd2luZS03ODE3` (instância **test**). `CLERK_SECRET_KEY` **NÃO está** na Vercel — por isso o `public_metadata` não era a fonte confiável da config.
- Clerk metadata: **limite de 8 KB** em public/private (medido).
- Supabase: `ckjlfruahjopkgsoyitu` — tabelas `public_attendances`, `orders`, `order_events`, `webhook_events` **existem**; `settings` **não existe**.
- Vercel Blob: store `store_9mWglPqGSAq2rx1l` **suspenso** (escrita bloqueada).
- Produção: https://x1ghost.com (projeto `kraque`, team `toniels-projects-54ed03b8`, user `toni1427`).
- Mercado Pago: webhook real validado (Pix R$1 aprovado, `providerTestPassedAt = 2026-11-15T18:48:01.206Z`).

## 📁 Estado do git
- `master`, sem remote (release é local).
- Commits: `d3a9b52` (16/11) → `dea5c05` (pacote 6) → … → **sessão 08/12** (email Brevo + correções P0).

## 📌 Contexto do projeto (inalterado)
- SaaS de chatbot de vendas: chat com visual idêntico ao WhatsApp, IA vendedora **100% autônoma** (modo `autonomous`, sem funil engessado), uploads, persona, fechamento (PDF no chat / checkout externo / Pix manual) e liberação automática pós-pagamento.
- Dev: `npm run dev` (Vite :3000) · `npm run server` (Express :5000) · `npm run build` · `npm test` · `npm run typecheck`.

## 🔑 Regras FIXAS do projeto (não violar)
1. **IA = `gemini-2.5-flash`**. **NUNCA usar `gemini-pro-latest` no código**.
2. **Funil engessado proibido** — tudo via prompt generativo (modo `autonomous`). Não reintroduzir `step_1..step_6`.
3. **NÃO mexer em `api/engenharia-reversa.js`** (estabilizado; regra do dono).
4. Chat web entrega **só texto** da IA (sem voz/áudio de IA); áudio somente se o vendedor subir gravação própria.
5. Idioma com o dono: **português BR**.
6. **Testes nunca tocam armazenamento de produção** (guard `NODE_TEST_CONTEXT`).

## 🗂 Pontos-chave do código
- `server/src/index.js` — servidor local; handlers `api/*.js` + `/api/health` + `/api/reverse-engineer` + `/api/test-email`.
- `server/src/sellerConfigStore.js` — **NOVO**: config do vendedor (Supabase `seller_configs` → fallback `public_attendances` → memória).
- `server/src/publicationStore.js` — publicações (`public_attendances` → Blob → memória) + retry.
- `server/src/orderRepository.js` — pedidos (`orders` → Blob → memória) + retry.
- `api/agent/config.js` — config do agente (GET/POST) → store durável + espelho Clerk.
- `api/payment.js` — webhooks/pedidos; MP, Cakto, `paymentWebhookSecurity.js`, e-mail de entrega.
- `src/components/admin/FlowBuilder.tsx` — checkout/gateway, ficha guiada, slug `/c/{slug}`.
- `src/lib/checkoutState.ts` — **NOVO**: reidratação do estado de checkout a partir do flow.
- `src/components/chat/PublicChatPage.tsx` — página do comprador `/c/:slug`; `src/lib/buyerSession.ts` — sessão do comprador.
- `src/App.tsx` — abas admin + rota pública `/c/:slug` e `/atendimento/:slug`.
- `docs/sql/settings.sql` — pixels Meta/TikTok por `user_id` (rodar no Supabase).
- `docs/sql/seller_configs.sql` — **NOVO**: config do vendedor (rodar no Supabase).
- `docs/sql/x1_storage_tables.sql` — `public_attendances`, `orders`, `order_events`, `webhook_events` (já rodado).
