# 📌 STATUS DO PROJETO — X1 GHOST (D:\kraque)

> **Última atualização:** 16/11/2026 (madrugada, fim da sessão) — validação do adaptador Cakto em andamento + Blob suspenso + SQL Supabase.
> **Propósito deste arquivo:** memória permanente. Ao retomar os trabalhos, LER ISTO PRIMEIRO.

## 🆕 Atualização de 16/11/2026 (madrugada) — CAKTO NO AR PRA TESTE + BLOB SUSPENSO + FALLBACK SUPABASE
- **Git resolvido**: o "salvamento" que o dono lembrava do Copilot (VS Code) são **checkpoints internos** do agente: refs `refs/agents/<sessão>/checkpoints/turn/0..17` no MESMO repo `D:\kraque` (não aparecem no `git branch`). Nada foi perdido; commits reais no `master`: `dea5c05` (pacote 6: domínio, MP, Resend, SmartGenerator etc., 59 arquivos) e anteriores. Working tree limpo.
- **Sessões do Claude Code de 15/11 noite** (`C:\Users\Usuário\.claude\projects\D--kraque\*.jsonl`): sem trabalho — o agente estava **sem login** ("Not logged in — Please run /login"). Nada a recuperar de lá.
- **Analise dos modelos de mercado (pergunta do dono sobre como SaaS parecidos fazem)**: 3 camadas — (A) link de checkout externo universal; (B) adaptador por gateway (token + segredo de webhook + validação de assinatura + consulta do pagamento na API antes de confiar); (C) checkout nativo no chat (API de criação de pagamento no nome do vendedor — o topo, MP já nessa rota, falta preferência com `external_reference`). Entrega automática por webhook → arquivo/URL/texto + e-mail. O X1 tem A+B implementados; MP validado; Cakto/Kiwify/Kirvano/Hotmart adaptadores prontos (testes verdes), pendente validação real.
- **ADAPTADOR CAKTO: implementado e com testes verdes, validação REAL em andamento** (retomar aqui):
  - Copilot implementou: assinatura `X-Cakto-Signature` (`v1=...`) + `X-Cakto-Timestamp` (anti-replay), detecção por `x-cakto-token`, `parseCaktoAmount`, exigência de valor+moeda no evento aprovado (`api/payment.js` L186, L1055, L1227-1236); opção "Cakto (adaptador verificado)" no FlowBuilder (L2062); testes em `tests/webhookSecurity.test.js` + `tests/etapa5.test.js` — passando.
  - **Produto de teste R$1 criado na Cakto pelo dono.** Webhook criado no painel da Cakto (menu Webhooks → Adicionar Webhook): Nome "X1 Ghost", **URL completa** `https://x1ghost.com/api/payment/webhook?slug=meu-atendimento&provider=cakto` (NÃO usar a URL de preview `kraque-...vercel.app`), produto de teste selecionado, evento **compra/pagamento aprovado**, tipo de disparo **Individual** (envio na hora; agrupado atrasaria a entrega), copiar a **chave secreta** gerada.
  - Segredo colado na aba Checkout do X1. **Publicação FALHOU** (ver abaixo) — retomar: rodar SQL no Supabase → publicar de novo → comprar R$1 → conferir pedido confirmado sozinho no painel → reembolsar R$1.
- **BLOQUEIO DESCObERTO: store do Vercel Blob SUSPENSO** ("This store has been suspended"):
  - Provado por teste direto com o token do `.env`: **leitura (list) OK, escrita (put) bloqueada**.
  - Consequências: "Salvar Checkout e Publicar" falha; painel Pixels "Não foi possível carregar os pixels salvos"; avisos nos testes (`Blob event append failed`).
  - **Fix imediato (em execução pelo dono)**: criar as tabelas no Supabase — arquivo `D:\kraque\docs\sql\x1_storage_tables.sql` (public_attendances, orders, order_events, webhook_events; RLS sem policies públicas; service role acessa). O código (`publicationStore.savePublication`) já tenta **Supabase ANTES do Blob** — com as tabelas, publicar volta a funcionar mesmo com Blob suspenso. Dono estava colando o SQL no SQL Editor do Supabase (projeto "X1 ghost") ao dormir; **confirmar que rodou** ao voltar.
  - **Fix de fundo (não urgente)**: dashboard Vercel (toni1427) → Storage → store do kraque → motivo da suspensão (limite do Hobby estourado): upgrada Pro ou aguarda virada do ciclo de faturamento. Uploads de PDF/avatar vão querer o Blob de volta.
- **Detalhe do painel**: campo "URL do webhook" gerava com domínio de preview porque o painel foi aberto pela URL `kraque-....vercel.app`. **Sempre abrir o painel por https://x1ghost.com** — aí a URL gerada sai com o domínio de produção (FlowBuilder usa `window.location.origin`).
- **Modelo do dono no Claude Code**: ele troca entre Sonnet/Opus no `/model` — irrelevante pro projeto, mas o contexto da sessão anterior ("eu tava fazendo com o git ele parou") foi resolvido pelos itens acima.

## 🆕 Atualização de 15/11/2026 (parte 2) — ENTREGA POR E-MAIL + PIX MANUAL REBAIXADO (deploy feito, produção https://x1ghost.com)
- **Contexto/decisão do dono**: plataforma de venda 100% automática; comprador não pode esperar; produto deve ir pro chat E por e-mail (caso saia do chat); pediu campo de e-mail (não telefone) no pagamento Pix. Decisão: **Pix manual rebaixado para "opções avançadas"** (não removido — preserva quem já usa, custo de remoção alto, nicho zero-taxa existe; reversível em minutos).
- **E-mail de entrega automático IMPLEMENTADO (estrutura completa)**:
  - `server/src/emailService.js` (NOVO): Resend via fetch (`https://api.resend.com/emails`), env `RESEND_API_KEY` + `EMAIL_FROM` (fallback `X1 GHOST <onboarding@resend.dev>`). `sendDeliveryEmailAsync(order)` monta HTML/texto com pedido, produto, valor e bloco de entrega por tipo (`digital_file` → botão baixar; `external_url` → botão acessar; `instructions` → texto). **Nunca lança** — devolve `{sent, reason}` (reasons: `not_configured`, `no_buyer_email`, `resend_<status>`, `unexpected_error`). Falha de e-mail NUNCA bloqueia confirmação de pagamento. `normalizeEmail`/`isValidEmail` exportados.
  - **Order ganha `buyerEmail`** (`src/types/index.ts`): preenchido pelo comprador no cartão/modal OU capturado do webhook MP (`payment.payer.email`).
  - `server/src/orderStore.js`: `createOrder` aceita `buyerEmail` (também aceita em pedido existente pendente); `attachProofToOrder` aceita `buyerEmail` (vai junto com comprovante); NOVO `updateOrderEmail(params)` + `updateOrderEmailAsync` (auditoria `buyer_email_registered`).
  - `api/payment.js`: `action=order` aceita `buyerEmail` (validado, opcional); `action=proof` aceita `buyerEmail`; **NOVO `action=buyer-email`** (POST orderId+buyerSessionId+email, guarda pelo buyerSessionId); **webhook MP captura `payment.payer.email` e grava no pedido antes de confirmar**; envio do e-mail disparado em 2 pontos: confirm manual e webhook approved (await, tolerante a erro, resposta inclui `deliveryEmail`).
  - Frontend: `ProofUploadModal.tsx` tem campo "Seu e-mail (para receber seu produto também por e-mail)" **obrigatório** antes de enviar comprovante (valida regex, envia `buyerEmail` no POST); `PaymentCard.tsx` campo opcional na aba Pix com salvar no blur (props `buyerEmail`/`onSaveEmail`, estados saving/saved/error); `ChatContainer.tsx` tem `saveBuyerEmail()` → `/api/payment/buyer-email` e propaga e-mail pros dois componentes; modal sincroniza e-mail já salvo no cartão (useEffect).
- **PIX MANUAL REBAIXADO na aba Checkout (FlowBuilder)**: seletor agora tem 2 cards principais — "⚡ Automático via Mercado Pago (Recomendado · entrega instantânea)" e "🔗 Link de Checkout Externo (Kiwify, Hotmart e afins)"; Pix manual vive num `<details>` "Opções avançadas" com aviso âmbar: "Modo manual: o dinheiro cai direto na sua conta (sem taxa), mas a entrega só acontece depois de você confirmar cada pagamento no painel...". `<details open={checkoutMode === 'pix_manual'}>` mantém o bloco visível para quem já usa. Default do modo continua `integrated`.
- **Para o e-mail SAIR de verdade (pendente)**: criar conta gratuita no Resend → copiar `RESEND_API_KEY` → `vercel env add RESEND_API_KEY production/preview/development` → verificar domínio `x1ghost.com` no Resend (registros DNS no painel da Vercel, onde o DNS é gerenciado) → definir `EMAIL_FROM` (ex: `X1 GHOST <produto@x1ghost.com>`). Enquanto não configurado: sistema funciona normal, só não envia e-mail (reason `not_configured` nos logs).
- **Análise da aba Pedidos & Vendas solicitada pelo dono** (print com 9 pedidos, 8 confirmados, R$185,99 — quase tudo teste): pedidos de teste poluem métricas ("Meu Produto" = nome default, valores R$1/1.50); falta coluna de e-mail do comprador (agora o dado existe), ação de exibir ID de pagamento MP e exportar CSV; `GHOST-` publicId vem de `generatePublicOrderId()`. A fazer depois.

## 🆕 Atualização de 15/11/2026
- **DOMÍNIO PRÓPRIO NO AR: https://x1ghost.com** — comprado na Hostinger; nameservers alterados para `ns1.vercel-dns.com` / `ns2.vercel-dns.com` (hPanel → Domínios → DNS/Nameservers → Alterar nameservers); domínio adicionado e anexado ao projeto `kraque` via CLI (`vercel domains add x1ghost.com kraque`); `vercel domains verify` retornou `ok/configured_correctly`. Vercel cuida do DNS inteiro (não usar registros A/CNAME manuais da Hostinger).
- **Deploy em produção com o código atual**: `vercel --prod` gerou o deployment `kraque-l7avwiulu...`; Production URL passou a ser https://x1ghost.com. O deploy anterior era de 05/11 (sem integração MP). Testes + build verdes antes do deploy.
- **Causa raiz do "checkout MP não funcionava por causa do domínio"**: DNS ainda apontava para parking da Hostinger (A `2.57.91.91`; www CNAME circular). Armadilha: a página de estacionamento devolve **HTTP 200** — falso positivo. Para checar, usar `nslookup x1ghost.com 1.1.1.1` e conferir se são os IPs da Vercel (`64.29.17.1` / `216.198.79.1`), e testar APIs esperando JSON, não só status 200.
- **Integração Mercado Pago REINTEGRADA** (STATUS de 09/11 dizia que MP havia sido removido do FlowBuilder — desatualizado): provedores `kiwify/kirvano/mercadopago/stripe/hotmart/generic` no `FlowBuilder.tsx` com campo de access token (criptografado); `api/payment.js` tem `fetchMercadoPagoPayment()` (consulta `api.mercadopago.com/v1/payments/{id}`) e validação de assinatura em `server/src/paymentWebhookSecurity.js` (x-signature); testes em `tests/webhookSecurity.test.js`.
- **Vazamento de link placeholder corrigido**: `src/mockData/initialFlow.ts` esvaziou `checkoutUrl` do mock (vazava pro chat real); `server/src/extractorService.js` ganhou `BLOCKED_PAYMENT_HOSTS` (seuproduto.com, example.com, .test/.local etc.) — backend recusa domínio fake mesmo se o frontend enviar.
- **Entrega de imagens da biblioteca no chat (pendência antiga resolvida)**: `api/chat.js` recebe `agent_media_library` (descrição + "enviar_quando"), IA marca `[SEND_IMAGE:n]`, `parseImageSelection()` extrai e devolve `{ reply, image }`; prompt ganhou regra 13: IA nunca escreve URLs no texto (pagamento só via `[TRIGGER_CHECKOUT]` + botão).
- **`docs/sql/settings.sql` criado** (tabela `settings` p/ pixels Meta/TikTok por `user_id`, RLS anon). ABA "Pixels e Rastreamento" depende dela — **EXECUÇÃO NO SUPABASE NÃO CONFIRMADA**; se a aba reclamar, rodar o SQL no SQL Editor.
- **Arquitetura multi-tenant confirmada** (dúvida do dono respondida): link de anúncio de cada vendedor = `x1ghost.com/c/SEU-SLUG` (rota em `App.tsx` L500 → `PublicChatPage` → `/api/public/chat?slug=` → snapshot publicado); painel SaaS na raiz; isolamento por `user_id` do Clerk (`agentRepository` "strictly isolated", settings por `user_id`, pedidos por `sellerId`, sessão do comprador por slug). Falta varredura completa garantindo `x-user-id` + posse do slug em todo endpoint de painel.
- Nota: `/api/health` só existe no servidor local (Express), não na Vercel — 404/HTML lá não é defeito. `/api/public/chat` existe (`api/public/chat.js`) e respondeu 200 em produção.
- Ambiente do dono: Vercel CLI logado como `toni1427` (projeto `kraque`, team `toniels-projects-54ed03b8`).

### 🧪 Estado do teste do checkout Mercado Pago (sessão 15/11, madrugada — PAUSADO, retomar aqui)
- **Configurado no painel do MP (app 7715948504581067, aba Teste)**: URL de teste `https://x1ghost.com/api/payment/webhook?slug=meu-atendimento&provider=mercadopago`; evento **"Pagamentos (legacy)"** marcado; assinatura secreta gerada e colada no X1 Ghost.
- **X1 Ghost (aba Checkout e Pagamentos)**: Access Token + Segredo de assinatura colados. Erro "Configure PAYMENT_WEBHOOK_ENCRYPTION_KEY" resolvido: chave copiada do `.env` local e adicionada na Vercel nos 3 ambientes (`vercel env add ... production/preview/development`) + redeploy. Após isso, "SALVAR CHECKOUT E PUBLICAR" salvou e os dois botões de teste acenderam.
- **"Testar Webhook Real do Checkout" foi clicado** → estado "Aguardando evento aprovado...": o backend gerou `providerTestReference = x1test_edd199787b87c8f6c53bb1bdd64f69341e81` (guardado na publication) e fica polando `/api/payment/webhook-config` até um pagamento MP aprovado chegar com esse `external_reference`. O webhook lê a referência do **pagamento consultado** (`GET /v1/payments/{data.id}`), não do payload.
- **DESCOBERTA: existem 2 apps MP na conta**: 6145176527578528 ("x1 ghost", tipo "Integração para sua conta") e 7715948504581067 (o painel de developers onde os webhooks foram configurados). O token `APP_USR-6145...` deu 401 `"Unauthorized use of live credentials"` (produção nunca ativada; aba Produção mostra só formulário de ativação: setor/site/termos). Ambas as páginas de credenciais agora mostram token `APP_USR-771594850458106...` (app certo).
- **Neste painel não há token `TEST-`** — o formato é `APP_USR-<appid>-...` mesmo.
- **Script pronto**: `D:\kraque\mp-teste-pagamento.ps1` — cria pagamento de teste `POST /v1/payments` (R$10, payment_method_id master, external_reference = código x1test) e imprime `id` (vai no campo "Data ID" do "Simular notificação" do MP), `status` e `external_reference`; mostra a resposta completa do MP em caso de erro. Aceita s/y no aviso.
- **PRÓXIMOS PASSOS (retomar exatamente aqui)**:
  1. Rodar `powershell -ExecutionPolicy Bypass -File D:\kraque\mp-teste-pagamento.ps1` colando o token `APP_USR-771594850458106...` (responder `s` no aviso; Enter no código de teste).
  2. Se 401 "live credentials" de novo → ativar ambiente de produção no painel (formulário setor de atuação + site https://x1ghost.com + termos) e adaptar o script para criar **preferência Checkout Pro** (`POST /checkout/preferences`) com `external_reference` = código x1test, pagar R$1 com outra conta e reembolsar depois.
  3. Pagamento criado → copiar `id` → MP > Webhooks > "Simular notificação" > Pagamentos (legacy) > Data ID = `id` > Enviar → X1 Ghost deve mostrar "Evento real validado. Entrega automática ativada."
  4. Atualizar o campo Access Token no X1 Ghost com o token do app 7715... (webhook e token precisam ser da MESMA aplicação).
  5. Rodar `docs/sql/settings.sql` no Supabase (erro "Não foi possível carregar os pixels salvos" persiste).
- **✅ TESTE DO WEBHOOK REAL MP: CONCLUÍDO COM SUCESSO (15/11 ~18:48 UTC)** — rota final executada:
  - Token do app 7715948504581067 funcional (POST /v1/payments exige header `X-Idempotency-Key`; e-mails de usuário de teste são proibidos com token live → `"Payer email forbidden"` 403 código 4390).
  - Webhook configurado também na aba **Produção** do MP (segredo diferente da aba Teste) e colado no X1 + republish + reinício do teste (novo código `x1test_70ca2181a8c8947b09f8f3aa1f767a6bf099`).
  - Cobrança Pix real de R$1 criada via API (payment `189823245474`, script Pix mode em `mp-teste-pagamento.ps1`), paga pelo dono com Pix do banco pessoal → **status approved/accredited** com `external_reference` casando → **o MP disparou o webhook sozinho** → assinatura validada → `providerTestPassedAt = 2026-11-15T18:48:01.206Z` gravado na publication (Vercel Blob `attendances/meu-atendimento/`).
  - Verificação de estado do servidor: ler o blob mais recente de `attendances/<slug>/` com o SDK `@vercel/blob` + token do `.env` (a tabela Supabase `public_attendances` NÃO existe — publicações caem no fallback Blob; criar SQL da tabela depois).
  - Reembolso dos R$1: `POST /v1/payments/189823245474/refunds` com header `X-Idempotency-Key`.
  - **Consequência prática**: venda real está liberada — comprador paga → MP notifica → X1 valida → entrega automática pós-pagamento funciona.
- **Infra pendente descoberta**: tabela Supabase `public_attendances` não existe (404) — publications/agents estão 100% no fallback Vercel Blob. Criar SQL no Supabase (public_attendances + orders) é recomendável para durabilidade, mas NÃO urgente (Blob funciona).
- **Gap de arquitetura identificado**: X1 não cria preferência MP (`checkout/preferences` inexistente no código) — para venda real via chat, o comprador precisa receber link com `external_reference` do pedido X1; sem isso o webhook não casa. Implementar geração de preferência no backend depois do teste.
- **BUG REPORTADO PELO DONO (investigar após o teste MP)**: ao recarregar a página, as informações da aba "Checkout e Pagamentos" somem (config não recarrega do que foi publicado/salvo) e a conversa no chat com a IA volta do início (sessão não persiste no reload). Suspeita: estado vive só em memória/localStorage do `defaultFlow` e não é restaurado da publicação no load; chat admin não usa `chatSimulatorSession` (que persiste por slug). Prioridade alta — afeta o vendedor real e o comprador.

## 🆕 Atualização de 09/11/2026
- A antiga aba "Espião Ghost" foi substituída na interface pelo **Gerador Smart X1**. O lojista informa dados do produto e recebe uma sugestão de copy e um System Prompt para revisar e copiar manualmente. A tela não oferece URL/scraping, não salva nem aplica o prompt automaticamente.
- Criada a rota `POST /api/smart-generator`; ela rejeita URLs. A geração da copy usa Gemini; o System Prompt é montado deterministicamente a partir dos dados informados.
- "Configurar Agente" agora tem ficha guiada para produto, público, benefícios, preço/parcelamento, pagamento, entrega, garantia/reembolso, FAQ, tom e limites do que a IA não deve prometer. A ficha estruturada é salva/publicada; ativar exige nome e ao menos um benefício. Briefings antigos ficam preservados em orientações adicionais para revisão.
- Testes, typecheck e build passaram nesta sessão. O Gemini retornou erro 429 de cota gratuita durante a sessão; geração pode precisar aguardar a renovação da cota ou habilitar faturamento.
- A entrega de imagens da biblioteca do produto na conversa ainda não está implementada: upload armazena os arquivos, mas a API/chat não os encaminha como mensagens de imagem.
- No fim da sessão, frontend local em `http://localhost:3000/` e API na porta 5000 responderam. Alterações permanecem locais e sem commit; preservar o restante do worktree já modificado.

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
1. **Configurar o Resend** para o e-mail de entrega sair de verdade: conta gratuita → `RESEND_API_KEY` na Vercel (3 ambientes) → verificar domínio `x1ghost.com` no Resend (DNS no painel Vercel) → `EMAIL_FROM` (ex: `produto@x1ghost.com`). Detalhes na seção "parte 2" de 15/11.
2. **BUG DE RELOAD (prioridade máxima)**: aba Checkout e conversa do chat somem ao recarregar a página — config do vendedor não recarrega da publicação e sessão não persiste. Detalhes na seção 15/11.
3. **Checkout Mercado Pago: VALIDADO NO AR** ✅ — webhook real testado com Pix real (ver seção 15/11). Falta: gap de arquitetura (gerar preferência com `external_reference` no backend para o fluxo de venda via chat).
4. Rodar `docs/sql/settings.sql` no Supabase (pixels) + criar SQL de `public_attendances` (hoje tudo cai no Blob).
5. **Varredura de segurança multi-tenant**: garantir `x-user-id` + validação de posse do slug em todo endpoint de painel (rotas de pedidos, upload, avatar, persona, publish) — ninguém pode ler/alterar config, conversa ou venda de outro vendedor.
6. **Frontend: reclamar erro silencioso**: `handleSendCustomMessage` em `ChatContainer.tsx` só faz `console.error` no catch — exibir mensagem de erro tolerante (429/403 já têm tratamento; catch genérico/500 não).
7. **Aba Pedidos & Vendas — melhorias combinadas**: coluna de e-mail do comprador (dado agora existe), ID de pagamento do gateway, exportar CSV, opção de limpar pedidos de teste.
8. Cota Google (429 no SmartGenerator): ativar billing no projeto da `GOOGLE_API_KEY` se a geração falhar de novo.

## 🗂 Pontos-chave do código
- `server/src/index.js` — servidor local; monta handlers de `api/*.js` (chat, public/chat, payment, funnel) + `/api/health` e `/api/reverse-engineer` (Espião; só local).
- `api/chat.js` — prompt IA autônoma (persona, anti-invenção, `[TRIGGER_CHECKOUT]`, regra: nunca escrever URLs, `[SEND_IMAGE:n]` + `parseImageSelection` p/ imagens da biblioteca).
- `api/payment.js` — webhooks/pedidos; `fetchMercadoPagoPayment()` + validação de assinatura por provedor (`server/src/paymentWebhookSecurity.js`).
- `src/components/admin/FlowBuilder.tsx` — checkout/integração/gateway (kiwify/kirvano/mercadopago/stripe/hotmart/generic + access token MP), ficha guiada do agente, slug público e link `/c/{slug}`.
- `src/components/admin/SmartGenerator.tsx` + `api/smart-generator.js` — Gerador Smart X1 (substituiu a antiga aba Espião Ghost; `ReverseEngineer.tsx` foi deletado).
- `src/components/chat/PublicChatPage.tsx` — página do comprador em `/c/:slug`; `src/lib/chatSimulatorSession.ts` — sessão do comprador por slug.
- `src/App.tsx` — abas admin + rota pública `/c/:slug` e `/atendimento/:slug` (~L500).
- `docs/sql/settings.sql` — tabela `settings` (pixels Meta/TikTok por `user_id`) p/ `src/components/admin/CheckoutSettings.tsx`.
- `D:\mob x1\` — 3 prints dos erros já corrigidos; `d:\x1 blindado\` — prints do DNS/domínio (Hostinger hPanel).

## 🧪 Contexto de infra
- Servidor local deve rodar na porta 5000; CUIDADO ao matar processos node genéricos (usar `Get-NetTCPConnection -LocalPort 5000`).
- Vercel Blob funcionando (uploads de PDF/avatar gravados com sucesso).
- Sem remote Git configurado — release/backup é local. `public/uploads/`, `Engenharia reversa/` (799MB, 32k arquivos), `.rea-hopper-stage-*` ficam FORA do commit.
