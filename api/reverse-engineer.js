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

    let siteText = rawContent || '';
    let scrapeInfo = null;

    // Se URL foi fornecida e não há conteúdo colado, fazer scraping com proteção SSRF.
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

        // Se a URL for inválida/bloqueada, retornar erro claro em vez de continuar sem conteúdo.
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

        // Falha de rede: não inventar conteúdo, informar o vendedor.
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
3. ESTRUTURA DO FUNIL PARA WHATSAPP: Gere uma sequência conversacional completa de 6 etapas:
   - step_1: Áudio de Saudação (áudio enviado pelo vendedor via "Adicionar áudio", tom acolhedor e magnético)
   - step_2: Pergunta de Qualificação com 2 opções de resposta rápida
   - step_3: Validação da dor e Quebra de Objeção com alta empatia
   - step_4: Áudio de Apresentação da Oferta (áudio enviado pelo vendedor via "Adicionar áudio", destacando garantia e transformação)
   - step_5: Imagem de Prova Social e Resultados
   - step_6: Etapa de Checkout com Link Seguro e Garantia de 7 dias
4. Todas as mensagens devem conter traduções completas nos 3 idiomas ("pt", "en", "es").
5. O link de checkout deve ser genérico (qualquer gateway). Não hardcode Kirvano/Kiwify.

Responda OBRIGATORIAMENTE em formato JSON válido e sem marcações extras, com a seguinte estrutura:
{
  "analysis": {
    "productName": "Nome do Produto",
    "headline": "Headline Aprimorada",
    "lead": "Lead / Abertura Otimizada",
    "offer": "Oferta Irresistível Decodificada",
    "cta": "Chamada para Ação",
    "targetAudience": "Público-alvo",
    "mainPainPoint": "Principal dor resolvida",
    "frameworkUsed": "AIDA + PAS Otimizado",
    "estimatedPrice": "R$ 47,00 (ou PIX)"
  },
  "flow": {
    "id": "flow_reverse_engineered",
    "name": "Funil Alta Conversão - Engenharia Reversa",
    "mode": "funnel",
    "attendant": {
      "name": "Atendente X1 Ghost",
      "avatarUrl": "https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?q=80&w=300&auto=format&fit=crop",
      "verifiedBadge": true,
      "isBusinessAccount": true,
      "statusType": "online"
    },
    "startNodeId": "step_1",
    "nodes": {
      "step_1": {
        "id": "step_1",
        "type": "audio",
        "delayBeforeMs": 1500,
        "audioDurationSeconds": 14,
        "content": {
          "pt": "copy do áudio 1 em português",
          "en": "copy of audio 1 in english",
          "es": "copy del audio 1 en español"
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
        "delayBeforeMs": 1800,
        "content": {
          "pt": "validação e quebra de objeção",
          "en": "validation text",
          "es": "validación y queja"
        },
        "nextNodeId": "step_4"
      },
      "step_4": {
        "id": "step_4",
        "type": "audio",
        "delayBeforeMs": 2200,
        "audioDurationSeconds": 20,
        "content": {
          "pt": "copy do áudio da oferta",
          "en": "offer audio copy",
          "es": "copy del audio de oferta"
        },
        "nextNodeId": "step_5"
      },
      "step_5": {
        "id": "step_5",
        "type": "image",
        "delayBeforeMs": 2000,
        "mediaUrl": "https://images.unsplash.com/photo-1551836022-d5d88e9218df?q=80&w=800&auto=format&fit=crop",
        "content": {
          "pt": "legenda da imagem de prova social",
          "en": "social proof image caption",
          "es": "leyenda de prueba social"
        },
        "nextNodeId": "step_6"
      },
      "step_6": {
        "id": "step_6",
        "type": "checkout",
        "delayBeforeMs": 2500,
        "content": {
          "pt": "texto da oferta final com garantia incondicional de 7 dias",
          "en": "final offer copy with 7-day guarantee",
          "es": "texto de la oferta final con garantía de 7 días"
        },
        "checkoutOffer": {
          "checkoutUrl": "https://checkout.seuproduto.com",
          "buttonText": {
            "pt": "GARANTIR MINHA VAGA COM DESCONTO",
            "en": "SECURE MY SPOT NOW",
            "es": "ASEGURAR MI LUGAR AHORA"
          },
          "openInModal": true
        }
      }
    }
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

    // Incluir info do scraping (útil para o vendedor saber de onde veio).
    if (scrapeInfo) {
      generatedJson.scrapeInfo = scrapeInfo;
    }

    // Persistir no Supabase se estiver configurado.
    const supabaseUrl =
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      process.env.VITE_SUPABASE_URL ||
      process.env.SUPABASE_URL;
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

    return res.status(200).json(generatedJson);
  } catch (error) {
    console.error('[API /api/reverse-engineer Error]:', error);
    // Sempre retornar JSON válido para o frontend não quebrar com "Unexpected end of input".
    return res.status(500).json({
      error: error.message || 'Falha interna ao processar engenharia reversa.',
      code: error.code || 'INTERNAL_ERROR',
    });
  }
}
