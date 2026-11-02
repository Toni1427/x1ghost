import { GoogleGenerativeAI } from '@google/generative-ai';
import { checkRateLimit } from '../server/src/rateLimiter.js';
import { verifyUserSubscription } from '../server/src/clerkService.js';
import { validateBackendPaymentUrl } from '../server/src/extractorService.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, x-user-id, Authorization'
  );

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // 1. Rate Limiting Check (Max 20 requests per minute per IP / User)
  const clientIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1';
  const userId = req.headers['x-user-id'] || req.body.userId;
  const rateLimitKey = userId ? `user:${userId}` : `ip:${clientIp}`;
  const rateStatus = checkRateLimit(rateLimitKey, 20, 60000);

  if (!rateStatus.allowed) {
    return res.status(429).json({
      error: 'Limite de requisições excedido. Aguarde 1 minuto para enviar novas mensagens.',
      retryAfter: rateStatus.resetInSeconds,
    });
  }

  // 2. Server-side Subscription Security Check (Clerk Verification)
  if (userId) {
    const sub = await verifyUserSubscription(userId);
    if (!sub.active) {
      console.warn(`[Security Alert] Blocked inactive user ${userId} from accessing AI chat.`);
      return res.status(403).json({
        error: 'Assinatura inativa ou cancelada. Acesso bloqueado.',
        subscriptionStatus: 'inactive',
      });
    }
  }

  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'GOOGLE_API_KEY is not configured in server environment' });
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
      agent_active_config: activeConfig,
    } = req.body;

    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'Message is required' });
    }

    const currentMode = clientMode || 'autonomous';

    // Prioriza dados da configuração ativa/aprovada do vendedor
    const approvedName = (
      activeConfig?.product_name ||
      clientProdName ||
      productContext.productName ||
      'Meu Produto'
    ).trim();

    const approvedPrompt = (
      activeConfig?.raw_text ||
      clientPrompt ||
      productContext.description ||
      ''
    ).trim();

    const rawCheckout = activeConfig?.checkout_link || clientLink || productContext.checkoutUrl || '';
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
      systemPrompt = `Você é o assistente de suporte do Funil Tradicional de Vendas no WhatsApp X1 GHOST.
Nome do Atendente: ${attendantName}
Produto: ${approvedName}
Link de Pagamento: ${approvedCheckoutLink || '[Não configurado]'}
Idioma: ${langLabel}

Diretrizes:
1. Responda em tom amigável e objetivo no idioma solicitado (${language}), em no máximo 2 a 3 linhas.
2. Ajude o lead tirando dúvidas pontuais e encoraje-o a seguir as opções do funil ou acessar o link de pagamento cadastrado: ${approvedCheckoutLink || ''}.`;
    }

    const genAI = new GoogleGenerativeAI(apiKey);
    const modelCandidates = ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-3-flash-preview'];
    let replyText = '';

    const contents = [
      { role: 'user', parts: [{ text: systemPrompt }] },
      { role: 'model', parts: [{ text: 'Entendido. Estou configurado como assistente de atendimento comercial, focado em precisão, transparência, respostas diretas de até 3 linhas e fidelidade absoluta aos dados cadastrados.' }] },
    ];

    if (Array.isArray(history)) {
      history.slice(-8).forEach((h) => {
        contents.push({
          role: h.role === 'user' ? 'user' : 'model',
          parts: [{ text: String(h.text || '') }],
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
        console.warn(`Model ${modelName} failed, trying next candidate:`, err.message);
      }
    }

    if (!replyText) {
      throw lastError || new Error('No model returned a response');
    }

    // Gerencia ativação do checkout com validação de link seguro
    let checkoutUrl = null;
    const shouldTriggerCheckout =
      replyText.includes('[TRIGGER_CHECKOUT]') ||
      replyText.includes('[CHECKOUT:') ||
      (approvedCheckoutLink && replyText.includes(approvedCheckoutLink));

    if (shouldTriggerCheckout && approvedCheckoutLink) {
      checkoutUrl = approvedCheckoutLink;
    }

    // Limpa tags internas antes de entregar ao comprador
    const cleanReply = replyText
      .replace(/\[TRIGGER_CHECKOUT\]/gi, '')
      .replace(/\[CHECKOUT:[^\]]+\]/gi, '')
      .replace(/\[AUDIO:[^\]]+\]/gi, '')
      .replace(/\[IMAGE:[^\]]+\]/gi, '')
      .replace(/\[PDF:[^\]]+\]/gi, '')
      .replace(/\s+([.,!?:;])/g, '$1')
      .trim();

    return res.status(200).json({
      reply: cleanReply || replyText,
      mode: currentMode,
      checkoutUrl,
      audioToSpeak: null, // IA vendedora responde APENAS EM TEXTO
      rawReply: replyText,
    });
  } catch (error) {
    console.error('[API /api/chat Error]:', error);
    return res.status(500).json({ error: error.message || 'Internal server error' });
  }
}
