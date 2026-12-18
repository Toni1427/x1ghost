import type {
  PixKeyType,
  PaymentMethodType,
  FinancialStatus,
  DeliveryStatus,
  PaymentConfig,
} from '../types/index.ts';

export const PIX_DISCLAIMER =
  'Validação de formato não confirma a existência da chave nem a titularidade da conta.';

/**
 * Remove acentos e caracteres especiais para compatibilidade com o padrão EMV/Pix
 */
export function sanitizeEmvString(str: string, maxLength: number): string {
  if (!str) return '';
  const clean = str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 ]/g, '')
    .trim()
    .toUpperCase();
  return clean.slice(0, maxLength);
}

/**
 * Formata campo EMV TLV (Tag-Length-Value)
 */
function formatEmvField(id: string, value: string): string {
  const len = value.length.toString().padStart(2, '0');
  return `${id}${len}${value}`;
}

/**
 * Cálculo oficial do CRC16-CCITT (Polinômio 0x1021, Inicial 0xFFFF)
 */
export function calculateCrc16(payload: string): string {
  let crc = 0xffff;
  const polynomial = 0x1021;

  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ polynomial) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }

  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Validação algorítmica de CPF (11 dígitos com cálculo dos dígitos verificadores)
 */
export function validateCpf(cpfRaw: string): boolean {
  const cpf = (cpfRaw || '').replace(/\D/g, '');
  if (cpf.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(cpf)) return false;

  let sum = 0;
  for (let i = 0; i < 9; i++) sum += parseInt(cpf.charAt(i), 10) * (10 - i);
  let rev = 11 - (sum % 11);
  if (rev === 10 || rev === 11) rev = 0;
  if (rev !== parseInt(cpf.charAt(9), 10)) return false;

  sum = 0;
  for (let i = 0; i < 10; i++) sum += parseInt(cpf.charAt(i), 10) * (11 - i);
  rev = 11 - (sum % 11);
  if (rev === 10 || rev === 11) rev = 0;
  if (rev !== parseInt(cpf.charAt(10), 10)) return false;

  return true;
}

/**
 * Validação algorítmica de CNPJ (14 dígitos com cálculo dos dígitos verificadores)
 */
export function validateCnpj(cnpjRaw: string): boolean {
  const cnpj = (cnpjRaw || '').replace(/\D/g, '');
  if (cnpj.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(cnpj)) return false;

  const weights1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += parseInt(cnpj.charAt(i), 10) * weights1[i];
  let rev = sum % 11 < 2 ? 0 : 11 - (sum % 11);
  if (rev !== parseInt(cnpj.charAt(12), 10)) return false;

  const weights2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  sum = 0;
  for (let i = 0; i < 13; i++) sum += parseInt(cnpj.charAt(i), 10) * weights2[i];
  rev = sum % 11 < 2 ? 0 : 11 - (sum % 11);
  if (rev !== parseInt(cnpj.charAt(13), 10)) return false;

  return true;
}

/**
 * Validador rigoroso de Chave Pix por tipo
 */
export function validatePixKey(
  keyType: PixKeyType,
  keyValue: string
): { isValid: boolean; error?: string; formattedKey?: string; disclaimer: string } {
  const cleanVal = (keyValue || '').trim();

  if (!cleanVal) {
    return {
      isValid: false,
      error: 'A chave Pix não pode estar vazia.',
      disclaimer: PIX_DISCLAIMER,
    };
  }

  switch (keyType) {
    case 'cpf': {
      const digits = cleanVal.replace(/\D/g, '');
      if (!validateCpf(digits)) {
        return {
          isValid: false,
          error: 'CPF inválido. Verifique os 11 dígitos e o cálculo verificador.',
          disclaimer: PIX_DISCLAIMER,
        };
      }
      return {
        isValid: true,
        formattedKey: digits,
        disclaimer: PIX_DISCLAIMER,
      };
    }
    case 'cnpj': {
      const digits = cleanVal.replace(/\D/g, '');
      if (!validateCnpj(digits)) {
        return {
          isValid: false,
          error: 'CNPJ inválido. Verifique os 14 dígitos e o cálculo verificador.',
          disclaimer: PIX_DISCLAIMER,
        };
      }
      return {
        isValid: true,
        formattedKey: digits,
        disclaimer: PIX_DISCLAIMER,
      };
    }
    case 'email': {
      const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
      if (!emailRegex.test(cleanVal)) {
        return {
          isValid: false,
          error: 'E-mail inválido. Utilize um endereço no formato nome@dominio.com.',
          disclaimer: PIX_DISCLAIMER,
        };
      }
      return {
        isValid: true,
        formattedKey: cleanVal.toLowerCase(),
        disclaimer: PIX_DISCLAIMER,
      };
    }
    case 'phone': {
      let digits = cleanVal.replace(/\D/g, '');
      if (digits.startsWith('55') && digits.length >= 12) {
        digits = digits.slice(2);
      }
      if (digits.length < 10 || digits.length > 11) {
        return {
          isValid: false,
          error: 'Telefone inválido. Informe DDD + 8 ou 9 dígitos (ex: 11987654321).',
          disclaimer: PIX_DISCLAIMER,
        };
      }
      return {
        isValid: true,
        formattedKey: `+55${digits}`,
        disclaimer: PIX_DISCLAIMER,
      };
    }
    case 'random': {
      const uuidRegex = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
      const cleanKey = cleanVal.replace(/[^a-zA-Z0-9-]/g, '');
      if (!uuidRegex.test(cleanKey) && cleanKey.length < 32) {
        return {
          isValid: false,
          error: 'Chave aleatória inválida. Deve seguir o padrão UUID de 36 caracteres.',
          disclaimer: PIX_DISCLAIMER,
        };
      }
      return {
        isValid: true,
        formattedKey: cleanKey.toLowerCase(),
        disclaimer: PIX_DISCLAIMER,
      };
    }
    default:
      return {
        isValid: false,
        error: 'Tipo de chave Pix desconhecido.',
        disclaimer: PIX_DISCLAIMER,
      };
  }
}

/**
 * Converte valor para centavos inteiros (sem floating-point errors)
 */
export function parsePriceToCents(priceInput: string | number | undefined | null): number {
  if (typeof priceInput === 'number') {
    if (isNaN(priceInput) || priceInput < 0) return 0;
    return Math.round(priceInput * 100);
  }
  if (!priceInput || typeof priceInput !== 'string') return 0;

  const raw = priceInput.trim();
  // Usa somente o primeiro valor monetário: "R$ 19,90 (de R$ 59,90)" é
  // 1990 centavos, nunca a junção dos dois preços.
  const firstPrice = raw.match(/\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?/);
  const cleaned = firstPrice ? firstPrice[0] : '';
  if (!cleaned) return 0;

  let normalized = cleaned;
  if (cleaned.includes(',') && cleaned.includes('.')) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (cleaned.includes(',')) {
    normalized = cleaned.replace(',', '.');
  }

  const floatVal = parseFloat(normalized);
  if (isNaN(floatVal) || floatVal < 0) return 0;
  return Math.round(floatVal * 100);
}

/**
 * Formata centavos em string monetária BRL (ex: 1990 -> "R$ 19,90")
 */
export function formatCentsToBrl(cents: number): string {
  const safeCents = Math.max(0, Math.round(cents || 0));
  const reais = Math.floor(safeCents / 100);
  const centavos = (safeCents % 100).toString().padStart(2, '0');
  return `R$ ${reais.toLocaleString('pt-BR')},${centavos}`;
}

export interface GenerateBrCodeOptions {
  pixKey: string;
  receiverName: string;
  receiverCity?: string;
  amountCents?: number;
  txId?: string;
}

/**
 * Gerador 100% oficial de Payload Pix / BR Code conforme o padrão do Banco Central
 */
export function generatePixBrCode({
  pixKey,
  receiverName,
  receiverCity = 'BRASILIA',
  amountCents,
  txId = '***',
}: GenerateBrCodeOptions): { brCode: string; crc: string } {
  const gui = formatEmvField('00', 'br.gov.bcb.pix');
  const key = formatEmvField('01', pixKey.trim());
  const merchantAccountInfo = formatEmvField('26', `${gui}${key}`);

  const mcc = formatEmvField('52', '0000');
  const currency = formatEmvField('53', '986');

  let amountField = '';
  if (amountCents && amountCents > 0) {
    const amountStr = (amountCents / 100).toFixed(2);
    amountField = formatEmvField('54', amountStr);
  }

  const countryCode = formatEmvField('58', 'BR');
  const safeName = sanitizeEmvString(receiverName, 25) || 'RECEBEDOR';
  const merchantName = formatEmvField('59', safeName);

  const safeCity = sanitizeEmvString(receiverCity, 15) || 'BRASILIA';
  const merchantCity = formatEmvField('60', safeCity);

  const safeTxId = sanitizeEmvString(txId, 25) || '***';
  const txIdField = formatEmvField('05', safeTxId);
  const additionalData = formatEmvField('62', txIdField);

  const payloadWithoutCrc = `000201${merchantAccountInfo}${mcc}${currency}${amountField}${countryCode}${merchantName}${merchantCity}${additionalData}6304`;
  const crc = calculateCrc16(payloadWithoutCrc);
  const brCode = `${payloadWithoutCrc}${crc}`;

  return { brCode, crc };
}

/**
 * Valida máquina de estados financeiros para impedir regressões ou estados inválidos
 */
export function canTransitionFinancialStatus(
  current: FinancialStatus,
  next: FinancialStatus
): boolean {
  if (current === next) return true;

  if (current === 'confirmed') {
    return next === 'refunded';
  }

  if (current === 'refunded') {
    return false;
  }

  if (current === 'created' || current === 'pending') {
    return (
      next === 'processing' ||
      next === 'confirmed' ||
      next === 'failed' ||
      next === 'expired' ||
      next === 'cancelled'
    );
  }

  if (current === 'processing') {
    return (
      next === 'confirmed' ||
      next === 'failed' ||
      next === 'expired' ||
      next === 'cancelled'
    );
  }

  if (current === 'failed' || current === 'expired' || current === 'cancelled') {
    return next === 'pending' || next === 'processing' || next === 'confirmed';
  }

  return false;
}

/**
 * Validação rigorosa de oferta antes de cobrança
 */
export function validateOfferForPayment(params: {
  productName?: string;
  amountCents?: number;
  currency?: string;
  method?: PaymentMethodType;
  paymentConfig?: PaymentConfig;
}): { isValid: boolean; error?: string } {
  if (!params.productName || !params.productName.trim()) {
    return {
      isValid: false,
      error: 'Nome do produto não informado ou oferta inválida.',
    };
  }

  if (params.method === 'pix_manual') {
    if (params.currency && params.currency !== 'BRL') {
      return {
        isValid: false,
        error: 'O Pix exige obrigatoriamente valor denominado em reais (BRL). Não é permitida conversão automática.',
      };
    }
    if (!params.amountCents || params.amountCents <= 0) {
      return {
        isValid: false,
        error: 'Valor da oferta em reais (BRL) não configurado para o Pix.',
      };
    }
    const pixCfg = params.paymentConfig?.pixManual;
    if (!pixCfg || !pixCfg.enabled) {
      return {
        isValid: false,
        error: 'O método Pix manual não está habilitado neste atendimento.',
      };
    }
    const keyVal = validatePixKey(pixCfg.keyType, pixCfg.keyValue);
    if (!keyVal.isValid) {
      return {
        isValid: false,
        error: `Chave Pix inválida: ${keyVal.error}`,
      };
    }
  }

  if (params.method === 'external_link') {
    const extCfg = params.paymentConfig?.externalLink;
    if (!extCfg?.url) {
      return {
        isValid: false,
        error: 'Link de checkout externo não configurado.',
      };
    }
  }

  return { isValid: true };
}
