import { UtmParams, SupportedLanguage } from '../types';
import { appendUtmsToUrl } from './tracking';

export interface CheckoutBuyerInfo {
  name?: string;
  email?: string;
  phone?: string;
}

/**
 * Monta a URL de checkout genérica.
 *
 * Não adiciona parâmetros específicos de nenhum gateway (Kirvano, Kiwify,
 * Hotmart, etc.). O vendedor informa o link de checkout que quiser e o X1 GHOST
 * apenas anexa UTMs e dados do comprador (nome, e-mail, telefone, idioma) como
 * parâmetros de query padrão.
 */
export const buildCheckoutUrl = (
  baseCheckoutUrl: string,
  buyer: CheckoutBuyerInfo,
  utms: UtmParams,
  lang: SupportedLanguage
): string => {
  let finalUrl = appendUtmsToUrl(baseCheckoutUrl, utms);

  try {
    const url = new URL(finalUrl);
    if (buyer.name) url.searchParams.set('name', buyer.name);
    if (buyer.email) url.searchParams.set('email', buyer.email);
    if (buyer.phone) url.searchParams.set('phone', buyer.phone);
    if (lang) url.searchParams.set('lang', lang);

    return url.toString();
  } catch {
    return finalUrl;
  }
};
