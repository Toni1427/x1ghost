import { UtmParams, SupportedLanguage } from '../types';
import { appendUtmsToUrl } from './tracking';

export interface KirvanoBuyerInfo {
  name?: string;
  email?: string;
  phone?: string;
}

export const buildKirvanoCheckoutUrl = (
  baseCheckoutUrl: string,
  buyer: KirvanoBuyerInfo,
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

