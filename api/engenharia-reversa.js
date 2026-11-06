import { GoogleGenerativeAI } from '@google/generative-ai';
import {
  validateUrlForScrape,
  safeFetch,
} from '../server/src/urlSecurity.js';

const CLERK_API_BASE = 'https://api.clerk.com/v1';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, x-user-id'
  );

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'GOOGLE_API_KEY não configurado no ambiente do servidor.' });
  }

  try {
    const { url, rawContent, targetLanguage = 'pt', userId } = req.body || {};

    if (!url && !rawContent) {
      return res.status(400).json({
        error: 'Informe a URL do site concorrente ou cole o conteúdo da página.',
      });
    }

    // O vendedor colou copy direta: usar como está.
    // O vendedor colou URL: tentar scraping real da página concorrente com proteção SSRF.
    let siteText = rawContent || '';
    let scrapeInfo = null;

    if (url && !siteText) {
      const validation = validateUrlForScrape(url);
      if (!validation.valid) {
        return res.status(400).json({
          error: validation.reason || 'URL inválida para scraping.',
          code: validation.reason?.includes('SSRF') ? 'SSRF_BLOCKED' : 'INVALID_URL',
        });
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

        scrapeInfo = {
          url: result.url,
          status: result.status,
          sizeBytes: result.sizeBytes,
          contentType: result.contentType,
        };

        if (!siteText || siteText.length < 200) {
          return res.status(422).json({
            error:
              'Não foi possível extrair conteúdo suficiente da página informada. Verifique se a URL está acessível ou cole o texto da página de vendas diretamente.',
            code: 'INSUFFICIENT_CONTENT',
          });
        }
      } catch (fetchErr) {
        console.warn('Falha ao fazer scraping da URL do concorrente:', fetchErr.message);

        if (fetchErr.code === 'SSRF_BLOCKED' || fetchErr.code === 'INVALID_URL') {
          return res.status(400).json({
            error: fetchErr.message,
            code: fetchErr.code,
          });
        }

        if (fetchErr.code === 'FETCH_TIMEOUT') {
          return res.status(504).json({
            error: fetchErr.message,
            code: 'FETCH_TIMEOUT',
          });
        }

        return res.status(422).json({
          error:
            'Não foi possível acessar a URL informada (site bloqueou o acesso, está fora do ar ou exige autenticação). Cole o conteúdo/copy da página diretamente no campo abaixo e tente novamente.',
          code: 'FETCH_FAILED',
          details: fetchErr.message,
        });
      }
    }

    if (!siteText || siteText.length < 100) {
      return res.status(400).json({
        error: 'Conteúdo insuficiente para análise. Cole mais texto da página de vendas ou verifique a URL.',
      });
    }

    const genAI = new GoogleGenerativeAI(apiKey);
    const modelCandidates = ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-3-flash-preview'];

    const prompt = `Você é o maior especialista em Engenharia Reversa de Páginas de Vendas, Copywriting e Funis Conversacionais no WhatsApp (frameworks AIDA e PAS).

ANALISE O CONTEÚDO DO SITE CONCORRENTE:
"""
${siteText.substring(0, 10000)}
"""

SUA MISSÃO:
1. EXTRAÇÃO: Extraia o Gancho Principal (Headline), o Lead (Abertura), a Oferta Irresistível e a Chamada para Ação (CTA).
2. OTIMIZAÇÃO: Não apenas copie, mas MELHORE a copy aplicando os frameworks AIDA (Atenção, Interesse, Desejo, Ação) e PAS (Problema, Agitação, Solução).
3. GERE A IA AUTÔNOMA (SEM FUNIL FIXO): Gere um system prompt completo para uma vendedora IA autônoma no chat web (estilo WhatsApp, sem módulos de funil engessado), que:
   - vende o produto de forma persuasiva e direta, sem enrolar, e faz o fechamento quando houver intenção clara de compra;
   - responde dúvidas usando apenas as informações aprovadas (sem inventar desconto, bônus, parcelamento, garantia, depoimento ou urgência falsa);
   - só apresenta o checkout/pix quando houver intenção clara ("como compro?", "quero fechar") e nunca afirma pagamento/entrega sem evento do sistema.
4. GERE productConfig com: product_name, product_price (R$ estimado), checkout_link, attendant_name, deliverable_file_url (pode ser ""), deliverable_file_name.
5. Todas as strings de análise devem estar no idioma do site de origem ou em PT-BR se indeterminado.

Responda OBRIGATORIAMENTE em formato JSON válido e sem marcações extras, com a seguinte estrutura:
{
  "systemPrompt": "System prompt completo da vendedora IA autônoma (persona, nome, tom persuasivo direto, regras de fechamento, idioma, o que pode/não pode prometer)",
  "productConfig": {
    "product_name": "Nome do Produto",
    "checkout_link": "",
    "product_price": "R$ 47,00 (ou PIX)",
    "attendant_name": "Ana",
    "deliverable_file_url": "",
    "deliverable_file_name": ""
  },
  "analysis": {
    "originalHeadline": "Headline original",
    "adaptedHeadline": "Headline aprimorada",
    "targetAudience": "Público-alvo",
    "mainPainPoint": "Principal dor resolvida",
    "keyObjections": ["Objeção 1 + contra-argumento", "Objeção 2 + contra-argumento"],
    "frameworkUsed": "AIDA + PAS Otimizado",
    "estimatedPrice": "R$ 47,00 (ou PIX)"
  }
}`;

    let generatedJson = null;
    let lastError = null;

    for (const modelName of modelCandidates) {
      try {
        const model = genAI.getGenerativeModel({ model: modelName });
        const result = await model.generateContent(prompt);
        let text = result.response.text().trim();
        if (text.startsWith('```json')) {
          text = text.substring(7);
        } else if (text.startsWith('```')) {
          text = text.substring(3);
        }
        if (text.endsWith('```')) {
          text = text.slice(0, -3);
        }
        generatedJson = JSON.parse(text.trim());
        if (generatedJson) break;
      } catch (err) {
        lastError = err;
        console.warn(`Modelo ${modelName} falhou na engenharia reversa:`, err.message);
      }
    }

    if (!generatedJson) {
      throw lastError || new Error('Não foi possível gerar a engenharia reversa do funil.');
    }

    // Garantir estrutura mínima antes de retornar.
    if (!generatedJson.flow) generatedJson.flow = { id: 'flow_reverse_engineered', nodes: {} };
    if (!generatedJson.analysis) generatedJson.analysis = {};

    // Persistir no Supabase se estiver configurado.
    const supabaseUrl =
      process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
    const supabaseKey =
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY;
    if (supabaseUrl && supabaseKey && userId) {
      try {
        const { createClient } = await import('@supabase/supabase-js');
        const supabase = createClient(supabaseUrl, supabaseKey);
        await supabase.from('engenharia_reversa').upsert({
          user_id: userId,
          url: url || null,
          analysis: generatedJson.analysis,
          flow: generatedJson.flow,
          created_at: new Date().toISOString(),
        });
      } catch (supaErr) {
        console.warn('[ReverseEngineer] Aviso ao salvar no Supabase:', supaErr.message);
      }
    }

    // Sincronizar com Clerk user metadata se houver segredo.
    const clerkSecret = process.env.CLERK_SECRET_KEY;
    if (userId && clerkSecret) {
      try {
        const uRes = await fetch(`${CLERK_API_BASE}/users/${userId}`, {
          headers: {
            Authorization: `Bearer ${clerkSecret}`,
            'Content-Type': 'application/json',
          },
        });
        if (uRes.ok) {
          const u = await uRes.json();
          const existingPublic = u.public_metadata || {};
          await fetch(`${CLERK_API_BASE}/users/${userId}/metadata`, {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${clerkSecret}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              public_metadata: {
                ...existingPublic,
                latestFunnel: generatedJson.flow,
                funnelAnalysis: generatedJson.analysis,
              },
            }),
          });
        }
      } catch (clerkErr) {
        console.warn('[ReverseEngineer] Falha ao sincronizar com Clerk:', clerkErr.message);
      }
    }

    // Incluir info do scraping (útil para o vendedor saber de onde veio).
    if (scrapeInfo) {
      generatedJson.scrapeInfo = scrapeInfo;
    }

    return res.status(200).json(generatedJson);
  } catch (error) {
    console.error('[API /api/engenharia-reversa Error]:', error);
    // Sempre retornar JSON válido para o frontend não quebrar com "Unexpected end of input".
    return res.status(500).json({
      error: error.message || 'Falha interna ao processar engenharia reversa.',
    });
  }
}
