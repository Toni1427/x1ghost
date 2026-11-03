import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { put } from '@vercel/blob';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { generateGeminiAudio } from './ttsService.js';
import { checkRateLimit } from './rateLimiter.js';
import { verifyUserSubscription, syncKirvanoToClerk } from './clerkService.js';
import { validateBackendPaymentUrl } from './extractorService.js';
import {
  getAgentConfig,
  saveAgentConfig,
  DEFAULT_AUTONOMOUS_PROMPT,
  DEFAULT_AUTONOMOUS_PRODUCT_NAME,
  DEFAULT_AUTONOMOUS_PRODUCT_PRICE,
  DEFAULT_AUTONOMOUS_CHECKOUT_LINK,
} from './agentRepository.js';
import funnelTranslateHandler from '../../api/funnel/translate.js';
import funnelPublishHandler from '../../api/funnel/publish.js';
import { validateUrlForScrape, safeFetch } from './urlSecurity.js';
import publicChatHandler from '../../api/public/chat.js';
import paymentHandler from '../../api/payment.js';

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Serve static uploads
app.use('/uploads', express.static(path.join(process.cwd(), 'public', 'uploads')));

const apiKey = process.env.GOOGLE_API_KEY;
const genAI = apiKey ? new GoogleGenerativeAI(apiKey) : null;

// In-memory store for orders and logs
const eventsLog = [];
const activeSessions = new Map();

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'X1-GHOST-Gemini-Server',
    geminiConfigured: !!apiKey,
    blobConfigured: !!process.env.BLOB_READ_WRITE_TOKEN,
    timestamp: new Date().toISOString(),
  });
});

// Public Chat Attendance Loader (Etapa 4)
app.get('/api/public/chat', (req, res) => publicChatHandler(req, res));

// Payment & Orders Engine Unified Handler (Etapa 5)
app.all('/api/payment/:action', (req, res) => {
  req.query.action = req.params.action;
  return paymentHandler(req, res);
});
app.all('/api/payment', (req, res) => paymentHandler(req, res));

// File Upload endpoint for PDFs and Avatars (Vercel Blob with local disk fallback)

app.post('/api/upload', async (req, res) => {
  try {
    const { filename, base64, contentType = 'application/octet-stream', size } = req.body || {};

    if (!base64 || !filename) {
      return res.status(400).json({ error: 'filename e base64 são obrigatórios' });
    }

    const isImage = contentType.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(filename);
    const isAudio = contentType.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|aac|weba)$/i.test(filename);
    const folder = isImage ? 'avatars' : isAudio ? 'audios' : 'pdfs';

    let cleanFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    if (!isImage && !isAudio && !cleanFilename.toLowerCase().endsWith('.pdf')) {
      cleanFilename += '.pdf';
    }

    const buffer = Buffer.from(base64, 'base64');
    const pathname = `${folder}/${Date.now()}_${cleanFilename}`;
    const token = process.env.BLOB_READ_WRITE_TOKEN;

    console.log(`[Vercel Blob Upload] Enviando "${pathname}" (${buffer.length} bytes)...`);

    const putOptions = {
      access: 'public',
      contentType: contentType || (isImage ? 'image/png' : isAudio ? 'audio/mpeg' : 'application/pdf'),
    };

    if (token) {
      putOptions.token = token;
      const blob = await put(pathname, buffer, putOptions);
      console.log(`[Vercel Blob Upload] Sucesso: ${blob.url}`);
      return res.json({
        success: true,
        url: blob.url,
        downloadUrl: blob.downloadUrl || blob.url,
        pathname: blob.pathname,
        filename: cleanFilename,
        size: buffer.length,
        provider: 'vercel-blob',
        type: isImage ? 'image' : isAudio ? 'audio' : 'pdf',
      });
    }

    // Fallback para desenvolvimento local sem BLOB_READ_WRITE_TOKEN.
    // Salva no disco público e serve via /uploads (express.static já configurado).
    const fs = await import('fs');
    const uploadDir = path.join(process.cwd(), 'public', 'uploads', folder);
    fs.mkdirSync(uploadDir, { recursive: true });
    const diskPath = path.join(uploadDir, cleanFilename);
    fs.writeFileSync(diskPath, buffer);
    const localUrl = `/uploads/${folder}/${cleanFilename}`;
    console.log(`[Upload] Sucesso (disco local): ${localUrl}`);

    return res.json({
      success: true,
      url: localUrl,
      downloadUrl: localUrl,
      pathname: localUrl,
      filename: cleanFilename,
      size: buffer.length,
      provider: 'disk-local',
      type: isImage ? 'image' : isAudio ? 'audio' : 'pdf',
      warning: 'Arquivo armazenado apenas em disco local (desenvolvimento). Configure BLOB_READ_WRITE_TOKEN para persistência durável na Vercel.',
    });
  } catch (err) {
    console.error('[Upload Error]:', err);
    return res.status(500).json({
      error: err.message || 'Erro ao processar upload no Vercel Blob.',
      hint: !process.env.BLOB_READ_WRITE_TOKEN
        ? 'Verifique se a variável BLOB_READ_WRITE_TOKEN está configurada no seu .env ou na Vercel.'
        : undefined,
    });
  }
});

// Client Audio Transcription (Speech-to-Text via Gemini) with Silence & Noise Handling
app.post('/api/transcribe', async (req, res) => {
  try {
    const { base64, mimeType = 'audio/mp3', durationSeconds } = req.body || {};
    if (!base64 || typeof base64 !== 'string') {
      return res.status(400).json({ error: 'base64 audio data is required' });
    }

    if (base64.length > 20 * 1024 * 1024) {
      return res.status(400).json({ error: 'Arquivo de áudio excede o limite máximo permitido de 15MB.' });
    }

    if (!genAI) {
      return res.status(500).json({ error: 'GOOGLE_API_KEY is not configured' });
    }

    const cleanMime = (mimeType || 'audio/mp3').split(';')[0].trim().toLowerCase();
    const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });

    const prompt =
      'Você é um transcrevedor de áudio rigoroso e neutro. Transcreva com exatidão as palavras faladas no idioma original (geralmente Português do Brasil). ' +
      'NÃO traduza, NÃO invente palavras, NÃO resuma e NÃO adicione saudações ou comentários. ' +
      'Se o áudio contiver apenas silêncio, ruído ambiente, estática, respiração ou se a fala for completamente inaudível/incompreensível, responda EXATAMENTE e APENAS: [INAUDIVEL].';

    const result = await model.generateContent([
      {
        inlineData: {
          data: base64,
          mimeType: cleanMime,
        },
      },
      prompt,
    ]);

    const rawTranscription = result.response.text().trim();

    // Silence or unintelligible noise detection
    const isUnintelligible =
      !rawTranscription ||
      rawTranscription === '[INAUDIVEL]' ||
      rawTranscription.toLowerCase().includes('[inaudivel]') ||
      rawTranscription.toLowerCase().includes('inaudível') ||
      rawTranscription.length === 0;

    if (isUnintelligible) {
      return res.json({
        success: true,
        intelligible: false,
        transcription: '',
        message: 'Áudio inaudível, com silêncio ou ruído incompreensível.',
      });
    }

    const cleanTranscription = rawTranscription
      .replace(/^["']|["']$/g, '')
      .replace(/\[INAUDIVEL\]/gi, '')
      .trim();

    return res.json({
      success: true,
      intelligible: true,
      transcription: cleanTranscription,
      durationSeconds: durationSeconds ? Number(durationSeconds) : undefined,
    });
  } catch (err) {
    console.error('[Transcribe Error]:', err);
    return res.status(500).json({
      success: false,
      intelligible: false,
      error: err.message || 'Erro na transcrição',
    });
  }
});

// Automatic Voice / Speech Generation with Voice Options (Kore, Masculina Puck)
app.post('/api/tts/generate', async (req, res) => {
  try {
    const { text, language = 'pt-BR', nodeId = 'etapa', voiceId = 'Kore', voiceType = 'kore' } = req.body;
    if (!text || !text.trim()) {
      return res.status(400).json({ error: 'Texto é obrigatório para geração de áudio.' });
    }

    console.log(`[TTS] Gerando áudio (${language}, voz: ${voiceId}/${voiceType}) para nó [${nodeId}]: "${text.substring(0, 35)}..."`);
    const audioData = await generateGeminiAudio(text.trim(), apiKey, language, nodeId, voiceId, voiceType);
    return res.json(audioData);
  } catch (err) {
    console.error('[TTS Error]:', err);
    return res.status(500).json({ error: err.message || 'Erro ao gerar áudio com IA.' });
  }
});

// 1. X1 Conversational Sales Chatbot endpoint with Clerk Security & Rate Limiting (Autonomous vs Funnel)
app.post('/api/chat', async (req, res) => {
  if (!genAI) {
    return res.status(500).json({ error: 'GOOGLE_API_KEY not configured in .env' });
  }

  // Rate Limiting check (Max 20 requests per minute per IP / User)
  const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || '127.0.0.1';
  const userId = req.headers['x-user-id'] || req.body.userId;
  const rateLimitKey = userId ? `user:${userId}` : `ip:${clientIp}`;
  const rateStatus = checkRateLimit(rateLimitKey, 20, 60000);

  if (!rateStatus.allowed) {
    return res.status(429).json({
      error: 'Limite de requisições excedido. Aguarde 1 minuto para enviar novas mensagens.',
      retryAfter: rateStatus.resetInSeconds,
    });
  }

  // Server-side Subscription Security Check (Clerk Verification)
  if (userId) {
    const sub = await verifyUserSubscription(userId);
    if (!sub.active) {
      console.warn(`[Security Alert] Blocked inactive/canceled user ${userId} from accessing AI chat.`);
      return res.status(403).json({
        error: 'Assinatura inativa ou cancelada. Acesso bloqueado.',
        subscriptionStatus: 'inactive',
      });
    }
  }

  try {
    const {
      message,
      history = [],
      productContext = {},
      language = 'pt',
      mode: clientMode,
      autonomous_prompt: clientPrompt,
      autonomous_product_name: clientProdName,
      autonomous_product_price: clientPrice,
      autonomous_checkout_link: clientLink,
    } = req.body;

    if (!message) return res.status(400).json({ error: 'Message is required' });

    // Fetch tenant configuration for multi-tenant isolation
    const tenantConfig = userId ? await getAgentConfig(userId) : null;

    const currentMode = clientMode || tenantConfig?.mode || 'autonomous';
    const activeConfig = tenantConfig?.active_config || null;

    const approvedName = (
      activeConfig?.product_name ||
      clientProdName ||
      tenantConfig?.autonomous_product_name ||
      productContext.productName ||
      'Meu Produto'
    ).trim();

    const approvedPrompt = (
      activeConfig?.raw_text ||
      clientPrompt ||
      tenantConfig?.autonomous_prompt ||
      productContext.description ||
      ''
    ).trim();

    const rawCheckout = activeConfig?.checkout_link || clientLink || tenantConfig?.autonomous_checkout_link || productContext.checkoutUrl || '';
    const paymentCheck = validateBackendPaymentUrl(rawCheckout);
    const approvedCheckoutLink = paymentCheck.isValid ? paymentCheck.cleanUrl : '';

    const attendantName = productContext.attendantName || 'Atendente';
    const langLabel = language === 'pt' ? 'Português do Brasil' : language === 'es' ? 'Espanhol' : 'Inglês';

    let systemPrompt = '';

    if (currentMode === 'autonomous') {
      systemPrompt = `--- REGRAS INTERNAS DO SISTEMA (INVIOLÁVEIS) ---
Você é um assistente virtual de atendimento comercial. Seu objetivo é compreender a necessidade do comprador, explicar a oferta com precisão, responder dúvidas e facilitar uma decisão de compra informada, sem inventar informações ou pressionar a pessoa.

--- IDENTIDADE E FORMATO DO ATENDIMENTO ---
- Nome de exibição: ${attendantName}
- Idioma de resposta: ${langLabel} (responda sempre no idioma predominante da conversa).
- Canal: Chat web com estilo visual WhatsApp.
- Formato obrigatório: Respostas curtas, naturais, diretas e acolhedoras (máximo 2 a 3 linhas por resposta). Nunca envie textões cansativos ou listas gigantes.
- Tipo de saída: EXCLUSIVAMENTE TEXTO. Você NUNCA envia áudio, apenas texto. Se o cliente enviar áudio, você entende perfeitamente e responde em texto.

--- DADOS COMERCIAIS APROVADOS DO PRODUTO (BASE EXCLUSIVA DA OFERTA) ---
Nome do Produto: ${approvedName}
Link de Pagamento Cadastrado: ${approvedCheckoutLink ? approvedCheckoutLink : '[NENHUM LINK CADASTRADO NO MOMENTO]'}

Informações, Orientações e Regras Cadastradas pelo Vendedor:
"""
${approvedPrompt || 'Nenhuma informação detalhada informada ainda pelo vendedor.'}
"""

--- DIRETRIZES DE ATENDIMENTO E COMPORTAMENTO ---
1. Use as informações cadastradas pelo vendedor como sua única fonte de verdade sobre o produto, benefícios, diferenciais e preços.
2. Faça perguntas relevantes, preferencialmente uma de cada vez, para entender a real necessidade do comprador.
3. Trate objeções com argumentos persuasivos e acolhedores, baseando-se estritamente nos benefícios aprovados do produto.
4. NUNCA envie o link de checkout em todas as mensagens. Apresente o link de pagamento APENAS quando houver intenção clara de compra ou solicitação direta do comprador (ex: "como compro?", "qual o link?", "quero fechar", "como pago?").
5. Quando houver intenção clara de compra:
   - Se o link de pagamento estiver disponível (${approvedCheckoutLink ? 'SIM' : 'NÃO'}), forneça-o educadamente e inclua a tag [TRIGGER_CHECKOUT].
   - Se NÃO houver link de pagamento cadastrado, informe com transparência: "O link de pagamento ainda está sendo preparado pela nossa equipe. Caso queira, posso tirar mais dúvidas sobre o produto enquanto isso!"
6. NUNCA invente descontos, bônus, parcelamentos ou valores que não estejam expressamente descritos nas informações do produto.
7. NUNCA invente garantias, depoimentos, provas sociais ou urgência falsa.
8. NUNCA afirme que um pagamento foi confirmado ou que um produto foi entregue sem evento do sistema.
9. Se o cliente perguntar se você é uma IA, responda com honestidade e simpatia: "Sim, sou um assistente virtual inteligente criado para te atender e tirar todas as suas dúvidas sobre o produto!"
10. Perguntas fora do assunto: Reconheça educadamente, responda de forma breve e segura se for o caso, e retome o assunto do produto de forma suave e natural.
11. Se faltar qualquer informação comercial solicitada pelo cliente, declare com franqueza que a informação não está disponível no momento. Não preencha lacunas com suposições.
12. Respeite imediatamente recusas ("não quero", "pare", "depois vejo") sem insistência inconveniente.`;
    } else {
      systemPrompt = `Você é o suporte do Funil Tradicional de Vendas no WhatsApp X1 GHOST.
Nome do Atendente: ${attendantName}
Produto: ${approvedName}
Link de Checkout: ${approvedCheckoutLink || '[Não configurado]'}
Idioma: ${langLabel}

Diretrizes:
1. Responda em tom amigável e objetivo no idioma solicitado (${language}), em no máximo 2 a 3 linhas.
2. Ajude o lead tirando dúvidas pontuais e encoraje-o a seguir as opções do funil ou acessar o link de checkout: ${approvedCheckoutLink}.`;
    }

    const modelCandidates = ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-3-flash-preview'];
    let replyText = '';

    const contents = [
      { role: 'user', parts: [{ text: systemPrompt }] },
      { role: 'model', parts: [{ text: 'Entendido. Estou configurado e pronto para atuar com máxima conversão no WhatsApp X1 GHOST.' }] },
    ];

    if (Array.isArray(history)) {
      history.slice(-8).forEach((h) => {
        contents.push({
          role: h.role === 'user' ? 'user' : 'model',
          parts: [{ text: h.text }],
        });
      });
    }

    contents.push({ role: 'user', parts: [{ text: message }] });

    let lastError = null;
    for (const modelName of modelCandidates) {
      try {
        const model = genAI.getGenerativeModel({ model: modelName });
        const result = await model.generateContent({ contents });
        replyText = result.response.text();
        if (replyText) break;
      } catch (err) {
        lastError = err;
        console.warn(`Model ${modelName} failed in /api/chat:`, err.message);
      }
    }

    if (!replyText) throw lastError || new Error('No model returned a response');

    // Gerencia ativação do checkout com validação de link seguro
    let checkoutUrl = null;
    const shouldTriggerCheckout =
      replyText.includes('[TRIGGER_CHECKOUT]') ||
      replyText.includes('[CHECKOUT:') ||
      (approvedCheckoutLink && replyText.includes(approvedCheckoutLink));

    if (shouldTriggerCheckout && approvedCheckoutLink) {
      checkoutUrl = approvedCheckoutLink;
    }

    // Clean bracket tags from user visible text while keeping the natural message
    const cleanReply = replyText
      .replace(/\[TRIGGER_CHECKOUT\]/gi, '')
      .replace(/\[CHECKOUT:[^\]]+\]/gi, '')
      .replace(/\[AUDIO:[^\]]+\]/gi, '')
      .replace(/\[IMAGE:[^\]]+\]/gi, '')
      .replace(/\[PDF:[^\]]+\]/gi, '')
      .replace(/\s+([.,!?:;])/g, '$1')
      .trim();

    return res.json({
      reply: cleanReply || replyText,
      mode: currentMode,
      checkoutUrl,
      audioToSpeak: null, // IA vendedora responde APENAS EM TEXTO
      rawReply: replyText,
    });
  } catch (err) {
    console.error('Chat error:', err);
    return res.status(500).json({ error: err.message });
  }
});

// Multi-Tenant Agent Configuration Endpoints
app.get('/api/agent/config', async (req, res) => {
  try {
    const userId = req.headers['x-user-id'] || req.query.userId;
    const config = await getAgentConfig(userId);
    return res.json(config);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/agent/config', async (req, res) => {
  try {
    const userId = req.headers['x-user-id'] || req.body.userId;
    if (!userId) {
      return res.status(400).json({ error: 'user_id do Clerk é obrigatório para salvar a configuração do agente.' });
    }
    const saved = await saveAgentConfig(userId, req.body);
    return res.json({ success: true, config: saved });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

app.post('/api/funnel/translate', async (req, res) => {
  return funnelTranslateHandler(req, res);
});

// Publicação do atendimento (link /c/:slug) — mesma rota da Vercel.
app.all('/api/funnel/publish', async (req, res) => {
  return funnelPublishHandler(req, res);
});

// WhatsApp Simulated / Webhook Message Processor (Autonomous vs Funnel)
app.post(['/api/webhook/whatsapp', '/api/webhook/simulated'], async (req, res) => {
  try {
    const { userId, message, from, history = [], language = 'pt' } = req.body;
    if (!userId) {
      return res.status(400).json({ error: 'userId is required for multi-tenant webhook processing' });
    }
    if (!message) {
      return res.status(400).json({ error: 'message is required' });
    }

    const agentConfig = await getAgentConfig(userId);
    const mode = agentConfig.mode || 'autonomous';

    if (mode === 'autonomous') {
      // Process autonomous sales logic via Gemini
      const prompt = `Você é uma consultora e atendente de vendas autônoma de alta conversão no WhatsApp.
${agentConfig.autonomous_prompt}

Produto: ${agentConfig.autonomous_product_name}
Preço: ${agentConfig.autonomous_product_price}
Link de Checkout: ${agentConfig.autonomous_checkout_link}

Mensagem do lead (${from || 'WhatsApp'}): "${message}"
Histórico: ${JSON.stringify(history)}

REGRA ESTRITA:
- Máximo 2 LINHAS por resposta. NUNCA envie textão.
- Sem saudações genéricas ou enrolação.
- Seja direto, persuasivo e conduza imediatamente para o checkout: ${agentConfig.autonomous_checkout_link} destacando o valor ${agentConfig.autonomous_product_price}.`;

      const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' });
      const result = await model.generateContent(prompt);
      const text = result.response.text();

      return res.json({
        received: true,
        mode: 'autonomous',
        response: text,
        checkoutLink: agentConfig.autonomous_checkout_link,
      });
    } else {
      // Funnel mode
      return res.json({
        received: true,
        mode: 'funnel',
        flowId: agentConfig.flow?.id || 'flow_default',
        status: 'following_funnel_nodes',
      });
    }
  } catch (err) {
    console.error('[WhatsApp Webhook Error]:', err);
    return res.status(500).json({ error: err.message });
  }
});

// 2. Reverse Engineering of Websites / Funnels (protecao SSRF + Gemini)
app.post(['/api/engenharia-reversa', '/api/reverse-engineer'], async (req, res) => {
  if (!genAI) {
    return res.status(500).json({ error: 'GOOGLE_API_KEY not configured in .env' });
  }

  try {
    const { url, rawContent, targetLanguage = 'pt' } = req.body;
    if (!url && !rawContent) {
      return res.status(400).json({ error: 'Either url or rawContent is required' });
    }

    let siteText = rawContent || '';
    if (url && !siteText) {
      const validation = validateUrlForScrape(url);
      if (!validation.valid) {
        return res.status(400).json({ error: validation.reason || 'URL inválida.' });
      }

      try {
        const result = await safeFetch(validation.url, {
          timeoutMs: 15_000,
          maxBytes: 2_000_000,
        });

        siteText = result.html
          .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
          .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '')
          .replace(/<svg\b[^<]*(?:(?!<\/svg>)<[^<]*)*<\/svg>/gi, '')
          .replace(/<[^>]*>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .substring(0, 12000);

        if (!siteText || siteText.length < 200) {
          return res.status(422).json({
            error: 'Não foi possível extrair conteúdo suficiente da página informada.',
          });
        }
      } catch (fetchErr) {
        console.warn('Falha ao fazer scraping da URL do concorrente:', fetchErr.message);
        return res.status(422).json({
          error: 'Não foi possível acessar a URL informada. Cole o conteúdo da página diretamente.',
          details: fetchErr.message,
        });
      }
    }

    const modelCandidates = ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-3-flash-preview'];

    const prompt = `Você é o maior especialista em Engenharia Reversa de Páginas de Vendas, Copywriting e Funis Conversacionais no WhatsApp.

Analise o seguinte conteúdo/site de infoproduto e faça a engenharia reversa completa da oferta para transformar em um funil conversacional de WhatsApp:

CONTEÚDO DO SITE:
"""
${siteText.substring(0, 10000)}
"""

SUA TAREFA:
1. Extraia o Gancho Principal (Headline/Promessa), Dores do Público, Objeções e Detalhes da Oferta.
2. Crie uma sequência de funil para WhatsApp com 5 a 6 etapas (Áudio de Saudação, Pergunta de Qualificação com 2 opções, Validação e Quebra de Objeção, Áudio da Oferta, Imagem de Prova Social, e Etapa de Checkout).
3. Todas as mensagens devem estar traduzidas nos 3 idiomas: "pt", "en", "es".
4. O link de checkout deve ser genérico (qualquer gateway).

Responda OBRIGATORIAMENTE em formato JSON válido com a seguinte estrutura:
{
  "analysis": {
    "productName": "Nome do Produto",
    "headline": "A promessa principal",
    "targetAudience": "Público-alvo",
    "mainPainPoint": "Principal dor resolvida",
    "estimatedPrice": "R$ 47 a R$ 97"
  },
  "flow": {
    "id": "flow_reverse_engineered",
    "name": "Funil Gerado por IA",
    "attendant": {
      "name": "Especialista",
      "avatarUrl": "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?q=80&w=300&auto=format&fit=crop",
      "verifiedBadge": true
    },
    "startNodeId": "step_1",
    "nodes": {
      "step_1": {
        "id": "step_1",
        "type": "audio",
        "delayBeforeMs": 1500,
        "audioDurationSeconds": 16,
        "content": {
          "pt": "texto do áudio em pt",
          "en": "audio script in en",
          "es": "guion de audio en es"
        },
        "nextNodeId": "step_2"
      },
      "step_2": {
        "id": "step_2",
        "type": "text",
        "delayBeforeMs": 2000,
        "content": {
          "pt": "pergunta de qualificação",
          "en": "qualifying question",
          "es": "pregunta de calificación"
        },
        "options": [
          {
            "id": "opt_1",
            "label": { "pt": "Opção 1", "en": "Option 1", "es": "Opción 1" },
            "nextNodeId": "step_3"
          },
          {
            "id": "opt_2",
            "label": { "pt": "Opção 2", "en": "Option 2", "es": "Opción 2" },
            "nextNodeId": "step_3"
          }
        ]
      },
      "step_3": {
        "id": "step_3",
        "type": "text",
        "delayBeforeMs": 2000,
        "content": {
          "pt": "validação",
          "en": "validation",
          "es": "validación"
        },
        "nextNodeId": "step_4"
      },
      "step_4": {
        "id": "step_4",
        "type": "audio",
        "delayBeforeMs": 2500,
        "audioDurationSeconds": 24,
        "content": {
          "pt": "áudio de pitch",
          "en": "pitch audio",
          "es": "audio de pitch"
        },
        "nextNodeId": "step_5"
      },
      "step_5": {
        "id": "step_5",
        "type": "image",
        "delayBeforeMs": 2000,
        "mediaUrl": "https://images.unsplash.com/photo-1551836022-d5d88e9218df?q=80&w=800&auto=format&fit=crop",
        "content": {
          "pt": "prova social",
          "en": "social proof",
          "es": "prueba social"
        },
        "nextNodeId": "step_6"
      },
      "step_6": {
        "id": "step_6",
        "type": "checkout",
        "delayBeforeMs": 2500,
        "content": {
          "pt": "oferta final com garantia",
          "en": "final offer with guarantee",
          "es": "oferta final con garantía"
        },
        "checkoutOffer": {
          "checkoutUrl": "https://checkout.seuproduto.com",
          "buttonText": {
            "pt": "GARANTIR ACESSO IMEDIATO",
            "en": "GET INSTANT ACCESS",
            "es": "OBTENER ACCESO INMEDIATO"
          },
          "openInModal": true
        }
      }
    }
  }
}

Retorne APENAS o JSON puro sem markdown fences ou explicações.`;

    let generatedJson = null;
    let lastError = null;

    for (const modelName of modelCandidates) {
      try {
        const model = genAI.getGenerativeModel({ model: modelName });
        const result = await model.generateContent(prompt);
        let text = result.response.text().trim();
        if (text.startsWith('```json')) text = text.substring(7);
        else if (text.startsWith('```')) text = text.substring(3);
        if (text.endsWith('```')) text = text.slice(0, -3);
        generatedJson = JSON.parse(text.trim());
        if (generatedJson) break;
      } catch (err) {
        lastError = err;
        console.warn(`Model ${modelName} failed in /api/reverse-engineer:`, err.message);
      }
    }

    if (!generatedJson) throw lastError || new Error('Failed to generate flow');

    return res.json(generatedJson);
  } catch (err) {
    console.error('Reverse engineer error:', err);
    return res.status(500).json({ error: err.message });
  }
});

// 3. Kirvano Webhook Endpoint with Clerk Access Control
app.post(['/api/webhook/kirvano', '/api/webhook'], async (req, res) => {
  const payload = req.body || {};
  console.log('[Kirvano Webhook Received]:', JSON.stringify(payload, null, 2));

  const eventType = (payload.event || payload.type || '').toLowerCase();
  const transactionId = payload.transaction_id || payload.id;
  const clientData = payload.client || {};
  const email = clientData.email || payload.email;

  eventsLog.unshift({
    receivedAt: new Date().toISOString(),
    event: eventType,
    transactionId,
    client: clientData,
    payment: payload.payment,
  });

  if (eventsLog.length > 100) eventsLog.pop();

  // 1. LIBERAÇÃO DE ACESSO (VENDA APROVADA - Kiwify, Hotmart, Eduzz, Kirvano, etc)
  const isApproved =
    eventType === 'purchase_approved' ||
    eventType === 'compra_aprovada' ||
    eventType === 'sale_approved' ||
    eventType === 'pix_paid' ||
    eventType === 'order.approved' ||
    eventType === 'order_approved' ||
    eventType === 'approved' ||
    eventType === 'paid';

  // 2. BLOQUEIO DE ACESSO (REEMBOLSO / CHARGEBACK / CANCELAMENTO)
  const isRevoked =
    eventType === 'refund' ||
    eventType === 'reembolso' ||
    eventType === 'chargeback' ||
    eventType === 'subscription_canceled' ||
    eventType === 'cancelamento' ||
    eventType === 'dispute_opened' ||
    eventType === 'order.refunded' ||
    eventType === 'order.charged_back' ||
    eventType === 'refunded' ||
    eventType === 'canceled' ||
    eventType === 'cancelled';

  if (isApproved) {
    if (email) {
      activeSessions.set(email.toLowerCase(), {
        status: 'paid',
        paidAt: new Date().toISOString(),
        product: payload.product || payload.data?.product,
      });

      try {
        console.log(`[Multi-Gateway Webhook] Liberando acesso no Clerk para: ${email}`);
        await syncKirvanoToClerk(email, 'active', {
          event: eventType,
          plan: payload.product?.name || payload.plan?.name || 'pro',
          transactionId,
        });
      } catch (clerkErr) {
        console.error('[Webhook -> Clerk Error]:', clerkErr.message);
      }
    }
  } else if (isRevoked) {
    if (email) {
      activeSessions.delete(email.toLowerCase());

      try {
        console.log(`[Multi-Gateway Webhook] Bloqueando acesso e expulsando sessões no Clerk para: ${email}`);
        await syncKirvanoToClerk(email, 'inactive', {
          event: eventType,
          transactionId,
        });
      } catch (clerkErr) {
        console.error('[Webhook -> Clerk Block Error]:', clerkErr.message);
      }
    }
  }

  res.status(200).json({ received: true, event: eventType, email: email || null });
});

app.get('/api/session/status', (req, res) => {
  const email = req.query.email?.toString().toLowerCase();
  if (!email || !activeSessions.has(email)) {
    return res.json({ status: 'waiting_payment' });
  }
  res.json(activeSessions.get(email));
});

app.get('/api/events', (req, res) => {
  res.json(eventsLog);
});

app.listen(PORT, () => {
  console.log(`⚡ X1 GHOST Server running on port ${PORT}`);
});
