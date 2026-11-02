# ETAPA 4 — CHAT PÚBLICO DO COMPRADOR, INTERFACE E ÁUDIO

**Data da Entrega:** 31 de Outubro de 2026  
**Projeto:** X1 GHOST (`kraque-three.vercel.app`)  
**Status da Etapa:** Concluída com sucesso, testada e homologada para produção  
**Ambiente de Produção:** [https://kraque-three.vercel.app](https://kraque-three.vercel.app)  

---

## 1. RESUMO EXECUTIVO E PRINCIPAIS ENTREGAS

A Etapa 4 entregou a infraestrutura completa do **Chat Público do Comprador**, a interface web idêntica ao WhatsApp com fidelidade visual 1:1, gravação real de áudio pelo comprador no navegador com validação e transcrição resiliente no backend, isolamento estrito entre os motores de execução (IA Autônoma vs. Funil Tradicional) e gerenciamento seguro de sessões anônimas.

### Principais Entregas:
1. **Rotas Públicas Sem Login (`/c/:slug` e `/atendimento/:slug`):**
   - Acesso direto pelo navegador sem exigir autenticação do Clerk.
   - Resolução dinâmica do atendimento publicado via `api/public/chat?slug=:slug`.
   - Tratamento de atendimento inexistente (`404`), desativado ou não publicado com telas limpas e humanizadas, sem vazamento de stack traces ou identificadores de vendedores.
2. **Separação Rigorosa dos Três Ambientes:**
   - **Painel Administrativo:** exclusivo do vendedor autenticado.
   - **Simulador Privado:** ambiente de testes de rascunhos com pílula de modo e alternadores de teste.
   - **Chat Público do Comprador:** exclusivamente a versão publicada, sem botões de configuração, sem seleção de modo e sem expor metadados internos.
3. **Fidelidade Visual 1:1 WhatsApp Web:**
   - Avatar do atendente com proporção 1:1 circular (`rounded-full aspect-square object-cover`).
   - Selo oficial de verificado e identificação de *"Conta comercial"* ou *"Atendimento virtual"*.
   - Estados de presença em tempo real no cabeçalho: `online` (repouso), `digitando...` (geração de texto) e `gravando áudio...` (processamento de áudio).
   - Banner oficial de criptografia de ponta a ponta reproduzido com precisão nos idiomas suportados (PT, EN, ES).
   - Remoção dos botões inúteis de chamada (telefone e vídeo).
   - Remoção de badges de modo e controles administrativos do chat público.
4. **Compositor de Mensagens com Textarea Multilinha:**
   - Redimensionamento automático de altura conforme o usuário digita.
   - `Enter` envia a mensagem no desktop; `Shift + Enter` insere nova linha.
   - Suporte a composição IME para evitar envios acidentais durante digitação assistida.
   - Limite de 1.000 caracteres com corte limpo e sanitização contra injeção de HTML/scripts.
5. **Gravador de Áudio Real no Navegador (`AudioRecorder.tsx`):**
   - Implementação nativa com `MediaRecorder` e detecção automática de formatos suportados pelo navegador (`audio/webm;codecs=opus`, `audio/webm`, `audio/mp4`, `audio/ogg`, `audio/wav`).
   - Ciclo de gravação: botão de microfone -> contagem de tempo com onda sonora animada e indicador pulsante -> opção de cancelar ou finalizar -> prévia com player (tocar, pausar, arrastar linha de tempo) -> envio ou descarte.
   - Liberação mandatória de recursos: todos os tracks do microfone são interrompidos (`track.stop()`) ao cancelar, enviar ou desmontar o componente.
6. **Validação de Áudio e Transcrição com Gemini (`/api/transcribe`):**
   - Limite máximo de tamanho no backend (15MB).
   - Detecção de silêncio e áudio inaudível via prompt calibrado no Gemini 2.5 Flash (`[INAUDIVEL]`).
   - Sem alucinação de texto em áudios mudos ou com ruído estático: o atendente responde com cortesia solicitando reenvio ou texto.
7. **Isolamento de Modos na Recepção de Áudio:**
   - **Na IA Autônoma:** áudio compreensível é transcrito e processado pela IA comercial, gerando resposta direta em texto.
   - **No Funil Tradicional:** áudio compreensível atua estritamente para desbloquear a etapa de espera (`wait_reply`), avançando o funil pré-configurado **sem acionar a IA autônoma**. Áudios inaudíveis mantêm a etapa em espera.
8. **Sessão Anônima e Persistência do Comprador (`buyerSession.ts`):**
   - Escopo isolado por atendimento (`x1_buyer_session_${slug}`).
   - Histórico mantido intacto após recarregar a página (F5).
   - Compradores e abas distintas não compartilham nem poluem o histórico alheio.
   - Deduplicação e proteção de duplo clique via chaves de idempotência (`clientMsgId`).
   - Rolagem inteligente: se o comprador estiver lendo mensagens anteriores (rolado para cima), novas mensagens exibem o botão flutuante `↓ Novas mensagens` sem forçar rolagem brusca.
9. **Precedência de Resolução de Idioma em 5 Níveis:**
   - Nível 1: UTM de campanha `?lang=` (ex: `pt`, `en`, `es`).
   - Nível 2: UTM de país de campanha `?country=` (ex: `br` -> `pt`, `us` -> `en`, `ar` -> `es`).
   - Nível 3: Seleção explícita do comprador.
   - Nível 4: Idioma padrão configurado no atendimento publicado.
   - Nível 5: Idioma do navegador do usuário (`navigator.language`).
   - Fallback definitivo: Português (`pt`).

---

## 2. ARQUIVOS CRIADOS E MODIFICADOS

| Arquivo | Natureza da Alteração |
|---|---|
| `src/types/index.ts` | Adição de tipos para `BuyerSessionMessage`, `PublicAttendancePayload`, `TranscriptionResult` e campos de publicação (`public_slug`, `published_status`, `description`). |
| `src/lib/i18n.ts` | Implementação da função `resolveBuyerLanguage` com precedência de 5 níveis, textos oficiais de criptografia WhatsApp e labels para áudio e sessões. |
| `src/lib/buyerSession.ts` | Gerenciador de sessão anônima do comprador com persistência em `sessionStorage`/`localStorage`, fallback em memória para testes no Node, histórico e deduplicação idempotente. |
| `src/components/chat/AudioRecorder.tsx` | Componente de gravação nativa de áudio com `MediaRecorder`, estados `idle`, `recording`, `preview`, `uploading`, ondas sonoras, visualização de prévia e liberação estrita de faixas de mídia. |
| `src/components/chat/ChatHeader.tsx` | Cabeçalho idêntico ao WhatsApp: avatar circular 1:1 (`rounded-full aspect-square object-cover`), selo de verificado, status `online`, `digitando...`, `gravando áudio...`, remoção de botões de ligação e remoção do menu administrativo no modo público. |
| `src/components/chat/MessageBubble.tsx` | Renderização do balão de áudio verde do comprador (`#d9fdd3`) com waveform interativo, duração, player com controle de progresso e tiques azuis de leitura (`✓✓`). |
| `src/components/chat/ChatContainer.tsx` | Integração do fluxo de áudio, integração do `AudioRecorder`, textarea multilinha com expansão automática, botão flutuante `↓ Novas mensagens`, persistência de sessão e ocultação de controles de modo em visualização pública. |
| `src/components/chat/PublicChatPage.tsx` | Página dedicada ao comprador para as rotas `/c/:slug` e `/atendimento/:slug`, com tratamento para 404 e atendimentos desativados. |
| `src/App.tsx` | Roteamento público no frontend (bypassa autenticação Clerk para compradores) e botões de atalho no cabeçalho administrativo ("Copiar Link", "Abrir Atendimento"). |
| `src/components/admin/FlowBuilder.tsx` | Card de controle do link público do atendimento: edição de slug, status de publicação e botões de copiar link e abrir atendimento. |
| `api/public/chat.js` | Endpoint serverless Vercel para entrega higienizada dos dados do atendimento público, sem expor `user_id` nem prompts confidenciais. |
| `api/transcribe.js` | Endpoint serverless Vercel para transcrição com Gemini 2.5 Flash, validação de 15MB, detecção de silêncio e prevenção de alucinações. |
| `server/src/index.js` | Registro das rotas locais `GET /api/public/chat` e `POST /api/transcribe` com paridade idêntica aos endpoints Vercel. |
| `tests/etapa4.test.js` | Suíte de testes automatizados com 10 testes cobrindo todas as exigências da Etapa 4. |
| `package.json` | Script `npm test` atualizado para executar as suítes das Etapas 2, 3 e 4 sequencialmente. |

---

## 3. COMPORTAMENTO DA INTERFACE E FIDELIDADE VISUAL

### 3.1 Cabeçalho do Atendimento
- **Avatar 1:1:** imagem circular (`w-10 h-10 rounded-full aspect-square object-cover`) centralizada, sem distorção anamórfica de imagem.
- **Selo de Verificado:** ícone SVG verde escuro com tique branco renderizado ao lado do nome do atendente.
- **Identificação da Empresa:** subtítulo exibe *"Conta comercial"* ou *"Atendimento virtual"* quando em repouso.
- **Presença em Tempo Real:**
  - `online`: padrão quando o atendente está disponível.
  - `digitando...`: exibido em verde durante a chamada à API de geração de texto.
  - `gravando áudio...`: exibido em verde durante o envio e processamento de áudio.
- **Limpeza de Elementos Supérfluos:** botões de ligação por vídeo e voz foram removidos da interface para evitar expectativas não funcionais no comprador.

### 3.2 Banner de Criptografia de Ponta a Ponta
O balão amarelo centralizado é exibido no topo do histórico com o ícone de cadeado e o texto oficial do WhatsApp:
- **Português:** *"As mensagens e as chamadas são protegidas com a criptografia de ponta a ponta e ficam somente entre você e os participantes desta conversa. Nem mesmo o WhatsApp pode ler ou ouvir o que você envia. Toque para saber mais."*
- **English:** *"Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them. Tap to learn more."*
- **Español:** *"Los mensajes y las llamadas están cifrados de extremo a extremo. Nadie fuera de este chat, ni siquiera WhatsApp, puede leerlos ni escucharlos. Toca para obtener más información."*

### 3.3 Textarea Multilinha
- Redimensionamento suave até 120px de altura antes de ativar rolagem interna.
- No desktop, pressionar `Enter` despacha a mensagem imediatamente. Pressionar `Shift + Enter` quebra a linha sem enviar.
- Dispositivos móveis preservam a tecla Enter como quebra de linha nativa do teclado virtual.
- Bloqueia mensagens com mais de 1.000 caracteres e sanitiza espaços vazios consecutivos.

### 3.4 Gravador de Áudio NATIVO
1. O usuário clica no botão com ícone de microfone.
2. O navegador solicita permissão de acesso ao microfone (com mensagens amigáveis em caso de recusa).
3. Uma barra de gravação substitui o campo de texto:
   - Indicador de gravação piscante em vermelho.
   - Cronômetro formatado `mm:ss` (tempo máximo de 120 segundos).
   - Forma de onda animada que reage visualmente.
   - Botão de cancelamento (lixeira) que interrompe a gravação e descarta o áudio.
   - Botão de finalizar gravação (check).
4. Ao finalizar, entra no modo de **Prévia**:
   - O comprador pode ouvir o áudio gravado, pausar e navegar na barra de reprodução.
   - Botão para descartar e gravar novamente.
   - Botão verde oficial de envio.
5. Durante todo o processo, os tracks de mídia são estritamente fechados (`track.stop()`), apagando o indicador do microfone no navegador.

---

## 4. PREVALÊNCIA E RESOLUÇÃO DE IDIOMA (5 NÍVEIS)

A função `resolveBuyerLanguage({ searchParams, clientLang, publishedDefault, browserLocale })` segue a regra de prioridade estrita:

```
1. UTM ?lang= (ou ?utm_lang=) -> [pt, en, es]
   ↳ Se presente e válido: SELECIONADO

2. UTM ?country= (ou ?utm_country=) -> mapeia código de país
   ↳ Ex: br, pt, mz, ao -> 'pt'
   ↳ Ex: us, gb, ca, au -> 'en'
   ↳ Ex: es, mx, ar, co, cl -> 'es'
   ↳ Se presente e reconhecido: SELECIONADO

3. Escolha explícita do comprador
   ↳ Se o comprador selecionou uma língua na interface: SELECIONADO

4. Idioma padrão configurado no atendimento publicado
   ↳ Definido pelo vendedor na publicação: SELECIONADO

5. Idioma do navegador do comprador (navigator.language)
   ↳ Ex: pt-BR -> 'pt', en-US -> 'en', es-ES -> 'es'
   ↳ Se reconhecido: SELECIONADO

6. Fallback final universal: 'pt'
```

---

## 5. RESILIÊNCIA E TRANSCRIÇÃO DE ÁUDIO

### 5.1 Validação Técnica
- Tamanho máximo aceito no servidor: **15MB**. Arquivos maiores são rejeitados com erro HTTP 400 (`Payload Too Large`).
- Tipos MIME aceitos: `audio/webm`, `audio/mp4`, `audio/ogg`, `audio/wav`, `audio/mpeg`.

### 5.2 Detecção de Inaudível e Silêncio
- O Gemini 2.5 Flash recebe uma diretriz estrita no prompt de transcrição: caso o áudio contenha apenas silêncio, estática, cliques ou ruído ambiente sem palavras discerníveis, deve responder **exclusivamente com o token `[INAUDIVEL]`**.
- O backend identifica esse retorno e define `{ intelligible: false, transcription: '' }`.
- O atendente (IA ou Funil) responde com mensagem educada de apoio:
  - *"Não consegui ouvir sua mensagem com clareza. Você poderia enviar novamente ou mandar por texto?"*
- **Garantia anti-alucinação:** a IA nunca inventa diálogos não pronunciados pelo comprador.

### 5.3 Isolamento dos Motores de Atendimento
- **Modo IA Autônoma:**
  - O texto transcrito do áudio é injetado no histórico como mensagem do comprador.
  - A IA comercial processa e responde normalmente em texto (máximo 2-3 linhas, tom consultivo e link de checkout quando oportuno).
- **Modo Funil Tradicional:**
  - Se o funil estava parado em uma etapa com regra de avanço `wait_reply`, o áudio audível atua como evento de confirmação de resposta e avança o funil.
  - **A IA autônoma NUNCA é invocada.**
  - Se o áudio for inaudível, o atendente envia a resposta de esclarecimento e o funil **permanece aguardando** resposta válida, sem pular etapas indevidamente.

---

## 6. SESSÃO DO COMPRADOR E DEDUPLICAÇÃO

- **Armazenamento:** `sessionStorage` (com migração de segurança para `localStorage` para suportar F5).
- **Chave de Armazenamento:** `x1_buyer_session_${slug}`.
- **Chave de Idempotência (`clientMsgId`):** gerada no frontend com timestamp e sufixo aleatório (`msg_${Date.now()}_${Math.random()}`).
- Mensagens com o mesmo `clientMsgId` enviadas dentro de uma janela de repetição (como duplo clique rápido) são ignoradas pelo motor, prevenindo duplicações de mensagens e respostas duplas da IA.
- **Rolagem Não-Intrusiva:** ao receber mensagens enquanto o usuário está lendo mensagens anteriores, o scroll não é forçado; surge uma pílula verde flutuante *"↓ Novas mensagens"* que rola suavemente ao final quando clicada.

---

## 7. RESULTADOS DOS TESTES AUTOMATIZADOS (27/27)

A suíte completa de testes pode ser executada a qualquer momento através do comando:
```bash
npm test
```

### Resumo da Execução:
- **Etapa 2 (IA Autônoma):** 7 testes passaram com sucesso.
- **Etapa 3 (Funil Tradicional):** 10 testes passaram com sucesso.
- **Etapa 4 (Chat Público e Áudio):** 10 testes passaram com sucesso.
- **Total:** 27 testes automatizados aprovados (0 falhas).

### Testes da Etapa 4 Detalhados:
1. `Resolução de Idioma com Precedência Estrita de 5 Níveis` (UTMs, escolha, padrão, navegador e fallback) — **PASS**
2. `Isolamento de Sessão do Comprador e Restauração de Histórico` (F5 e separação por slug) — **PASS**
3. `Idempotência e Bloqueio de Mensagens Duplicadas` (duplo clique / retentativas) — **PASS**
4. `Endpoint Público (/api/public/chat) - Carga de Atendimento Válido e Sanitização` — **PASS**
5. `Endpoint Público - Tratamento Elegante de Atendimento Inexistente e Desativado` — **PASS**
6. `Validação e Limites de Arquivo de Áudio no Servidor` (rejeição de payloads > 15MB) — **PASS**
7. `Resiliência de Áudio: Detecção de Silêncio e Áudio Incompreensível Sem Alucinação` — **PASS**
8. `Isolamento de Modos: Transcrição Válida no Funil Tradicional NÃO Aciona IA Autônoma` — **PASS**
9. `Isolamento de Modos: Áudio Inaudível NÃO Destrava a Etapa do Funil Tradicional` — **PASS**
10. `Segurança: Parâmetros de URL Arbitrários NÃO Alteram a Configuração Publicada do Servidor` — **PASS**

---

## 8. COMPILAÇÃO E VERIFICAÇÃO DE PRODUÇÃO

- **TypeScript (`npx tsc --noEmit`):** 0 erros de compilação ou de tipos.
- **Vite Build (`npm run build`):**
  ```
  ✓ 1762 modules transformed.
  dist/index.html                   0.84 kB │ gzip:   0.49 kB
  dist/assets/index-BsDJ2jzR.css   54.13 kB │ gzip:   9.13 kB
  dist/assets/index-igGos4vF.js   415.45 kB │ gzip: 114.18 kB
  ✓ built in 12.52s
  ```
- **Deploy em Produção:** Vercel Production Deploy publicado com sucesso.

