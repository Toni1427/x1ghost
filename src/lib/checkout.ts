import type { UtmParams, SupportedLanguage } from '../types';
import { appendUtmsToUrl } from './tracking';

export interface CheckoutBuyerInfo {
  name?: string;
  email?: string;
  phone?: string;
  orderId?: string;
}

/**
 * Monta a URL de checkout genérica.
 *
 * O vendedor informa o link de checkout que quiser; o X1 GHOST anexa UTMs,
 * dados do comprador e referências padrão para associar o webhook ao pedido.
 */
export const buildCheckoutUrl = (
  baseCheckoutUrl: string,
  buyer: CheckoutBuyerInfo,
  utms: UtmParams,
  lang: SupportedLanguage,
  provider?: string
): string => {
  let finalUrl = appendUtmsToUrl(baseCheckoutUrl, utms);

  try {
    const url = new URL(finalUrl);
    if (buyer.name) url.searchParams.set('name', buyer.name);
    if (buyer.email) url.searchParams.set('email', buyer.email);
    if (buyer.phone) url.searchParams.set('phone', buyer.phone);
    if (buyer.orderId) {
      url.searchParams.set('order_id', buyer.orderId);
      url.searchParams.set('client_reference_id', buyer.orderId);
      url.searchParams.set('external_reference', buyer.orderId);
      if (provider?.toLowerCase() === 'cakto' && !url.searchParams.has('callback')) {
        url.searchParams.set('callback', buyer.orderId);
      }
    }
    if (lang) url.searchParams.set('lang', lang);

    return url.toString();
  } catch {
    return finalUrl;
  }
};
