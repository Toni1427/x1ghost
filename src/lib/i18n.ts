import { ptBR, enUS, esES } from '@clerk/localizations';
import type { SupportedLanguage } from '../types/index.ts';

export interface LanguageResolutionOptions {
  urlLang?: string | null;
  urlCountry?: string | null;
  buyerChoice?: SupportedLanguage | null;
  attendanceDefaultLang?: SupportedLanguage | null;
  browserLang?: string | null;
}

/**
 * Resolve language with strict 5-level precedence:
 * 1. Campaign URL param (?lang=pt|en|es)
 * 2. Campaign URL param (?country=BR, etc.)
 * 3. Buyer explicit selection
 * 4. Published attendance default language
 * 5. Browser locale (navigator.language)
 * Fallback: 'pt'
 */
export const resolveBuyerLanguage = (opts?: LanguageResolutionOptions): SupportedLanguage => {
  const isBrowser = typeof window !== 'undefined';
  const searchParams = isBrowser ? new URLSearchParams(window.location.search) : null;

  // 1. Campaign ?lang= parameter
  const rawLang = (opts?.urlLang ?? searchParams?.get('lang'))?.toLowerCase()?.trim();
  if (rawLang === 'pt' || rawLang === 'en' || rawLang === 'es') {
    return rawLang;
  }

  // 2. Campaign ?country= parameter
  const rawCountry = (opts?.urlCountry ?? searchParams?.get('country'))?.toUpperCase()?.trim();
  if (rawCountry) {
    if (['BR', 'PT', 'AO', 'MZ'].includes(rawCountry)) return 'pt';
    if (['ES', 'MX', 'AR', 'CO', 'CL', 'PE', 'UY', 'PY', 'BO', 'EC', 'VE'].includes(rawCountry)) return 'es';
    return 'en';
  }

  // 3. Buyer explicit selection
  if (opts?.buyerChoice && ['pt', 'en', 'es'].includes(opts.buyerChoice)) {
    return opts.buyerChoice;
  }

  // 4. Published attendance default language
  if (opts?.attendanceDefaultLang && ['pt', 'en', 'es'].includes(opts.attendanceDefaultLang)) {
    return opts.attendanceDefaultLang;
  }

  // 5. Browser locale
  const browserRaw = opts?.browserLang ?? (isBrowser ? ((navigator.languages && navigator.languages[0]) || navigator.language || '') : '');
  const prefix = browserRaw.slice(0, 2).toLowerCase();
  if (prefix === 'pt') return 'pt';
  if (prefix === 'es') return 'es';
  if (prefix === 'en') return 'en';

  // Fallback
  return 'pt';
};

export const detectLanguage = (): SupportedLanguage => {
  return resolveBuyerLanguage();
};

/**
 * Returns Clerk Localization object matching user language
 */
export const getClerkLocalization = (lang?: SupportedLanguage) => {
  const currentLang = lang || detectLanguage();
  if (currentLang === 'pt') return ptBR;
  if (currentLang === 'es') return esES;
  return enUS;
};

/**
 * Localized copy for Login & Auth Page
 */
export const AUTH_PAGE_TEXT = {
  pt: {
    subtitle: 'A automação X1 que vende no automático',
    signInTab: 'Já tenho conta (Entrar)',
    signUpTab: 'Criar Conta',
  },
  en: {
    subtitle: 'The X1 automation that sells on autopilot',
    signInTab: 'Already have an account (Sign In)',
    signUpTab: 'Create Account',
  },
  es: {
    subtitle: 'La automatización X1 que vende en automático',
    signInTab: 'Ya tengo una cuenta (Iniciar sesión)',
    signUpTab: 'Crear cuenta',
  },
};

export const UI_TEXT = {
  pt: {
    online: 'online',
    typing: 'digitando...',
    recording: 'gravando áudio...',
    encryptionNotice: 'As mensagens e as chamadas são protegidas com a criptografia de ponta a ponta e ficam somente entre você e os participantes desta conversa. Nem mesmo o WhatsApp pode ler ou ouvir o que você envia.',
    today: 'HOJE',
    placeholderInput: 'Mensagem',
    send: 'Enviar',
    kirvanoSecureBadge: 'Compra Segura & Entrega Imediata pela Kirvano',
    payWithPixOrCard: 'Pagar com PIX ou Cartão',
    guaranteeNotice: 'Garantia incondicional de 7 dias com reembolso total.',
    paymentApprovedTitle: '🎉 Compra Aprovada com Sucesso!',
    paymentApprovedMsg: 'Seus dados de acesso e recibo foram enviados para o seu e-mail cadastrado.',
    accessCourseNow: 'Acessar Treinamento Agora',
    currencySymbol: 'R$',
    audioPlayed: 'Ouvido',
    checkoutButton: 'GARANTIR MINHA VAGA AGORA',
    businessAccount: 'Conta comercial',
    virtualAttendant: 'Atendimento virtual',
    recordAudio: 'Gravar áudio',
    stopRecording: 'Parar gravação',
    cancelRecording: 'Cancelar',
    sendAudio: 'Enviar áudio',
    unintelligibleAudioReply: 'Não consegui ouvir sua mensagem com clareza. Você poderia enviar novamente ou mandar por texto?',
    micPermissionDenied: 'Permissão de microfone negada. Permita o microfone no navegador para gravar.',
    micNotSupported: 'Seu navegador não suporta gravação de áudio.',
    newMessages: 'Novas mensagens',
  },
  en: {
    online: 'online',
    typing: 'typing...',
    recording: 'recording audio...',
    encryptionNotice: 'Messages and calls are end-to-end encrypted. No one outside of this chat, not even WhatsApp, can read or listen to them.',
    today: 'TODAY',
    placeholderInput: 'Message',
    send: 'Send',
    kirvanoSecureBadge: 'Secure Checkout & Instant Access via Kirvano',
    payWithPixOrCard: 'Pay with Card or Instant Checkout',
    guaranteeNotice: '7-day unconditional money-back guarantee.',
    paymentApprovedTitle: '🎉 Order Successfully Approved!',
    paymentApprovedMsg: 'Your login credentials and receipt have been dispatched to your email.',
    accessCourseNow: 'Access Training Now',
    currencySymbol: '$',
    audioPlayed: 'Played',
    checkoutButton: 'SECURE MY SPOT NOW',
    businessAccount: 'Business account',
    virtualAttendant: 'Virtual assistant',
    recordAudio: 'Record audio',
    stopRecording: 'Stop recording',
    cancelRecording: 'Cancel',
    sendAudio: 'Send audio',
    unintelligibleAudioReply: 'I could not hear your message clearly. Could you please send it again or type it out?',
    micPermissionDenied: 'Microphone permission denied. Please allow microphone access in your browser.',
    micNotSupported: 'Your browser does not support audio recording.',
    newMessages: 'New messages',
  },
  es: {
    online: 'en línea',
    typing: 'escribiendo...',
    recording: 'grabando audio...',
    encryptionNotice: 'Los mensagens y llamadas están cifrados de extremo a extremo. Nadie fuera de este chat puede leerlos.',
    today: 'HOY',
    placeholderInput: 'Escribe un mensaje',
    send: 'Enviar',
    kirvanoSecureBadge: 'Compra Segura y Acceso Inmediato por Kirvano',
    payWithPixOrCard: 'Pagar con Tarjeta o Pago Rápido',
    guaranteeNotice: 'Garantía incondicional de 7 días con reembolso total.',
    paymentApprovedTitle: '🎉 ¡Compra Aprobada con Éxito!',
    paymentApprovedMsg: 'Tus credenciales de acceso y comprobante han sido enviados a tu correo electrónico.',
    accessCourseNow: 'Acceder al Entrenamiento Ahora',
    currencySymbol: '$',
    audioPlayed: 'Escuchado',
    checkoutButton: 'ASEGURAR MI LUGAR AHORA',
    businessAccount: 'Cuenta de empresa',
    virtualAttendant: 'Atención virtual',
    recordAudio: 'Grabar audio',
    stopRecording: 'Detener grabación',
    cancelRecording: 'Cancelar',
    sendAudio: 'Enviar audio',
    unintelligibleAudioReply: 'No pude escuchar tu mensaje con claridad. ¿Podrías enviarlo de nuevo o escribirlo?',
    micPermissionDenied: 'Permiso de micrófono denegado. Permita el acceso al micrófono en el navegador.',
    micNotSupported: 'Su navegador no admite la grabación de audio.',
    newMessages: 'Nuevos mensajes',
  }
};
