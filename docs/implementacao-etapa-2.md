# ETAPA 2 — CONFIGURAÇÃO E MOTOR DA IA VENDEDORA AUTÔNOMA

**Data da Entrega:** 31 de Outubro de 2026  
**Projeto:** X1 GHOST (`kraque-three.vercel.app`)  
**Status da Etapa:** Concluída com sucesso e publicada em produção  
**Ambiente de Produção:** [https://kraque-three.vercel.app](https://kraque-three.vercel.app)

---

## 1. O QUE FOI ALTERADO

Nesta etapa, simplificamos a tela de configuração da IA no modo autônomo e conectamos as informações fornecidas pelo vendedor a um motor comercial em texto com validação e extração estruturada no backend:

1. **Remoções na Interface**:
   - Removida a linha *"Modelos prontos"* e os presets fictícios (*Dra. Carolina Mendes*, *Receitas Fit* e *Closer Executivo*).
   - Removido o campo visual duplicado *"Preço ou Valor Promocional"* (dados legados foram migrados de forma idempotente para o texto principal).
   - Removida a seção de cards *"Recursos Multimídia Ativos da IA Vendedora"* (*Áudios com Voz Kore*, *Imagens Comerciais* e *Entrega em PDF*).
2. **Novo Campo Principal**:
   - Título: **Informações do produto e orientações de atendimento**
   - Descrição: *"Conte o que você vende, para quem é indicado, os benefícios, o preço, as condições de pagamento, a entrega, as garantias e as orientações que a IA deve seguir."*
   - Placeholder com instruções claras de formatação (apenas visual, sem inclusão de personas ou ofertas fictícias).
3. **Consistência do Nome do Produto**:
   - Mantido o campo *"2. Nome do Produto"* como referência principal.
   - Implementado alerta suave em tempo real caso o texto principal pareça descrever outro produto sem mencionar termos do nome cadastrado (sem sobrescrever silenciosamente).
4. **Campo de Link de Pagamento**:
   - Renomeado para **"3. Link de pagamento"**, eliminando referências fixas a provedores específicos (como Kirvano ou Kiwify).
   - Validação de segurança no frontend e backend (apenas HTTP/HTTPS, bloqueio estrito de `javascript:`, `data:` e esquemas perigosos).
   - Caso o link esteja vazio, o vendedor pode salvar normalmente; a IA esclarece dúvidas e informa que o link está em preparação caso haja intenção de compra.
5. **Diagnóstico Estruturado e Controle de Versão (Rascunho vs. Ativa)**:
   - Adicionada a seção **"4. Diagnóstico das Informações & Ativação Comercial"**.
   - Separação entre texto digitado (rascunho), estrutura extraída e versão ativada (`active_config`).
   - Bloqueio de ativação em caso de conflitos comerciais explícitos.
   - Sincronização espelhada dos botões de salvar rascunho e ativar no topo e rodapé da página.
6. **Novo Prompt do Sistema da IA Comercial**:
   - Aplicada a diretriz canônica:
     > *"Você é um assistente virtual de atendimento comercial. Seu objetivo é compreender a necessidade do comprador, explicar a oferta com precisão, responder dúvidas e facilitar uma decisão de compra informada, sem inventar informações ou pressionar a pessoa."*
   - Respostas de até 2 a 3 linhas, objetivas, sem envio repetitivo de links de checkout, sem invenção de descontos, depoimentos ou falsas garantias.
   - Transparência quando questionada sobre ser uma IA.
   - Tratamento educado de perguntas fora do assunto e respeito imediato a pedidos de interrupção ou recusa.

---

## 2. ARQUIVOS RELEVANTES

- **Frontend**:
  - [src/components/admin/FlowBuilder.tsx](file:///d:/kraque/src/components/admin/FlowBuilder.tsx): Interface reconstruída sem modelos prontos, com o novo campo principal, validação de link e painel de diagnóstico/ativação.
  - [src/lib/agentValidation.ts](file:///d:/kraque/src/lib/agentValidation.ts): Módulo de validação de URL, migração idempotente e checagem de consistência do nome do produto.
  - [src/components/chat/ChatContainer.tsx](file:///d:/kraque/src/components/chat/ChatContainer.tsx): Atualizado para consumir a configuração ativa (`agent_active_config`), enviar contexto limpo e renderizar o card de checkout oficial.
  - [src/types/index.ts](file:///d:/kraque/src/types/index.ts): Novas interfaces `StructuredProductData`, `AgentActiveConfig` e campos de versão no `FlowConfig`.
  - [src/mockData/initialFlow.ts](file:///d:/kraque/src/mockData/initialFlow.ts): Removidas as personas fictícias antigas.
  - [src/vite-env.d.ts](file:///d:/kraque/src/vite-env.d.ts): Adicionado para tipar `import.meta.env` e zerar os erros de tipo no `tsc --noEmit`.
- **Backend & Serviços**:
  - [server/src/extractorService.js](file:///d:/kraque/server/src/extractorService.js): Motor de extração estruturada de dados comerciais via Gemini 2.5 Flash com fallback determinístico e validação de URL.
  - [api/agent/config.js](file:///d:/kraque/api/agent/config.js): Endpoint serverless de persistência e ativação da IA vendedora.
  - [server/src/agentRepository.js](file:///d:/kraque/server/src/agentRepository.js): Repositório do servidor Express local com extração e versionamento.
  - [api/chat.js](file:///d:/kraque/api/chat.js): Motor conversacional da IA com novas diretrizes comerciais, sanitização de tags e proteção de checkout.
  - [server/src/index.js](file:///d:/kraque/server/src/index.js): Espelhamento do motor comercial no servidor Express local.
- **Testes & Scripts**:
  - [tests/etapa2.test.js](file:///d:/kraque/tests/etapa2.test.js): Suíte de testes automatizados unitários e de integração.
  - [package.json](file:///d:/kraque/package.json): Adicionados scripts `npm test` e `npm run typecheck`.

---

## 3. MUDANÇAS NO BANCO E MIGRAÇÕES

- **Migração Idempotente de Preço**:
  - A função `migrateLegacyAgentData` em [src/lib/agentValidation.ts](file:///d:/kraque/src/lib/agentValidation.ts) detecta se o fluxo continha um valor em `autonomous_product_price` que ainda não constava no texto principal.
  - Caso ausente, adiciona o marcador: `Preço e condições informadas: [VALOR]`.
  - A operação é idempotente: executar múltiplas vezes não duplica nem corrompe o texto.
- **Estrutura de Dados Salva no Supabase (`ia_config` e `configuracoes`)**:
  - `user_id`: ID do vendedor no Clerk.
  - `mode`: `'autonomous' | 'funnel'`.
  - `persona`: Texto de informações do produto digitado pelo vendedor.
  - `product_name`: Nome comercial do produto.
  - `price`: Mantido para retrocompatibilidade.
  - `checkout_link`: Link seguro validado.
  - `updated_at`: Timestamp ISO.

---

## 4. COMO SALVAR, REVISAR E ATIVAR A CONFIGURAÇÃO

1. **Edição do Rascunho**: O vendedor digita ou atualiza as informações do produto, o nome e o link de pagamento.
2. **Salvar Rascunho**:
   - Clicando em **"Salvar Rascunho"** (no topo ou no rodapé), o texto é persistido imediatamente.
   - O backend executa a extração estruturada e preenche a seção de diagnóstico com preço identificado, benefícios e alertas de informações ausentes.
   - O rascunho fica salvo sem alterar a versão ativa que está em produção.
3. **Ativação Comercial**:
   - Se não houver conflitos impeditivos, o vendedor clica em **"Ativar Configuração para Atendimento"**.
   - O backend congela a versão como `active_config` (ex: `v2`) e o simulador/chat passa a utilizar essa versão imediatamente.

---

## 5. COMO O ATENDIMENTO USA OS DADOS CADASTRADOS

1. O backend carrega prioritariamente a versão aprovada em `active_config`.
2. O prompt do sistema injeta o nome do produto e as informações cadastradas pelo vendedor como a **única fonte da verdade**.
3. A IA conversa em tom acolhedor, responde perguntas pontuais e conduz para o fechamento apenas quando há interesse claro.
4. Caso o comprador faça perguntas sobre tópicos não mencionados nas informações (ex: se há suporte 24h ou se envia para o exterior), a IA declara com transparência que a informação não está disponível, em vez de alucinar respostas.
5. Se o comprador solicitar a interrupção da conversa ou recusar o produto, a IA encerra as tentativas de venda de forma respeitosa.

---

## 6. COMO O LINK DE PAGAMENTO É PROTEGIDO

- **Bloqueio de Esquemas Maliciosos**: `javascript:`, `data:`, `vbscript:` e URLs inválidas são rejeitadas tanto no frontend quanto no backend.
- **Anti-Alucinação**: A IA não possui permissão para gerar links de checkout arbitrários no texto da resposta.
- **Injeção Controlada**: Quando a IA detecta intenção real de compra, emite a tag interna `[TRIGGER_CHECKOUT]`. O servidor intercepta essa tag e anexa exclusivamente a URL cadastrada e validada pelo vendedor na configuração ativa (`checkoutUrl`). Se o link não estiver configurado, a IA informa que a equipe está preparando o link e nenhuma URL falsa é exibida.

---

## 7. TESTES EXECUTADOS E RESULTADOS

Executamos a suíte de testes com Node.js nativo (`npm test`):

```bash
> x1-ghost@1.0.0 test
> node --experimental-strip-types tests/etapa2.test.js

✔ 1. Validação de Link de Pagamento (Frontend e Backend) (3.2ms)
✔ 2. Migração Idempotente de Preço Legado (0.7ms)
✔ 3. Detecção Suave de Inconsistência no Nome do Produto (0.8ms)
✔ 4. Extração Estruturada e Gestão de Lacunas/Conflitos (Fallback Determinístico) (3.6ms)
✔ 5. Tratamento de Informações Ausentes e Segurança (0.5ms)
✔ 6. Sanitização de Tags do Chat e Proteção de Checkout (0.8ms)
✔ 7. Garantia de que a IA Autônoma não é acionada no Modo Tradicional (0.2ms)

ℹ tests 7 | pass 7 | fail 0 | duration_ms 26.1ms
```

- **Verificação de Tipos**: `npm run typecheck` (`tsc --noEmit`) finalizou com **0 erros** (Exit code 0).
- **Compilação**: `npm run build` compilou 1.758 módulos em **22.21s** com sucesso.
- **Deploy**: Publicado em produção na Vercel (`dpl_tEh3Cn8mCnRJL8HebEycQiFVUHD8`).

---

## 8. DEPENDÊNCIAS OU CREDENCIAIS PENDENTES

- `GOOGLE_API_KEY`: ✅ Ativa e operacional no backend.
- `VITE_CLERK_PUBLISHABLE_KEY`: Opcional para dev (bypass ativo); necessária para persistência remota por conta na Vercel.
- `BLOB_READ_WRITE_TOKEN`: Necessária para uploads de arquivos em nuvem.
- `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`: Recomendadas para persistência global.

---

## 9. LIMITAÇÕES CONHECIDAS

1. **Roteamento de Link Público (`/c/:slug`)**: Ainda não implementado, pois faz parte do escopo da **Etapa 4**. Atualmente, os testes de atendimento são executados no Simulador Privado dentro do painel.
2. **Provedores de Pagamento Avançados**: A geração de Pix dinâmico e integração com webhooks de checkout automatizados serão aprofundadas na **Etapa 5**.

---

## 10. PASSO A PASSO PARA TESTAR NO PAINEL E NO SIMULADOR

1. Acesse o painel em [https://kraque-three.vercel.app](https://kraque-three.vercel.app).
2. Se estiver na tela de login e não tiver credenciais do Clerk preenchidas, clique em **"Continuar em Modo Dev Preview"**.
3. Clique na aba **"Configurar Agente"**.
4. Observe que o modo padrão é o **Modo Vendas Autônomo por IA**:
   - Os modelos antigos ("Dra. Carolina", etc.) e os cards de mídia não existem mais.
   - O campo visual de preço foi removido.
5. Digite as informações do seu produto no campo *"1. Informações do produto e orientações de atendimento"*.
6. Defina o *"2. Nome do Produto"* e insira o *"3. Link de pagamento"* (ou deixe em branco para testar o comportamento sem link).
7. Clique em **"Salvar Rascunho"** ou **"Ativar Configuração para Atendimento"**.
8. Volte para a aba **"Simulador WhatsApp"**:
   - Converse com a IA simulando um comprador.
   - Pergunte sobre o produto, tire dúvidas e expresse interesse em comprar.
   - Verifique que a IA responde com base estrita no que foi cadastrado, com respostas diretas de 2 a 3 linhas, e libera o link seguro apenas no momento adequado.

