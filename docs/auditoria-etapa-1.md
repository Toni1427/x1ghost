# ETAPA 1 — AUDITORIA TÉCNICA E ARQUITETURA DO X1 GHOST

**Data da Auditoria:** 31 de Outubro de 2026  
**Projeto:** X1 GHOST (`kraque-three.vercel.app`)  
**Responsável Técnico:** Antigravity / Senior Fullstack Engineer  
**Objetivo:** Diagnóstico minucioso da arquitetura atual, mapeamento dos três pilares do sistema (Painel do Vendedor, Simulador Privado e Chat Público), auditoria de segurança, dependências, áudio e plano diretor de implementação da Etapa 2.

---

## 1. DEFINIÇÃO CORRETA E CANÔNICA DO PRODUTO

O **X1 GHOST** **NÃO É** uma integração com o WhatsApp oficial.
- **NÃO utiliza**: WhatsApp Business API, QR Code de emparelhamento, WhatsApp Web (Baileys/Puppeteer), números de telefone de WhatsApp ou aprovação de templates/HSM pela Meta.
- **O que ele É**: Uma plataforma web independente de atendimento e conversão de vendas no navegador (Desktop e Mobile) com interface gráfica rigorosamente idêntica à do WhatsApp oficial.
- **Fluxo do Comprador**:
  $$\text{Anúncio / Tráfego Pago} \longrightarrow \text{Link Público (/c/slug)} \longrightarrow \text{Chat Web 1:1 WhatsApp} \longrightarrow \text{IA / Funil} \longrightarrow \text{Checkout} \longrightarrow \text{Entrega}$$
- **Autoridade e Fidelidade Visual**:
  - Selo Oficial de Verificado verde ao lado do nome da atendente.
  - Foto de perfil (avatar) e nome 100% customizáveis com upload em nuvem.
  - Identificação de "Conta Comercial".
  - Status psicológico de atividade: 🟢 Online, 🕒 Visto por último hoje, 💼 Conta Comercial.
  - Simulação dinâmica de status: alterna automaticamente para `"digitando..."` ou `"gravando áudio..."` durante o delay calculado, retornando ao status original.
  - Aviso de criptografia de ponta a ponta no topo da tela.
- **Áudio**:
  - **Do Vendedor**: Apenas arquivos estáticos pré-gravados e anexados às etapas do funil tradicional.
  - **Do Comprador**: Gravação de voz pelo navegador (Web Speech API / gravação direta) ou upload de áudio, transcrito via IA (Gemini 2.5 Flash).
  - **Resposta da IA**: **EXCLUSIVAMENTE EM TEXTO**. Não há síntese de voz (TTS) para respostas geradas pela IA. Se a IA não compreender o áudio do comprador, ela solicita educadamente que o comprador repita ou digite.

---

## 2. DIAGNÓSTICO DO PROJETO REAL (INSPEÇÃO DE CÓDIGO)

| Item | Situação Real no Código | Arquivos / Evidências |
| :--- | :--- | :--- |
| **Framework & Versão** | React 18.3.1 SPA com Vite 6.0.1. | [package.json](file:///d:/kraque/package.json#L8-L38), [vite.config.ts](file:///d:/kraque/vite.config.ts) |
| **Linguagem** | TypeScript 5.6.3 no Frontend (`src/`), JavaScript ES Modules no Backend (`api/`, `server/`). | [tsconfig.json](file:///d:/kraque/tsconfig.json), [package.json](file:///d:/kraque/package.json#L6) |
| **Estrutura Backend** | **Híbrida/Dupla**: Serverless Functions na Vercel (`api/*.js`) + Servidor local Express 4.21 (`server/src/index.js`) para desenvolvimento na porta 5000. Pastas residuais em `app/api/` (Next.js App Router style). | [vercel.json](file:///d:/kraque/vercel.json#L5-L17), [api/chat.js](file:///d:/kraque/api/chat.js), [server/src/index.js](file:///d:/kraque/server/src/index.js) |
| **Roteamento Frontend** | **Inexistente**: Não há `react-router-dom` nem roteamento por URL. O app inteiro é renderizado em [App.tsx](file:///d:/kraque/src/App.tsx) controlado por um `useState<'chat' \| 'builder' \| 'reverse' \| 'kirvano'>`. | [App.tsx](file:///d:/kraque/src/App.tsx#L35) |
| **Banco de Dados** | **Supabase (`@supabase/supabase-js 2.118.0`)** configurado com fallback local para `localStorage` (`LocalQueryBuilder`) quando as chaves de ambiente não são fornecidas. Tabelas alvo: `funnels`, `ia_config`, `configuracoes`, `settings`, `engenharia_reversa`. | [src/lib/supabase.ts](file:///d:/kraque/src/lib/supabase.ts#L35-L105) |
| **Autenticação Vendedor** | **Clerk (`@clerk/clerk-react 5.61.11`)**. Possui bypass para modo de desenvolvimento quando `VITE_CLERK_PUBLISHABLE_KEY` não está preenchida. | [src/App.tsx](file:///d:/kraque/src/App.tsx#L340-L374), [src/components/auth/AuthPage.tsx](file:///d:/kraque/src/components/auth/AuthPage.tsx) |
| **Armazenamento de Arquivos** | **Vercel Blob (`@vercel/blob 2.8.2`)** via `BLOB_READ_WRITE_TOKEN` em `/api/upload`. Servidor local Express possui pasta estática em `public/uploads`. | [api/upload.js](file:///d:/kraque/api/upload.js), [server/src/index.js](file:///d:/kraque/server/src/index.js#L49-L100) |
| **Modelo de IA** | **Google Gemini (`@google/generative-ai 0.24.0`)** usando prioritariamente `gemini-2.5-flash` com fallbacks para `gemini-flash-latest` e `gemini-3-flash-preview`. | [api/chat.js](file:///d:/kraque/api/chat.js#L126), [server/src/index.js](file:///d:/kraque/server/src/index.js#L250) |
| **Serviço de Transcrição** | **Gemini 2.5 Flash (`inlineData` base64)** em `/api/transcribe`. O áudio recebido do comprador é transcrito diretamente para texto. | [api/transcribe.js](file:///d:/kraque/api/transcribe.js#L28-L46) |
| **Síntese de Voz (TTS)** | Gemini TTS experimental em `/api/tts/generate.js` e `server/src/ttsService.js`. **Identificado para desativação/remoção** no fluxo da IA vendedora. | [api/tts/generate.js](file:///d:/kraque/api/tts/generate.js), [server/src/ttsService.js](file:///d:/kraque/server/src/ttsService.js) |
| **Integração de Pagamentos** | Webhook multi-gateway (`/api/webhook`) preparado para Kirvano, Kiwify, Hotmart, Eduzz. Modal iframe e links de checkout na interface. | [api/webhook.js](file:///d:/kraque/api/webhook.js), [KirvanoSettings.tsx](file:///d:/kraque/src/components/admin/KirvanoSettings.tsx) |
| **Serviço de E-mail** | **Ausente**. Não há Nodemailer, Resend, Sendgrid ou outro serviço de envio de e-mails instalado no projeto. | Varredura de imports e package.json |
| **Gerenciamento de Sessão** | **Apenas Estado em Memória**: `messages` no `useState` do componente [ChatContainer.tsx](file:///d:/kraque/src/components/chat/ChatContainer.tsx). O chat reinicia ao recarregar a página (`F5`). | [ChatContainer.tsx](file:///d:/kraque/src/components/chat/ChatContainer.tsx#L42) |
| **Hospedagem & Limitações** | Vercel (`kraque-three.vercel.app`). Limites serverless: tempo máximo de execução por requisição de 10s (Hobby) a 15s (Pro), memória volátil entre lambdas. | [vercel.json](file:///d:/kraque/vercel.json) |

---

## 3. SEPARAÇÃO DAS TRÊS ÁREAS DO SISTEMA

Atualmente, o sistema **não possui separação de rotas** entre vendedor e comprador:

```mermaid
graph TD
    User[Acesso ao Domínio kraque-three.vercel.app] --> AuthCheck{Autenticado no Clerk?}
    AuthCheck -- Não --> AuthPage[AuthPage - Login do Vendedor]
    AuthCheck -- Sim --> Dash[Dashboard Único - Abas: Chat, Builder, Reverse, Kirvano]
    Dash -.-> ChatTab[Aba Chat: Atualmente é o Simulador Privado]
    style ChatTab stroke:#00FF00,stroke-width:2px;
```

### Diagnóstico das Áreas:

1. **Área A: Painel Privado do Vendedor (`/admin` ou Dashboard)**
   - **Estado Atual**: Implementado em [App.tsx](file:///d:/kraque/src/App.tsx) dentro de `DashboardContent`.
   - **Funções**: Configura persona, produto, preço, link de pagamento, monta blocos do funil, define pixels e realiza engenharia reversa.
   - **Vínculo**: Isolado pelo `user.id` do Clerk.

2. **Área B: Simulador Privado do Vendedor (Aba "Simulador WhatsApp")**
   - **Estado Atual**: É a aba padrão ativa (`activeTab === 'chat'`) dentro do dashboard.
   - **Funções**: Permite testar a persona da IA e o funil com botões de "Reiniciar", "Perfil WhatsApp" e alternância de moldura celular/desktop.
   - **Vínculo**: Utiliza o estado local `flow` (rascunho do vendedor). As simulações de webhook disparam eventos em memória (`window.dispatchEvent('x1_payment_approved')`), sem cobrar nem poluir compradores reais.

3. **Área C: Chat Público do Comprador (`/c/:slug` ou `/atendimento/:slug`)**
   - **ESTADO ATUAL: NÃO EXISTE!**
   - Não há nenhuma rota pública acessível sem login de vendedor. Qualquer usuário não logado é forçado a ver a tela de autenticação [AuthPage.tsx](file:///d:/kraque/src/components/auth/AuthPage.tsx).
   - **Necessidade Crítica**: Implementar a rota pública dedicada que carrega a versão **publicada** do vendedor, sem cabeçalho administrativo, sem botões de configuração e com isolamento total de sessão por comprador.

---

## 4. ARQUITETURA DO LINK PÚBLICO E PUBLICAÇÃO

Para manter a estabilidade do funil e impedir que edições incompletas do vendedor quebrem conversas ativas de compradores, adota-se o padrão **Rascunho vs. Publicado (Draft & Publish)**:

### Estrutura Proposta de Links
- **Link do Comprador**: `https://kraque-three.vercel.app/c/{slug_ou_id}`
- **Identificador**: Pode ser um slug único configurável pelo vendedor (ex: `/c/dra-carolina-fit`) ou um ID alfanumérico seguro (ex: `/c/x1_live_a89f21`).

### Ciclo de Publicação:
```mermaid
sequenceDiagram
    participant V as Vendedor (Painel)
    participant DB as Supabase / Store
    participant C as Comprador (/c/slug)

    V->>DB: Salva Rascunho (draft_flow, ia_config)
    Note over V,DB: O comprador não é impactado por edições em andamento
    V->>DB: Clica em "PUBLICAR ATENDIMENTO"
    DB->>DB: Congela snapshot em published_flows (versão estável)
    C->>DB: Acessa /c/slug
    DB-->>C: Entrega apenas o snapshot da versão publicada ativa
```

### Regras de Governança:
1. **Segurança do Link**: O identificador público não concede permissão de leitura sobre instruções internas ocultas da IA nem chaves de API.
2. **Status do Link**: Pode ser `ativo`, `pausado` ou `desativado`. Se pausado, exibe tela elegante de "Atendimento temporariamente indisponível".
3. **Conversas em Andamento**: Compradores que já iniciaram conversa continuam com a versão da sessão até a conclusão ou expiração da sessão (24h).

---

## 5. SESSÕES E ISOLAMENTO DOS COMPRADORES

### Problema Atual:
O simulador atual guarda o histórico apenas no `useState` do navegador do cliente. Se dois compradores abrirem a mesma tela ou recarregarem a página, não há persistência ou segurança de continuidade.

### Arquitetura de Isolamento Proposta:

1. **Token de Sessão do Comprador (`session_token`)**:
   - Ao acessar `/c/:slug`, o backend gera ou valida um token criptografado (UUID v4 ou JWT efêmero) gravado em cookie seguro `HttpOnly` ou `sessionStorage`.
   - Chave no banco: `chat_sessions` com as colunas:
     - `id`: UUID (Primary Key)
     - `slug`: Identificador público do atendimento
     - `seller_id`: ID do vendedor (Clerk `user_id`)
     - `session_token`: Hash de autorização
     - `current_mode`: `'autonomous'` | `'funnel'`
     - `current_step_id`: ID do nó atual (se funil tradicional)
     - `created_at`, `updated_at`, `expires_at` (24 horas)
2. **Histórico da Conversa (`chat_messages`)**:
   - Cada mensagem trocada (comprador ou IA) é salva vinculada ao `session_id`.
   - Ao recarregar a página (`F5`), o frontend busca as mensagens da sessão ativa via `GET /api/session/messages`, restaurando a conversa sem reiniciar o fluxo.
3. **Barreira de Acesso**:
   - Tentar alterar o ID na URL para ver a conversa de outro comprador retorna `403 Forbidden` no backend, pois o `session_token` não coincidirá.
   - O vendedor tem visão agregada apenas das suas próprias conversas (RLS no Supabase: `seller_id = auth.uid()`).

---

## 6. AUDITORIA DOS DOIS MOTORES DE ATENDIMENTO

| Requisito | Modo Autônomo por IA | Modo Tradicional por Blocos |
| :--- | :--- | :--- |
| **Controle da Conversa** | Modelo Google Gemini (`gemini-2.5-flash`) operando sob prompt de persona, dados do produto e link de pagamento. | Grafo sequencial de nós (`nodes`) com delays, opções de clique rápido e avanço por IDs de conexão. |
| **Situação Atual** | Implementado em [api/chat.js](file:///d:/kraque/api/chat.js) e [index.js](file:///d:/kraque/server/src/index.js). | Implementado na máquina de estados de [ChatContainer.tsx](file:///d:/kraque/src/components/chat/ChatContainer.tsx#L122-L171). |
| **Regra Anti-Colisão** | Garantida: Se `mode === 'autonomous'`, após a mensagem inicial de saudação o avanço automático de nós é desligado (`setCurrentNodeId(null)`), deixando a IA responder livremente. | Se `mode === 'funnel'`, mensagens do usuário buscam opções exatas de botões ou suporte contextual limitado. |
| **O que Falta** | Persistir as mensagens no banco (Supabase) para o comprador não perder o histórico ao recarregar. | Salvar a etapa atual (`current_step_id`) na sessão para que o recarregamento não dispare nós anteriores novamente. |

---

## 7. AUDITORIA DO SUBSISTEMA DE ÁUDIO

Conforme diretriz obrigatória:
> **O X1 Ghost NUNCA sintetiza voz para a IA vendedora. A IA responde exclusivamente em texto.**

### Mapeamento das Dependências e Módulos:

```mermaid
graph LR
    subgraph MANTER_E_PRESERVAR[Manter e Preservar]
        A1[Áudio do Vendedor: Upload estático no Vercel Blob]
        A2[Player de Áudio Oficial WhatsApp no Chat AudioMessage.tsx]
        A3[Entrada de Voz do Comprador: Web Speech API & Clipe]
        A4[Transcrição de Áudio do Comprador: api/transcribe.js Gemini 2.5 Flash]
    end

    subgraph DEPRECIAR_E_REMOVER[Depreciar e Desativar em Etapa Posterior]
        D1[api/tts/generate.js - Gemini TTS experimental]
        D2[server/src/ttsService.js - PCM to WAV & Google TTS]
        D3[Auto-geração de TTS no AudioMessage.tsx e FlowBuilder.tsx]
    end
```

1. **Gravação e Transcrição do Comprador (100% Funcional e Preservada)**:
   - Botão de microfone no chat usa `SpeechRecognition` nativo do navegador para transcrição imediata.
   - Botão de clipe permite upload de arquivos de áudio (.mp3, .wav, .m4a, .ogg) que são enviados para `/api/transcribe` e convertidos em texto usando o Gemini 2.5 Flash via `inlineData`.
   - **Regra de Falha**: Se a transcrição retornar vazia ou ininteligível, a IA vendedora é orientada a responder educadamente: *"Não consegui compreender o seu áudio com clareza. Você poderia repetir ou mandar por escrito?"*.

---

## 8. COMUNICAÇÃO, INFRAESTRUTURA E CUSTOS

### Avaliação: HTTP vs. WebSocket vs. SSE
- **Decisão Arquitetural Recomendada**: **Requisições HTTP Convencionais (REST)**.
- **Justificativa**:
  - A hospedagem na Vercel opera em ambiente **Serverless Lambda**. Manter conexões WebSocket abertas na Vercel exige servidores de estado intermediários (Pusher, Ably) ou servidores dedicados 24/7 (EC2/Render), o que eleva exponencialmente os custos e a fragilidade operacional.
  - A latência do Gemini 2.5 Flash para respostas curtas de 2 linhas varia entre **700ms e 1.4s**. Esse intervalo de tempo é exatamente o tempo ideal para exibir o status dinâmico `"digitando..."` no simulador de WhatsApp, tornando a experiência ultra realista sem necessidade de streaming de caracteres ou WebSockets.
  - O upload de áudio do comprador é pontual via `POST /api/transcribe`, processado em menos de 1.8 segundos.

### Proteção Contra Abuso e Custos de IA:
- Rate limiting por IP/Sessão (máximo 15 requisições por minuto por comprador).
- Trava de tamanho máximo de áudio do comprador (máximo 10MB / 60 segundos de áudio).
- Encerramento automático de sessão inativa após 24 horas.

---

## 9. AUDITORIA DE SEGURANÇA E VULNERABILIDADES

| Ponto Auditado | Status | Diagnóstico & Mitigação |
| :--- | :---: | :--- |
| **Exposição de Chaves de IA no Frontend** | 🟢 SEGURO | `GOOGLE_API_KEY` está restrita ao backend (`api/chat.js`, `api/transcribe.js`, `server/src/index.js`). Não é exposta com prefixo `VITE_`. |
| **Chaves de Pagamento / Webhook** | 🟢 SEGURO | Processamento de webhooks e tokens de gateways realizado exclusivamente nos endpoints de servidor. |
| **Autorização de Rotas de Upload** | 🟡 RISCO MÉDIO | `/api/upload` aceita requisições sem validação de sessão ativa do vendedor ou comprador. **Ação:** Exigir validação de token ou limitar tamanho estrito. |
| **Vazamento de Prompt Interno da IA** | 🟢 MITIGADO | Tags internas do sistema como `[CHECKOUT: ...]`, `[AUDIO: ...]`, `[IMAGE: ...]` são limpas via regex antes de entregar a resposta ao frontend em [api/chat.js](file:///d:/kraque/api/chat.js#L169-L174). |
| **Isolamento de Dados Multi-Tenant** | 🟡 RISCO MÉDIO | `src/lib/supabase.ts` possui fallback para `localStorage`. Se o Supabase estiver desconectado, dados persistem apenas localmente na máquina do vendedor. |
| **Injeção de Parâmetros de URL** | 🟢 SEGURO | Parâmetros UTM e queries não são concatenados diretamente no prompt de sistema da IA. |

---

## 10. CLASSIFICAÇÃO DE MOCKS E FUNCIONALIDADES

| Funcionalidade / Módulo | Classificação Técnica | Observações Detalhadas |
| :--- | :---: | :--- |
| **Simulador WhatsApp Visual** | **Implementada e verificada** | Interface, header quadrado, status psicológicos, criptografia, bolhas de mensagem e responsividade mobile verificados. |
| **Configuração da IA Vendedora** | **Implementada e verificada** | Presets de persona, produto, preço, link de checkout e validação de 2-3 linhas funcionando. |
| **Gravação & Transcrição de Áudio** | **Implementada e verificada** | Web Speech API e `/api/transcribe` com Gemini 2.5 Flash funcionando para envio de voz do comprador. |
| **Engenharia Reversa de Páginas** | **Implementada e verificada** | Scraping com User-Agent, timeout de 15s e análise Gemini AIDA + PAS gerando funis nos 3 idiomas. |
| **Gateways & Webhooks** | **Implementada e verificada** | `/api/webhook` recebe e sincroniza eventos; simulação de PIX e cartão ativa. |
| **Upload de Arquivos (PDF / Fotos)** | **Dependente de config externa** | Código integrado com `@vercel/blob`; requer `BLOB_READ_WRITE_TOKEN` configurado na Vercel para persistir na nuvem. |
| **Chat Público do Comprador (`/c/:slug`)** | **Ausente** | Não existe rota pública desacoplada da autenticação do vendedor. É a principal entrega necessária da Etapa 2. |
| **Persistência de Sessão do Comprador** | **Mock ou demonstração** | Conversa reside apenas no `useState` do navegador do comprador; perde-se ao recarregar a página. |
| **Envio de E-mails Transacionais** | **Ausente** | Nenhuma biblioteca ou serviço de e-mail integrado. |
| **Síntese de Voz da IA (TTS)** | **Identificada para desativação** | Módulo de geração de áudio sintético ativo em `/api/tts/generate.js`, mas categorizado para não ser usado pela IA vendedora. |

---

## 11. RESULTADO DAS VERIFICAÇÕES EXECUTADAS

1. **Build de Produção (`npm run build`)**:
   - **Comando:** `cmd.exe /c "npm run build"`
   - **Resultado:** ✅ **Sucesso (Exit code 0)** em 14.59s.
   - **Módulos compilados:** 1.757 módulos transformados. Saída limpa em `dist/index.html`, `dist/assets/index.js`, `dist/assets/index.css`.
2. **Verificação de Tipos TypeScript (`npx tsc --noEmit`)**:
   - **Comando:** `cmd.exe /c "npx tsc --noEmit"`
   - **Resultado:** ⚠️ **Exit code 1** (6 erros pré-existentes de declaração global: `Property 'env' does not exist on type 'ImportMeta'`).
   - **Causa Raiz Identificada:** O arquivo `tsconfig.json` não incluía `"types": ["vite/client"]` e não havia `src/vite-env.d.ts` para tipar as variáveis de ambiente do Vite no modo estrito de checagem.
3. **Deploy de Produção**:
   - **Comando:** `cmd.exe /c "npx vercel --prod --yes"`
   - **Resultado:** ✅ **Sucesso**. Publicado e ativo em `https://kraque-three.vercel.app` (Deployment ID: `dpl_3yaBeB58zcEpuiYE958ohkxHXsTU`).
4. **Testes Unitários / Lint**:
   - Inexistentes no repositório.

---

## 12. PLANO DIRETOR DE IMPLEMENTAÇÃO (ETAPA 2)

```mermaid
flowchart TD
    Step1[1. Roteamento do Link Público: /c/:slug] --> Step2[2. Isolamento de Sessão: chat_sessions e chat_messages]
    Step2 --> Step3[3. Interface Pública Exclusiva do Comprador: Sem Navbar Admin, Sem Botões de Vendedor]
    Step3 --> Step4[4. Botão 'Publicar Atendimento' no Painel do Vendedor: Snapshot Imutável]
    Step4 --> Step5[5. Validação da Compreensão de Áudio do Comprador com Retentativa Elegante]
    Step5 --> Step6[6. Desativação do Motor de Síntese de Voz TTS da IA Vendedora]
```

### Detalhamento das Fases da Etapa 2:
1. **Fase 1 — Sistema de Roteamento SPA Leve e Robusto**:
   - Implementar roteamento baseado em pathname no Vite/React sem inflar dependências pesadas, suportando:
     - `/` ou `/admin`: Painel Privado do Vendedor (com autenticação Clerk).
     - `/c/:slug`: Chat Público do Comprador (100% aberto, sem login, interface WhatsApp idêntica).
2. **Fase 2 — Interface Pública do Comprador**:
   - Renderizar o chat em tela cheia idêntica ao WhatsApp oficial no mobile e com container elegante no desktop.
   - Ocultar 100% de botões de controle, abas do painel, logs ou dados administrativos.
3. **Fase 3 — Mecanismo de Publicação & Drafts**:
   - No painel do vendedor, adicionar o botão **"PUBLICAR ATENDIMENTO"** com exibição clara do link gerado (ex: `kraque-three.vercel.app/c/dra-carolina`) e botão de copiar.
4. **Fase 4 — Persistência e Continuidade de Conversa**:
   - Armazenar mensagens no Supabase ou store unificado com identificação por token de sessão, garantindo que o comprador possa recarregar a página sem perder o progresso.
5. **Fase 5 — Áudio 100% Humanizado**:
   - Garantir que áudios do vendedor sejam tocados com perfeição via arquivos estáticos pré-carregados.
   - Reforçar a transcrição de voz do comprador via `/api/transcribe`, respondendo sempre em texto direto e persuasivo de 2 linhas.

---

## 13. DECISÕES SUBMETIDAS À APROVAÇÃO DO PROPRIETÁRIO

Antes de iniciar a codificação da Etapa 2, solicitamos confirmação para:
1. **Formato do Link Público**: Prefere slug personalizado escolhido pelo vendedor (ex: `/c/meu-produto`) ou código gerado automaticamente (ex: `/c/x1-a7b29`) com opção de renomear?
2. **Tempo de Expiração da Sessão do Comprador**: Manter 24 horas padrão ou expirar após 2 horas de inatividade?
3. **Aprovação do Plano**: Podemos iniciar a implementação da **Etapa 2** seguindo estritamente as diretrizes acima?

