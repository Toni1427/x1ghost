# 📌 STATUS DO PROJETO — X1 GHOST (E:\kraque)

> **Última atualização:** 12/12/2026 — `npm run verify` 100% verde (typecheck + 138 testes + build).
> **Propósito deste arquivo:** memória permanente. Ao retomar os trabalhos, LER ISTO PRIMEIRO.
>
> ⚠️ O caminho mudou: o projeto está em **`E:\kraque`** (o `D:\kraque` não existe mais — disco substituído).

## ✅ BUG DE RELOAD — CAUSA RAIZ ENCONTRADA, CORRIGIDA E NO AR (08/12/2026)

### Bug #1 — A config do vendedor estourava o limite do Clerk e era perdida (prioridade máxima)
**Causa raiz:** `api/agent/config.js` gravava a config inteira em `public_metadata.agentConfig` do Clerk.
**Limite do Clerk (medido empiricamente neste projeto): 8.192 bytes** (8 KB) — vale para `public_metadata` E `private_metadata`.
- `GET /v1/users/{id}/metadata` → 8.047 bytes = **OK** · 8.247 bytes = **422 "exceeds the maximum allowed size of 8192 bytes"**.
- A config do dono estava em **7.897 bytes** (só 295 bytes de folga). O `flow.nodes` (funil inteiro, ~4 KB) é inútil no modo `autonomous`.
- Quando o payload passa de 8 KB, o PATCH no Clerk falha com **422** → o `catch` só fazia `console.warn` → a API respondia **200 "success"** → o painel dizia "salvo!" → **nada era gravado**.
- No reload, o GET lia o Clerk (config antiga, **sem `payment_config`**) → **aba Checkout e Pagamentos vazia**. O `memoryCache` da lambda quente mascarava o problema por alguns minutos.
- **Agravante descoberto depois:** `CLERK_SECRET_KEY` **NÃO está** no ambiente de produção da Vercel → o GET da config em produção devolvia a config VAZIA → o painel do dono mostrava o flow default → ao clicar em "Publicar" ele publicava **o flow default no slug errado**.

**Fix aplicado e publicado:**
- `server/src/sellerConfigStore.js` (novo) — store durável da config no Supabase (`seller_configs` → fallback `public_attendances` com slug reservado `seller-config-<userId>`).
- `api/agent/config.js` — GET/POST usam o store durável; o Clerk virou **espelho enxuto** (sem `nodes`/`media_library`, reduzido até caber em 8 KB) e **falha de gravação virou erro de verdade (503)** em vez de mentira.
- Config do dono **reconstruída e semeada** no store (`tools/seed-seller-config.mjs`) a partir da última publicação real (`legado-do-natal`): Kiwify `https://pay.kiwify.com.br/PEkfmo3`, modo `external_link`, "O Legado do Natal — 100 Receitas Vintage", R$ 27,00.

### Bug #2 — A suíte de testes escrevia no Supabase de PRODUÇÃO
- `publicationStore.js`/`orderRepository.js` importam `dotenv/config` → carregam o `.env` real (SUPABASE de produção).
- **Descoberta crítica:** o `NODE_TEST_CONTEXT` só é definido pelo runner `node --test`. O script antigo rodava cada arquivo direto (`node tests/x.test.js`) → **a guard não existia**. Agora `npm test` usa `node --test` **e** a detecção também olha o `process.argv[1]` (defesa em profundidade).
- Resultado observado na produção: linhas `meu-atendimento | test-seller`, `pacote1-*`, `seller-config-seller_*` e um **republish** de `legado-do-natal`. Tudo limpo em 08/12.
- **Fix aplicado:** `server/src/testIsolation.js` (novo) + guard nos stores → **testes nunca mais tocam produção** (verificado: rodei a suíte e conferi o banco).

### Bug #3 — "Salvar Checkout e Publicar" quebrava com 503 em produção
Logs da Vercel (08/12 00:49–01:02): `Supabase: TypeError: fetch failed | Vercel Blob: This store has been suspended` → POST `/api/funnel/publish` → 503.
- O **Blob está suspenso** (escrita bloqueada; `head`/`list` funcionam, `put` falha).
- O **Supabase falhava de forma intermitente a partir da Vercel** (`fetch failed`), embora funcione da máquina local.
- **Fix aplicado:** `server/src/retry.js` (novo) — retry com backoff nas operações Supabase.

### Bug #4 — FlowBuilder não reidratava o estado ao carregar a config
- Os `useState` inicializavam com `defaultFlow` no mount; a config do servidor chega **depois** (async).
- Só `defaultMethod` e `integratedProvider.provider` eram sincronizados. Pix (chave/recebedor/banco/comprovante), entrega (tipo/arquivo/url/instruções) e **`public_slug`** NÃO eram → ao recarregar, o painel mostrava campos vazios e o **slug errado** (risco de publicar no slug errado).
- **Fix aplicado:** `src/lib/checkoutState.ts` (novo, função pura + 5 testes) + reidratação completa no `FlowBuilder`; o slug público agora sincroniza com o do servidor.

### Bug #5 — Chat voltava ao início ao recarregar
- **Chat público:** o `ChatContainer` restaurava as mensagens do `buyerSession`, mas **não** restaurava `hasStarted` → o bloco `{!hasStarted ? ...}` escondia a conversa e mostrava "INICIAR ATENDIMENTO".
- **Simulador do painel:** o efeito "reinicia o simulador quando o flow muda" rodava **já no primeiro render** → limpava a sessão salva a cada reload.
- **Fix aplicado:** `hasStarted` volta junto com as mensagens; o reinício do simulador só acontece quando a config muda **depois** de carregada (novo sinal `remoteConfigLoaded` no `App.tsx`).

### Bug #6 — Typecheck quebrado (4 erros)
`merged` usado antes da declaração (App.tsx), `new Error(msg, { cause })` incompatível com lib ES2020 (FlowBuilder) e `clearChatSimulatorSession` sem import (ChatContainer). **Todos corrigidos** — `npm run typecheck` verde.

### Bug #7 — ReferenceError (TDZ) que quebrava o PAINEL INTEIRO (crítico, publicado e corrigido)
- `src/components/admin/FlowBuilder.tsx`: o efeito que restaura o estado de ativação usava `activationSuccess` no **array de dependências** (linha 226) **antes** da declaração do `useState` (linha 255).
- Em runtime isso é **ReferenceError: Cannot access 'activationSuccess' before initialization** na montagem do `FlowBuilder`. Como o `FlowBuilder` fica **montado mesmo com a aba oculta**, isso derrubava o painel inteiro (abas Builder + Checkout + Chat).
- Confirmado no bundle minificado publicado (`[le,G]=P.useState(!1)` **depois** do `useEffect`).
- **Fix:** declaração do `useState` movida para antes do efeito; verificado no bundle de produção (declaração agora ANTES do efeito).
- **Prevenção:** novo script `npm run verify` (typecheck + testes + build). Rodar sempre antes de publicar.

## 🆕 NOVIDADES DESDE O ÚLTIMO STATUS (08/12 → 12/12/2026)

Commits `1ac7dce` → `f1830b1` (branch `main`, sem remote, release local):

- **Meus Agentes** (até 3 por vendedor): tela AgentsPanel, criação/listagem/exclusão/toggle de agentes, slug duplicado → 409, isolamento multi-tenant (não vaza agentes de outro vendedor), migração segura de publicações legacy para a tabela `agents` na primeira leitura de GET /api/agents.
- **Controle de planos (Kiwify):** essencial = 1 agente ativo, profissional = 3, sem plano / vencido / cancelado = bloqueia criação e toggle; webhook Kiwify consolidado (`GET /api/agents/subscription`).
- **Chat público respeita desligamento:** agente inativo ou assinatura inativa → responde `deactivated` e não continua a venda, mesmo em conversa já aberta (`api/public/chat.js`).
- **Correções:** tela preta ao abrir Meus Agentes + ErrorBoundary + TypeScript; tela preta na raiz; header `x-user-id` no AgentsPanel; campo de bônus na ficha/link público; prefixo `public.` removido de nomes de tabela no `subscriptionStore` (estava tratando vendedor com plano ativo como "sem plano"); texto de instrução interna de SQL removido da tela de planos.

## 🧪 Estado verificado (12/12/2026)
- `npm run verify` → **typecheck ✅ · 138 testes / 0 falhas ✅ · build ✅** (apenas warning de chunk > 500 kB).
- **Produção (https://x1ghost.com) verificada em 08/12** continua válida: config do dono no store durável, `/api/agent/config`, `/api/funnel/publish`, `/api/public/chat`, slug reservado → 404, TDZ do FlowBuilder resolvido no bundle.
  - `GET /api/agent/config` → `hasFlow=True`, `paymentConfig=True`, `defaultMethod=external_link`, `externalLink=https://pay.kiwify.com.br/PEkfmo3`, `public_slug=legado-do-natal`, preço 27,00. ✅
  - `POST /api/agent/config` (salvar) → 200 e o GET seguinte devolve **tudo** (pix/entrega/provider intactos). ✅
  - `GET /api/funnel/publish?slug=legado-do-natal` → `backend: "supabase"`, sem warnings. ✅
  - `GET /api/public/chat?slug=legado-do-natal` → produto, preço, link e `payment_config` corretos. ✅
  - Slug reservado (`seller-config-*`) → **404** em `/api/funnel/publish` e `/api/public/chat`. ✅
  - Bundle publicado:TDZ do FlowBuilder **resolvido** (checado no JS servido). ✅
- **Supabase:** `public_attendances` com 2 linhas — `legado-do-natal` (publicação real) e `seller-config-user_3lni8ueccfgzfqjtoipjm9a6jzc` (config do vendedor). O lixo `meu-atendimento` foi apagado.

## ⏳ Pendências (ordem) — PRÓXIMA AÇÃO

1. **Rodar `docs/sql/seller_configs.sql` no Supabase** (Dashboard → SQL Editor → Run) — cria `public.seller_configs` (`create table if not exists`, idempotente, sem risco de perda de dados). Hoje a config usa fallback em `public_attendances`; a tabela própria é o caminho definitivo. **Não consigo rodar SQL direto aqui (sem `psql`/`DATABASE_URL`; só chaves REST) — executar no dashboard do Supabase.**
2. **Rodar `docs/sql/settings.sql` no Supabase** (Dashboard → SQL Editor → Run) — cria `public.settings` com policy permissiva para a chave `anon`; sem ela a aba "Pixels e Rastreamento" não carrega. Mesmo ponto acima: executar no dashboard.
3. **Validar com o dono, no navegador:** salvar a aba Checkout → **recarregar a página** → os campos precisam continuar preenchidos; e abrir `/c/legado-do-natal` → conversa não pode voltar ao início.
4. **Blob suspenso**: dashboard Vercel → Storage → store `store_9mWglPqGSAq2rx1l` → descobrir o motivo (limite do Hobby). Uploads de PDF/avatar dependem dele; Supabase Storage já é o caminho principal.
5. **Gap MP**: gerar preferência `checkout/preferences` com `external_reference` no backend (venda via chat sem link manual).
6. **Varredura de segurança multi-tenant**: `x-user-id` + posse do slug em todo endpoint de painel.
7. **Adaptador Cakto**: implementado + testes verdes; validação REAL pendente.
8. **Aba Pedidos & Vendas**: coluna e-mail do comprador, ID do gateway, exportar CSV, limpar pedidos de teste.

## 🗂 Estado da infraestrutura (verificado 08/12/2026)
- Clerk: `pk_test_Z2FtZS1zd2luZS03ODE3` (instância **test**). `CLERK_SECRET_KEY` **NÃO está** na Vercel — por isso o `public_metadata` não era (e não é) a fonte confiável da config.
- Clerk metadata: **limite de 8 KB** em public/private (medido).
- Supabase: `ckjlfruahjopkgsoyitu` — `public_attendances`, `orders`, `order_events`, `webhook_events` existem; `settings` **não**; `seller_configs` **ainda não** (fallback ativo).
- Vercel Blob: store `store_9mWglPqGSAq2rx1l` **suspenso** (escrita bloqueada).
- Produção: https://x1ghost.com (projeto `kraque`, team `toniels-projects-54ed03b8`).
- Mercado Pago: webhook real validado (Pix R$1 aprovado, `providerTestPassedAt = 2026-11-15T18:48:01.206Z`).

## 📁 Estado do git
- `master`, sem remote (release é local).
- `d3a9b52` (16/11) → `8280502` (fix do reload + e-mail Brevo + isolamento dos testes) → `280a155` (STATUS) → **`8af235b` (TDZ do FlowBuilder)**.

## 📌 Contexto do projeto (inalterado)
- SaaS de chatbot de vendas: chat com visual idêntico ao WhatsApp, IA vendedora **100% autônoma** (modo `autonomous`, sem funil engessado), uploads, persona, fechamento (PDF no chat / checkout externo / Pix manual) e liberação automática pós-pagamento.
- Dev: `npm run dev` (Vite :3000) · `npm run server` (Express :5000) · `npm run build` · `npm test` · `npm run typecheck` · **`npm run verify` (typecheck + testes + build — rode antes de publicar)**.

## 🔑 Regras FIXAS do projeto (não violar)
1. **IA = `gemini-2.5-flash`**. **NUNCA usar `gemini-pro-latest` no código**.
2. **Funil engessado proibido** — tudo via prompt generativo (modo `autonomous`). Não reintroduzir `step_1..step_6`.
3. **NÃO mexer em `api/engenharia-reversa.js`** (estabilizado; regra do dono).
4. Chat web entrega **só texto** da IA (sem voz/áudio de IA); áudio somente se o vendedor subir gravação própria.
5. Idioma com o dono: **português BR**.
6. **Testes nunca tocam armazenamento de produção** (guard `server/src/testIsolation.js`).

## 🗂 Pontos-chave do código
- `server/src/index.js` — servidor local; handlers `api/*.js` + `/api/health` + `/api/test-email`.
- `server/src/sellerConfigStore.js` — **NOVO**: config do vendedor (Supabase `seller_configs` → fallback `public_attendances` → memória).
- `server/src/testIsolation.js` — **NOVO**: guard que impede os testes de tocar produção.
- `server/src/retry.js` — **NOVO**: retry com backoff (Supabase intermitente na Vercel).
- `server/src/publicationStore.js` — publicações (`public_attendances` → Blob → memória) + retry + guard.
- `server/src/orderRepository.js` — pedidos (`orders` → Blob → memória) + retry + guard.
- `api/agent/config.js` — config do agente (GET/POST) → store durável + espelho Clerk enxuto.
- `api/funnel/publish.js` — publica/consulta; bloqueia slugs reservados.
- `src/lib/checkoutState.ts` — **NOVO**: reidratação do estado de checkout a partir do flow.
- `src/components/admin/FlowBuilder.tsx` — checkout/gateway, ficha guiada, slug `/c/{slug}`.
- `src/components/chat/ChatContainer.tsx` — simulador + chat público; restaura `hasStarted`; não zera a sessão no reload.
- `src/App.tsx` — abas admin + rota pública `/c/:slug`; sinal `remoteConfigLoaded`.
- `tools/seed-seller-config.mjs` — **NOVO**: semeia/repara a config do vendedor no store durável.
- `docs/sql/settings.sql` — pixels Meta/TikTok por `user_id` (rodar no Supabase).
- `docs/sql/seller_configs.sql` — **NOVO**: config do vendedor (rodar no Supabase).
- `docs/sql/x1_storage_tables.sql` — `public_attendances`, `orders`, `order_events`, `webhook_events` (já rodado).
