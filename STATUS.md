# 📌 STATUS DO PROJETO — X1 GHOST (D:\kraque)

> **Última atualização:** 06/11/2026 (madrugada), ao fim da sessão de trabalho.
> **Propósito deste arquivo:** memória permanente. Ao retomar os trabalhos, LER ISTO PRIMEIRO.

## 🎯 O que é o projeto
SaaS de chatbot de vendas (X1 GHOST): chat com visual idêntico ao WhatsApp, IA vendedora **100% autônoma** (sem funil engessado), uploads, persona, fechamento (PDF no chat / checkout externo / Pix manual) e liberação automática pós-pagamento. Fase atual: **estruturando/estabilizando antes de comercializar** ("primeiro rodar liso em todas as funções").

## ⚙️ Como rodar (dev)
- `npm run dev` → frontend Vite em `http://localhost:3000` (testado também por LAN: `192.168.2.6:3000`)
- `npm run server` → servidor local Express em `http://localhost:5000` (Vite faz proxy de `/api` para ele)
- Build: `npm run build` (verde). Testes: `npm test` (19/19 passando).
- `.env` na raiz: `GOOGLE_API_KEY`, `BLOB_READ_WRITE_TOKEN` — nunca pedir para usuário colar.

## 🔑 Regras FIXAS do projeto (não violar)
1. **IA = `gemini-2.5-flash`** (candidatos: `['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-3-flash-preview']`). **NUNCA usar `gemini-pro-latest` no código** — "pro latest" era confusão com o modelo do agente de código (OpenCode). Confirmado via grep: zero ocorrências no projeto.
2. **Funil engessado proibido** — tudo via prompt generativo (modo `autonomous`). Não reintroduzir `step_1..step_6` de funil fixo.
3. **NÃO mexer em `api/engenharia-reversa.js`** (estabilizado; regra do dono).
4. Chat web entrega **só texto** da IA (sem voz robótica/áudio de IA); áudio somente se o vendedor subir gravação própria.
5. Idioma das conversas com o usuário (dono): **português BR**.

## ✅ Feito (histórico da sessão 05–06/11)
- **Rota `/api/chat` no servidor local** (`server/src/index.js`): parente — a rota existia SÓ na Vercel (`api/chat.js`). Servidor local não tinha `POST /api/chat` → frontend recebia 404 e a IA ficava muda. Corrigido importando `chatHandler` de `api/chat.js` (padrão igual aos outros handlers).
- **Card Pix só com intenção real** (`api/chat.js`): antes `paymentAvailable` era `true` sempre que Pix/checkout configurado → card de pagamento aparecia em TODA resposta. Agora: `paymentAvailable = shouldTriggerCheckout && (link || pix)` — card só quando IA emite `[TRIGGER_CHECKOUT]`.
- **Recover do servidor**: removido bloco duplicado/quebrado em `server/src/index.js` (linhas ~330-426, `extractJson` órfão) que causava `SyntaxError: Unexpected token '}'` e o erro "Unexpected end of JSON input" no frontend. Encoding restaurado via roundtrip latin1→utf8 (mojibake).
- **Espião Ghost (renames)**: aba "Engenharia Reversa" → **"Espião Ghost"** (`App.tsx` desktop+mobile); badge → `X1 GHOST • GHOST INTEL`; título → "Espião X1 Ghost → Funil Imbatível"; botão → "Modelar e Criar Meu Funil Imbatível"; descrição nova (prompt de `server/src/index.js` reescrito: gera `systemPrompt`+`productConfig`+`analysis`, sem bloco `flow` de funil).
- **Gateway** (`src/components/admin/FlowBuilder.tsx`): removidos Mercado Pago / Asaas / Stripe do seletor "Provedor de Pagamento". Só resta **"API Genérica (qualquer gateway)"** (webhook/postback) + campo "Entrega do Conteúdo Pós-Confirmação" (PDF/URL/texto).
- **Painel de Pedidos mobile** (`src/components/admin/OrdersPanel.tsx`): coluna "Método" removida; colunas "Entrega" e "Comprovante" escondidas no mobile (`hidden sm:table-cell`); fim da rolagem lateral e do texto cortado.
- **Interface WhatsApp** (alinhada à foto de referência `D:\X1 erros\WhatsApp Image 2026-11-05 at 02.00.36.jpeg`): cabeçalho verde `#075E54` com vídeo/telefone/⋮; faixa "As mensagens dessa conversa estão protegidas"; caixa "Digite aqui..." pill branca + bolão verde `#008069`; `hasStarted=true` (sem tela "Começar Conversa"); `.whatsapp-container height:100%` (caixa nunca some em mobile).
- **Testes**: fix em `tests/pacote1.test.js` (isolamento de env p/ `savePublication` — mock de blob em memória). Suite 19/19 verde.
- **Webhook Kirvano testado**: `purchase_approved` → liberação no Clerk + convite criado; `pix_generated` receptor ok.

## 🩺 Retrato de saúde na gravação deste arquivo
- `/api/health`: ok, gemini+blob configurados.
- `/api/chat`: 200, IA respondendo (autonomous, 2.5-flash), sem card indevido.
- `/api/payment/orders`: 200 (0 pedidos, banco limpo).
- `/api/public/chat`: 200 (atendimento "oficial" ativo).
- Build ✅ / Testes ✅.

## ⏳ Pendências (próximos passos)
1. **TESTE PONTA A PONTA do fluxo real** (o grande next): cadastrar produto real no agente (nome, preço, briefing, Pix/link checkout, avatar) → conversa até intenção → card Pix → comprovante → confirmação manual no painel → entrega pós-pagamento → IA libera acesso. Validar antes de comercializar.
2. **Cota Google (dono vai verificar)**: plano "Gemini Pro" dele pode estar só no app do Google (não muda cota da API). Se ativar billing no projeto que gerou a `GOOGLE_API_KEY` → Free Tier (20 pedidos/dia no 2.5-flash) vira Paid Tier (milhares/dia). Verificar em aistudio.google.com → Billing ou https://ai.dev/rate-limit.
3. **Frontend: reclamar erro silencioso**: `handleSendCustomMessage` em `ChatContainer.tsx` só faz `console.error` no catch — se a API falhar (ex.: 429/503 da Google), o cliente fica sem retorno. Ideia pendente: exibir mensagem de erro tolerante ao falhar (o 429 e 403 já têm tratamento; o catch genérico/gotcha 500 não).
4. Verificar "todas as funções" das telas admin (rota pedidos, upload, avatar, persona) — varredura completa ainda não feita tela a tela.

## 🗂 Pontos-chave do código
- `server/src/index.js` — servidor local; monta handlers de `api/*.js` (chat, public/chat, payment, funnel); handler `/api/reverse-engineer` próprio (prompt Espião).
- `api/chat.js` — prompt IA autônoma (persona, regras anti-invenção, `[TRIGGER_CHECKOUT]`, regra 4/5 → nunca spamar link sem intenção).
- `src/components/chat/ChatContainer.tsx` — chat (handleSendCustomMessage ~L420; card em `data.checkoutUrl || data.paymentAvailable` ~L510).
- `src/components/chat/PaymentCard.tsx` — card Pix/checkout/Beneficiário/Comprovante.
- `src/components/admin/OrdersPanel.tsx` — painel pedidos (tabela responsiva).
- `src/components/admin/FlowBuilder.tsx` — checkout/integração/gateway (só API genérica).
- `src/components/admin/ReverseEngineer.tsx` — Espião Ghost (nova cópia/textos).
- `src/App.tsx` — abas (Espião Ghost = `activeTab 'reverse'`).
- `D:\mob x1\` — 3 prints dos erros já corrigidos (nomes de arquivo descrevem os bugs).

## 🧪 Contexto de infra
- Servidor local deve rodar na porta 5000; CUIDADO ao matar processos node genéricos (usar `Get-NetTCPConnection -LocalPort 5000`).
- Vercel Blob funcionando (uploads de PDF/avatar gravados com sucesso).
- Sem remote Git configurado — release/backup é local. `public/uploads/`, `Engenharia reversa/` (799MB, 32k arquivos), `.rea-hopper-stage-*` ficam FORA do commit.
