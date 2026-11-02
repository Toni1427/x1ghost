import { FlowConfig } from '../types';

export const defaultFlow: FlowConfig = {
  id: 'flow_x1_ghost_global',
  name: 'Funil Alta Conversão - X1 GHOST',
  mode: 'autonomous',
  autonomous_prompt: '',
  autonomous_product_name: 'Meu Produto',
  autonomous_product_price: '',
  autonomous_checkout_link: '',
  attendant: {
    name: 'Atendimento Comercial',
    avatarUrl: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?q=80&w=300&auto=format&fit=crop',
    verifiedBadge: true,
    isBusinessAccount: true,
    statusType: 'online',
    lastSeenTime: 'hoje às 14:32',
    description: 'Atendimento virtual comercial',
    onlineStatusText: {
      pt: 'online',
      en: 'online',
      es: 'en línea',
    },
  },
  public_slug: 'atendimento-oficial',
  published_status: 'active',
  startNodeId: 'node_1_greeting_audio',
  nodes: {
    node_1_greeting_audio: {
      id: 'node_1_greeting_audio',
      type: 'audio',
      delayBeforeMs: 1400,
      audioDurationSeconds: 6,
      mediaUrl: '/audios/audio_greeting_pt-BR_1793232516844.wav',
      mediaUrls: {
        pt: '/audios/audio_greeting_pt-BR_1793232516844.wav',
        en: '/audios/audio_greeting_en-US_1793232523001.wav',
        es: '/audios/audio_greeting_es-ES_1793232527502.wav',
      },
      audioDurations: {
        pt: 6,
        en: 13,
        es: 6,
      },
      content: {
        pt: 'Olá! Que bom te ver aqui. Gravei esse áudio rapidinho para te explicar como funciona.',
        en: 'Hey there! Great to meet you. I recorded this quick audio note to explain how it works.',
        es: '¡Hola! Qué gusto saludarte. Te grabé este audio rápido para explicarte cómo funciona.',
      },
      nextNodeId: 'node_2_intro_text',
    },
    node_2_intro_text: {
      id: 'node_2_intro_text',
      type: 'text',
      delayBeforeMs: 2200,
      content: {
        pt: 'Antes de eu te passar os detalhes do método, me diz uma coisa: qual é o seu principal objetivo agora?',
        en: 'Before diving into the method details, tell me one thing: what is your main goal right now?',
        es: 'Antes de darte los detalles del método, cuéntame algo: ¿cuál es tu objetivo principal en este momento?',
      },
      options: [
        {
          id: 'opt_1',
          label: {
            pt: '🚀 Começar do zero e ter resultados rápidos',
            en: '🚀 Start from scratch and get fast results',
            es: '🚀 Empezar desde cero y obtener resultados rápidos',
          },
          nextNodeId: 'node_3_validation',
        },
        {
          id: 'opt_2',
          label: {
            pt: '📈 Já tenho experiência mas quero escalar',
            en: '📈 Already experienced, looking to scale up',
            es: '📈 Ya tengo experiencia pero busco escalar',
          },
          nextNodeId: 'node_3_validation',
        },
      ],
    },
    node_3_validation: {
      id: 'node_3_validation',
      type: 'text',
      delayBeforeMs: 2000,
      content: {
        pt: 'Perfeito! É exatamente para isso que nosso treinamento foi desenvolvido. Olha só o que preparamos para você:',
        en: 'Perfect! That is precisely what our training program was engineered for. Take a look at what we prepared:',
        es: '¡Perfecto! Para eso exactamente fue diseñado nuestro entrenamiento. Mira lo que preparamos para ti:',
      },
      nextNodeId: 'node_4_audio_pitch',
    },
    node_4_audio_pitch: {
      id: 'node_4_audio_pitch',
      type: 'audio',
      delayBeforeMs: 2800,
      audioDurationSeconds: 11,
      mediaUrl: '/audios/audio_pitch_pt-BR_1793232533974.wav',
      mediaUrls: {
        pt: '/audios/audio_pitch_pt-BR_1793232533974.wav',
        en: '/audios/audio_pitch_en-US_1793232539201.wav',
        es: '/audios/audio_pitch_es-ES_1793232573181.wav',
      },
      audioDurations: {
        pt: 11,
        en: 7,
        es: 6,
      },
      content: {
        pt: 'Escute este áudio com atenção. Estou liberando uma condição exclusiva para quem está aqui hoje.',
        en: 'Listen to this audio closely. I am opening an exclusive spot for everyone joining us today.',
        es: 'Escucha este audio con mucha atención. Estoy abriendo una condición especial exclusiva hoy.',
      },
      nextNodeId: 'node_5_social_proof',
    },
    node_5_social_proof: {
      id: 'node_5_social_proof',
      type: 'image',
      delayBeforeMs: 2200,
      mediaUrl: 'https://images.unsplash.com/photo-1551836022-d5d88e9218df?q=80&w=800&auto=format&fit=crop',
      content: {
        pt: 'Mais de 1.400 alunos já aplicaram esse mesmo passo a passo nos últimos 30 dias com suporte total.',
        en: 'Over 1,400 students have implemented this exact roadmap over the past 30 days with full mentorship.',
        es: 'Más de 1,400 alumnos han aplicado este mismo método paso a paso en los últimos 30 días.',
      },
      nextNodeId: 'node_6_checkout_offer',
    },
    node_6_checkout_offer: {
      id: 'node_6_checkout_offer',
      type: 'checkout',
      delayBeforeMs: 2500,
      content: {
        pt: '⚡ ACESSO IMEDIATO LIBERADO COM DESCONTO EXCLUSIVO!\n\n✅ Acesso vitalício à plataforma\n✅ Suporte VIP no WhatsApp\n✅ Garantia blindada de 7 dias ou seu dinheiro de volta.',
        en: '⚡ INSTANT ACCESS UNLOCKED WITH EXCLUSIVE DISCOUNT!\n\n✅ Lifetime access to the platform\n✅ VIP WhatsApp Support\n✅ 7-day unconditional money-back guarantee.',
        es: '⚡ ¡ACCESO INMEDIATO HABILITADO CON DESCUENTO EXCLUSIVO!\n\n✅ Acceso vitalicio a la plataforma\n✅ Soporte VIP por WhatsApp\n✅ Garantía incondicional de 7 días o tu dinero de vuelta.',
      },
      kirvanoOffer: {
        checkoutUrl: 'https://pay.kirvano.com/seu-checkout-aqui',
        priceText: {
          pt: 'De R$ 197 por apenas R$ 47,00 (ou PIX)',
          en: 'From $97 now only $27.00',
          es: 'De $97 por sólo $27.00',
        },
        buttonText: {
          pt: 'GARANTIR MINHA VAGA COM DESCONTO (KIRVANO)',
          en: 'SECURE MY SPOT NOW (KIRVANO)',
          es: 'ASEGURAR MI LUGAR AHORA (KIRVANO)',
        },
        openInModal: true,
      },
      nextNodeId: 'node_7_pdf_delivery',
    },
    node_7_pdf_delivery: {
      id: 'node_7_pdf_delivery',
      type: 'file',
      delayBeforeMs: 1600,
      content: {
        pt: '🎉 Parabéns pela sua decisão! Seu acesso exclusivo já está 100% liberado. Baixe o seu Guia Completo em PDF no botão abaixo:',
        en: '🎉 Congratulations on your decision! Your exclusive access is 100% ready. Download your complete PDF Guide below:',
        es: '🎉 ¡Felicitaciones por tu decisión! Tu acceso exclusivo ya está habilitado. Descarga tu Guía completa en PDF abajo:',
      },
      fileData: {
        fileName: 'Guia_Pratico_Alta_Performance_X1_Ghost.pdf',
        fileSizeFormatted: '3.8 MB',
        fileUrl: 'https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf',
        pageCount: 34,
      },
    },
  },
};

