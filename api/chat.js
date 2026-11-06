import { GoogleGenerativeAI } from '@google/generative-ai';
import { checkRateLimit } from '../server/src/rateLimiter.js';
import { verifyUserSubscription } from '../server/src/clerkService.js';
import { validateBackendPaymentUrl } from '../server/src/extractorService.js';
import { loadPublication } from '../server/src/publicationStore.js';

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
      slug: publicSlug,
      autonomous_prompt: clientPrompt,
      autonomous_product_name: clientProdName,
      autonomous_product_price: clientPrice,
      autonomous_checkout_link: clientLink,
      agent_active_config: activeConfig,
    } = req.body;

    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'Message is required' });
    }

    // Atendimento público: recarrega a configuração publicada no servidor.
    // O navegador do comprador nunca é fonte de verdade sobre produto/preço/link.
    let published = null;
    if (publicSlug && typeof publicSlug === 'string') {
      try {
        const loaded = await loadPublication(publicSlug);
        published = loaded.publication || null;
      } catch (err) {
        console.warn('[API /api/chat] Failed to load published attendance:', err?.message);
      }
    }

    const currentMode = published?.mode || clientMode || 'autonomous';

    // Prioridade: snapshot publicado (servidor) > configuração ativa aprovada > dados do cliente
    const approvedName = (
      published?.product_name ||
      activeConfig?.product_name ||
      clientProdName ||
      productContext.productName ||
      'Meu Produto'
    ).trim();

    const approvedPrompt = (
      published?.raw_text ||
      activeConfig?.raw_text ||
      clientPrompt ||
      productContext.description ||
      ''
    ).trim();

    const rawCheckout =
      published?.checkout_link ||
      activeConfig?.checkout_link ||
      clientLink ||
      productContext.checkoutUrl ||
      '';
    const paymentCheck = validateBackendPaymentUrl(rawCheckout);
    const approvedCheckoutLink = paymentCheck.isValid ? paymentCheck.cleanUrl : '';

    // Preço e pagamento vindos do snapshot público (se houver)
    const approvedPrice =
      published?.price_formatted ||
      clientPrice ||
      productContext.price ||
      '';

    const hasPixManual =
      Boolean(published?.payment_config?.pixManual?.enabled) &&
      Boolean(published?.payment_config?.pixManual?.keyValue);

    const attendantName = productContext.attendantName || 'Atendente';
    const langLabel = language === 'pt' ? 'Português do Brasil' : language === 'es' ? 'Espanhol' : 'Inglês';

    let systemPrompt = '';

    if (currentMode === 'autonomous') {
      systemPrompt = `--- REGRAS INTERNAS DO SISTEMA (INVIOLÁVEIS) ---
Você é um assistente virtual de atendimento comercial. Seu objetivo é compreender a necessidade do comprador, explicar a oferta com precisão, responder dúvidas e facilitar uma decisão de compra informada, sem inventar informações ou pressionar a pessoa.

--- IDENTIDADE E FORMATO DO ATENDIMENTO ---
- Nome de exibição: ${attendantName}
- Idioma de resposta: ${langLabel} (responda SEMPRE no idioma predominante das mensagens do comprador. Se ele escrever em outro idioma, adapte-se imediatamente e mantenha a conversa nesse idioma, sem avisar sobre a troca).
- Canal: Chat web com estilo visual WhatsApp.
- Formato obrigatório: Respostas naturais, diretas e acolhedoras. Pode escrever em mais linhas sim — quantidade de linhas livre, sem limite de 2-3 linhas. Nunca envie textão cansativo, mas explique com calma quando precisar.
- Tipo de saída: TEXTO, pouca ou muita linha conforme a necessidade. ÁUDIO: você só envia áudio se o vendedor tiver subido um arquivo de áudio próprio no painel E tiver indicado no comando quando disparar esse áudio. Se o vendedor NÃO subiu áudio, você NÃO envia nenhum áudio, só conversa por texto mesmo. Você NUNCA usa voz de IA / voz robótica. A voz do áudio é sempre a voz humana do vendedor, gravada por ele. Se o cliente enviar áudio, você entende e responde em texto.

--- DADOS COMERCIAIS APROVADOS DO PRODUTO (BASE EXCLUSIVA DA OFERTA) ---
Nome do Produto: ${approvedName}
Preço: ${approvedPrice || '[NÃO INFORMADO PELO VENDEDOR]'}
Link de Pagamento Cadastrado: ${approvedCheckoutLink ? approvedCheckoutLink : '[NENHUM LINK CADASTRADO NO MOMENTO]'}
Pix manual no próprio chat: ${
        hasPixManual
          ? `DISPONÍVEL (chave ${published?.payment_config?.pixManual?.keyType || 'pix'}: ${published?.payment_config?.pixManual?.keyValue}). O botão de pagamento aparece automaticamente no chat; não precisa digitar a chave na conversa.`
          : 'NÃO CONFIGURADO'
      }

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
   - Se existir link de pagamento (${approvedCheckoutLink ? 'SIM' : 'NÃO'}) ou Pix manual configurado (${hasPixManual ? 'SIM' : 'NÃO'}), sinalize o fechamento com a tag [TRIGGER_CHECKOUT] e diga em uma frase curta que o pagamento seguro já está disponível no chat.
   - Se NENHUMA forma de pagamento estiver cadastrada, informe com transparência: "O link de pagamento ainda está sendo preparado pela nossa equipe. Caso queira, posso tirar mais dúvidas sobre o produto enquanto isso!"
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
1. Responda em tom amigável e objetivo no idioma solicitado (${language}), sem limite de linhas — pode escrever em mais linhas sim.
2. Ajude o lead tirando dúvidas pontuais e encoraje-o a seguir as opções do funil ou acessar o link de pagamento cadastrado: ${approvedCheckoutLink || ''}.`;
    }

    const genAI = new GoogleGenerativeAI(apiKey);
    const modelCandidates = ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-3-flash-preview'];
    let replyText = '';

    const contents = [
      { role: 'user', parts: [{ text: systemPrompt }] },
      { role: 'model', parts: [{ text: 'Entendido. Estou configurado como assistente de atendimento comercial, focado em precisão, transparência, respostas naturais sem limite de linhas e fidelidade absoluta aos dados cadastrados.' }] },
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
      paymentAvailable: Boolean(shouldTriggerCheckout) && (Boolean(approvedCheckoutLink) || hasPixManual),
      audioToSpeak: null, // IA vendedora responde APENAS EM TEXTO
      rawReply: replyText,
    });
  } catch (error) {
    console.error('[API /api/chat Error]:', error);
    return res.status(500).json({ error: error.message || 'Internal server error' });
  }
}
