export type ChatErrorMessageLanguage = 'pt' | 'en' | 'es';

export function buildChatErrorContent({
  statusCode,
  serverMessage,
  language = 'pt',
}: {
  statusCode?: number;
  serverMessage?: string | null;
  language?: ChatErrorMessageLanguage;
}) {
  const generic = {
    pt: '⚠️ Não consegui responder agora. Tente novamente em alguns instantes.',
    en: '⚠️ I could not respond right now. Please try again in a moment.',
    es: '⚠️ No pude responder ahora. Inténtalo de nuevo en unos instantes.',
  };

  if (statusCode === 429) {
    return {
      pt: '⚠️ Limite de mensagens excedido. Aguarde 1 minuto e tente novamente.',
      en: '⚠️ Message limit exceeded. Please wait 1 minute and try again.',
      es: '⚠️ Límite de mensajes excedido. Espera 1 minuto y vuelve a intentarlo.',
    };
  }

  if (statusCode === 403) {
    return {
      pt: '⚠️ Seu acesso foi bloqueado temporariamente. Verifique sua assinatura ou tente novamente mais tarde.',
      en: '⚠️ Your access was temporarily blocked. Check your subscription or try again later.',
      es: '⚠️ Tu acceso fue bloqueado temporalmente. Revisa tu suscripción o inténtalo más tarde.',
    };
  }

  if (typeof serverMessage === 'string' && serverMessage.trim()) {
    const clean = serverMessage.trim();
    return {
      pt: `⚠️ ${clean}`,
      en: `⚠️ ${clean}`,
      es: `⚠️ ${clean}`,
    };
  }

  return generic;
}

export function getChatErrorText({
  statusCode,
  serverMessage,
  language = 'pt',
}: {
  statusCode?: number;
  serverMessage?: string | null;
  language?: ChatErrorMessageLanguage;
}) {
  return buildChatErrorContent({ statusCode, serverMessage, language })[language] || buildChatErrorContent({ statusCode, serverMessage, language: 'pt' }).pt;
}

export function getChatRequestFailureContent({ timedOut = false }: { timedOut?: boolean } = {}) {
  if (timedOut) {
    return {
      pt: '⚠️ A resposta demorou demais e a conexão expirou. Tente enviar sua mensagem novamente.',
      en: '⚠️ The response took too long and the connection timed out. Please send your message again.',
      es: '⚠️ La respuesta tardó demasiado y la conexión expiró. Intenta enviar tu mensaje de nuevo.',
    };
  }

  return {
    pt: '⚠️ Não consegui conectar ao atendimento agora. Verifique sua conexão e tente enviar novamente.',
    en: '⚠️ I could not connect to support right now. Check your connection and try sending again.',
    es: '⚠️ No pude conectar con el servicio ahora. Comprueba tu conexión e intenta enviar de nuevo.',
  };
}
