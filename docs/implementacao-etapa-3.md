# ETAPA 3 — FUNIL TRADICIONAL, ÁUDIOS ENVIADOS E IDIOMAS

**Data da Entrega:** 31 de Outubro de 2026  
**Projeto:** X1 GHOST (`kraque-three.vercel.app`)  
**Status da Etapa:** Concluída com sucesso e publicada em produção  
**Ambiente de Produção:** [https://kraque-three.vercel.app](https://kraque-three.vercel.app)  
**ID de Deploy Vercel:** `dpl_7RoADuxg1k3gccqK4rgSYwotHHc3`

---

## 1. MUDANÇAS IMPLEMENTADAS

Nesta etapa, consolidamos a engenharia do **Funil Tradicional por Blocos**, garantindo alta conversão comercial, separação rigorosa de conceitos de idioma, resiliência total contra ausência de áudio e eliminação completa de síntese de voz (TTS) nos fluxos do funil.

### Principais Entregas:
1. **Remoção Completa de Síntese de Voz (TTS / Kore / Masculina):**
   - Substituído o botão de criação `"Áudio IA"` por `"Adicionar áudio"`.
   - Eliminadas as opções sintéticas `"Kore"`, `"Masculina Puck"`, seletores de voz gerada e botões de geração automática.
   - Removida a rotina `triggerAutoTts` e chamadas automáticas de background a `/api/tts/generate`.
   - No componente `AudioMessage.tsx`, foi eliminada qualquer chamada a TTS ou fallback por `window.speechSynthesis`.
   - Áudios de saída agora provêm **exclusivamente de arquivos reais gravados pelo vendedor** e enviados via upload (`/api/upload` no Vercel Blob).

2. **Padronização de Tipos de Etapa (`src/types/index.ts`):**
   - Tipos oficiais: `text` (Texto), `audio` (Áudio), `image` (Imagem), `file` (Arquivo PDF) e `checkout` (Link de Pagamento).
   - Identificadores estáveis independentes de posição visual no array.
   - Suporte a `customName` (nome amigável interno), `advanceRule`, `fallbackPolicy`, `textAlternative`, `disabled` e controles de intervalo em segundos (`delayBeforeSeconds`, `delayAfterSeconds`).

3. **Editor e Reorganização Acessível (`FlowBuilder.tsx`):**
   - Botões de reordenação acessíveis `"Mover para cima"` (`ArrowUp`) e `"Mover para baixo"` (`ArrowDown`).
   - Ação de duplicação com um clique (`duplicateNode`), gerando ID único e clonando conteúdo.
   - Ação de exclusão segura com modal de confirmação (`deleteNodeSafely`), reparando referências órfãs (`nextNodeId`) de outras etapas para evitar quebras silenciosas.
   - Controle de ativação/desativação individual de etapas (`disabled`).

4. **Resiliência Contra Áudio Ausente (Etapa sem Áudio):**
   - O funil nunca trava ou gera erro caso o arquivo de áudio não tenha sido enviado ou falhe ao carregar.
   - Três políticas configuráveis:
     - `text_alternative`: envia a legenda/alternativa em texto configurada na mensagem.
     - `skip`: pula a etapa com segurança avançando imediatamente para a próxima.
     - `base_language`: utiliza o áudio do idioma base (Português) se disponível.
   - Nunca exibe player vazio nem mensagens de erro técnico ao lead.

5. **Regras de Avanço e Espera Atômica (`advanceRule`):**
   - `auto`: avança automaticamente após envio e intervalo configurado.
   - `wait_reply`: pausa a progressão e aguarda resposta válida do comprador.
   - `end`: encerra o funil sem reiniciar em loop.
   - No `ChatContainer.tsx`, quando o modo tradicional está ativo, mensagens do comprador desbloqueiam a etapa de espera de forma atômica e **NUNCA acionam a IA autônoma**.

6. **Separação Clara dos 3 Conceitos de Idioma:**
   - **Idioma do Painel:** menus, botões e labels administrativos. Trocar o idioma do painel não altera o funil.
   - **Idioma do Funil:** textos, legendas, áudios e links exibidos ao comprador. Indicador explícito: *"Editando conteúdo em: 🇧🇷 Português / 🇺🇸 English / 🇪🇸 Español"*. Trocar de aba não traduz nem sobrescreve dados.
   - **Idioma da IA Autônoma:** motor Gemini preservado separadamente.

7. **Tradução Opcional com Preservação Comercial (`/api/funnel/translate`):**
   - Ação explícita *"Traduzir do idioma base"* via modal de confirmação.
   - Usa o modelo Gemini no backend via endpoint dedicado.
   - **Proteção Comercial Rigorosa:** NUNCA altera URLs de checkout, nomes de produtos, preços ou valores monetários.
   - Armazena metadados de tradução (`sourceLang`, `updatedAt`, `sourceHash`, `autoTranslated`, `needsReview`).
   - Rastreia hash da origem para alertar caso o conteúdo original em português tenha sido modificado posteriormente.

8. **Rascunho vs. Publicação:**
   - Botão *"Salvar Rascunho"* para salvar edições sem afetar a versão em produção.
   - Botão *"Publicar Funil"* com validação preventiva completa (`validateFunnel`). Bloqueia publicação se houver textos vazios, links inválidos ou ciclos infinitos automáticos.

---

## 2. ARQUIVOS E MODELOS ALTERADOS

| Arquivo | Natureza da Alteração |
|---|---|
| `src/types/index.ts` | Definições de `AdvanceRule`, `FallbackAudioPolicy`, `FunnelTranslationMeta`, `FunnelActiveConfig` e campos expandidos em `FlowNode` e `FlowConfig`. |
| `src/lib/funnelValidation.ts` | Validação completa de grafo, detecção de loops infinitos, reordenação segura, duplicação, exclusão com reparo de referências, migração idempotente e hash de conteúdo. |
| `src/components/chat/AudioMessage.tsx` | Remoção de chamadas TTS em background e de `speechSynthesis`. Retorna `null` se não houver URL ativa, eliminando players vazios. |
| `src/components/chat/MessageBubble.tsx` | Suporte a áudio real com legenda e fallback inteligente de texto/salto quando não houver arquivo. |
| `src/components/chat/ChatContainer.tsx` | Motor de execução compartilhável com suporte a `disabled`, `advanceRule` (`auto`, `wait_reply`, `end`), resiliência de áudio e isolamento total (não aciona IA autônoma em modo tradicional). |
| `src/components/admin/FlowBuilder.tsx` | Substituição de botões TTS por áudio real do vendedor, novos controles de reordenação (cima/baixo), duplicação, exclusão segura, banner de edição de idioma e modal de tradução. |
| `api/funnel/translate.js` | Endpoint serverless Vercel para tradução comercial com Gemini preservando URLs, preços e marcas. |
| `server/src/index.js` | Registro da rota `POST /api/funnel/translate` para paridade de ambiente no servidor local. |
| `tests/etapa3.test.js` | Suíte de testes automatizados com 10 testes cobrindo todas as regras de validação, reordenação, exclusão e fallbacks. |
| `package.json` | Atualização do script `npm test` para executar suítes da Etapa 2 e Etapa 3. |

---

## 3. MIGRAÇÕES NECESSÁRIAS

A função `migrateLegacyFunnel(flow)` em `src/lib/funnelValidation.ts` executa a migração de forma **100% idempotente**:
1. Converte `delayBeforeMs` para `delayBeforeSeconds` (ou vice-versa) garantindo intervalo positivo.
2. Atribui `advanceRule: 'auto'` por padrão para etapas que não possuíam regra definida.
3. Mapeia campos antigos de áudio (`url_audio_upload`, `mediaUrl`, `voiceType: 'upload'`) para `uploadedAudioUrl` e `mediaUrls.pt`.
4. Transforma o texto legado de áudio em `textAlternative` para que sirva de legenda ou fallback textual caso o arquivo seja excluído.
5. Define `fallbackPolicy: 'text_alternative'` por padrão.

---

## 4. COMO ADICIONAR E ORGANIZAR ETAPAS

1. **Adicionar:**
   - Na coluna esquerda do Funil Tradicional, clique em:
     - `+ Texto`: adiciona mensagem de texto.
     - `+ Adicionar áudio`: adiciona etapa de áudio do vendedor.
     - `+ Imagem`: adiciona envio de imagem.
     - `+ PDF`: adiciona entrega de arquivo PDF.
     - `+ Checkout`: adiciona oferta com botão de pagamento.
2. **Reordenar:**
   - Em qualquer card da coluna esquerda, use os botões:
     - `↑` (Mover para cima)
     - `↓` (Mover para baixo)
   - A sequência padrão de execução acompanha automaticamente a ordem visual dos cards.
3. **Duplicar:**
   - Clique no ícone de duplicação (`CopyPlus`) no card da etapa para clonar todo o conteúdo com novo ID único.
4. **Habilitar / Desabilitar:**
   - Clique no ícone de visualização (`Eye`/`EyeOff`) para desativar temporariamente uma etapa sem precisar excluí-la.
5. **Excluir com Reparo:**
   - Clique na lixeira (`Trash2`). O sistema abre modal de confirmação e reconecta automaticamente etapas anteriores à etapa seguinte, evitando referências órfãs.

---

## 5. COMO FUNCIONA ÁUDIO AUSENTE

Se uma etapa for do tipo `audio` e não possuir arquivo cadastrado para o idioma ativo:
1. **Política `text_alternative` (Padrão Recomendado):**
   - O chat envia a mensagem como um balão de texto contendo a legenda/alternativa cadastrada.
2. **Política `skip`:**
   - O chat pula a etapa silenciosamente e avança imediatamente para a próxima etapa sem delay perceptível.
3. **Política `base_language`:**
   - O chat utiliza o arquivo de áudio cadastrado em Português (caso exista).
4. **Proteção:**
   - O comprador **nunca** vê players vazios, erros de script ou nomes de arquivos técnicos.
   - **Nenhuma** voz sintética é gerada.

---

## 6. COMO CONFIGURAR AVANÇO E ESPERA

No painel de detalhes da etapa (coluna direita):
- **Intervalo antes do envio (segundos):** Tempo simulando digitação ou gravação antes da mensagem aparecer (ex: 1.5s).
- **Intervalo até a próxima etapa (segundos):** Pausa antes de disparar a próxima etapa quando em avanço automático (ex: 1.2s).
- **Regra de Avanço:**
  - `Avanço automático`: envia a mensagem e avança após o intervalo.
  - `Aguardar resposta do comprador`: o funil envia a mensagem e pausa. Fica aguardando o comprador enviar uma nova mensagem ou áudio no chat. Quando a mensagem chega, desbloqueia de forma atômica e segue para a próxima etapa.
  - `Encerrar funil aqui`: conclui o funil sem loops ou repetições.
- **Próxima Etapa do Funil:**
  - Por padrão, segue a lista visual (*Sequência padrão*).
  - É possível escolher manualmente uma etapa de destino (*Conexão explícita*). O editor exibe um aviso azul indicando quando a conexão diverge da ordem visual.

---

## 7. COMO EDITAR E TRADUZIR IDIOMAS

1. **Editar Manualmente:**
   - Use o seletor `🇧🇷 PT`, `🇺🇸 EN` ou `🇪🇸 ES` na barra superior.
   - O editor exibe claramente: *"Editando conteúdo em: [Idioma]"*.
   - Altere os textos, legendas ou substitua o áudio daquele idioma específico.
   - Trocar de aba **não** sobrescreve dados nem traduz automaticamente.
2. **Traduzir com IA Gemini:**
   - Clique no botão *"Traduzir do idioma base"*.
   - Escolha o idioma destino (`en` ou `es`).
   - O Gemini traduz todas as mensagens e legendas cadastradas em Português.
   - **Proteção Total:** Links de checkout, preços e nomes de produtos não são modificados.
   - A tradução fica em rascunho para revisão manual do vendedor.
   - O sistema armazena o hash da origem. Se o português for editado depois, o selo *"Tradução possivelmente desatualizada"* é exibido.

---

## 8. COMO PUBLICAR E TESTAR

1. **Salvar Rascunho:**
   - Clique em *"Salvar Rascunho"* para salvar suas edições com segurança.
2. **Publicar:**
   - Clique em *"Publicar Funil"*.
   - O sistema executa `validateFunnel`. Se houver mensagens de texto vazias, links inválidos ou loops automáticos, a lista de pendências é exibida em vermelho e a publicação é bloqueada até a correção.
   - Estando válido, uma nova versão ativa (`funnel_active_config`, versão incrementada) é gerada e salva no Supabase.
3. **Testar no Simulador:**
   - O simulador à direita executa a versão com fidelidade 1:1 ao WhatsApp.
   - Mensagens longas rolam para o início; mensagens curtas rolam para o final.
   - O comprador pode enviar áudio ou texto para responder etapas de espera.

---

## 9. TESTES EXECUTADOS E RESULTADOS

Executados localmente e validados via `npm test` e `npx tsc --noEmit`:

```
> x1-ghost@1.0.0 test
> node --experimental-strip-types tests/etapa2.test.js && node --experimental-strip-types tests/etapa3.test.js

✔ 1. Validação de Link de Pagamento (Frontend e Backend) (1.2697ms)
✔ 2. Migração Idempotente de Preço Legado (0.3404ms)
✔ 3. Detecção Suave de Inconsistência no Nome do Produto (0.3517ms)
✔ 4. Extração Estruturada e Gestão de Lacunas/Conflitos (Fallback Determinístico) (1.4438ms)
✔ 5. Tratamento de Informações Ausentes e Segurança (0.29ms)
✔ 6. Sanitização de Tags do Chat e Proteção de Checkout (0.5286ms)
✔ 7. Garantia de que a IA Autônoma não é acionada no Modo Tradicional (0.1783ms)

✔ 1. Validação de Funil Válido e Detecção de Erros (7.7474ms)
✔ 2. Resiliência de Áudio Ausente (Políticas de Fallback) (0.4345ms)
✔ 3. Validação Rigorosa de Link de Pagamento no Checkout (0.2226ms)
✔ 4. Reordenação Acessível e Preservação de IDs (0.9878ms)
✔ 5. Duplicação de Etapa com ID Único (2.0915ms)
✔ 6. Exclusão Segura e Reparo de Referências Órfãs (0.6591ms)
✔ 7. Detecção de Ciclos Infinitos Automáticos (0.7145ms)
✔ 8. Resolução da Próxima Etapa no Executor (0.2544ms)
✔ 9. Migração Idempotente de Funis Legados (0.4678ms)
✔ 10. Hash de Conteúdo e Rastreamento de Alterações na Origem (0.3659ms)

17 tests passed (0 failed).
TypeScript compilation: 0 errors.
Vite production build: dist/assets/index-GXj3bzGE.js (395.80 kB) - Success in 13.79s.
```

---

## 10. MATRIZ DE RASTREABILIDADE

- **Implementado:**
  - Construtor visual de funil por blocos com reordenação cima/baixo, duplicação e exclusão segura.
  - Upload de áudio real do vendedor (MP3/WAV) no Vercel Blob.
  - Eliminação de qualquer chamada de síntese de voz (TTS) nos fluxos.
  - Regras de avanço automático, espera por resposta e encerramento.
  - Políticas de fallback para etapas sem áudio.
  - Separação completa dos três conceitos de idioma.
  - Endpoint de tradução com Gemini preservando dados comerciais.
  - Publicação validada vs. Rascunho.
- **Testado automaticamente:**
  - 17 testes automatizados em `tests/etapa2.test.js` e `tests/etapa3.test.js`.
  - Typecheck estrito com TypeScript (`tsc --noEmit`).
  - Build de produção com Vite.
- **Validado com serviço real:**
  - Deploy em produção na Vercel: `https://kraque-three.vercel.app` (Deployment ID: `dpl_7RoADuxg1k3gccqK4rgSYwotHHc3`).
  - Upload para Vercel Blob funcional via `/api/upload`.
- **Pendente (Etapas Seguintes):**
  - **Etapa 4:** Link público do atendimento (`/c/:slug`), resolução de idioma por URL/navegador e interface pública do comprador.
  - **Etapa 5:** Confirmação automática de pagamento e entrega condicionada por webhook.

---

## 11. LIMITAÇÕES CONHECIDAS

1. **Execução em Segundo Plano:** O executor de passos no simulador atual depende da sessão do navegador. Caso a aba seja fechada durante um intervalo automático de longa duração, a execução é retomada na próxima visita. (A execução desacoplada do chat público será tratada na Etapa 4).
2. **Tradução Automática de Mídias:** A tradução com Gemini traduz textos e legendas. Arquivos de áudio ou PDFs devem ser gravados/enviados individualmente por idioma pelo vendedor caso deseje mídias traduzidas.

