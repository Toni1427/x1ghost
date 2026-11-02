import { UtmParams } from '../types';

export const getUtmParams = (): UtmParams => {
  if (typeof window === 'undefined') return {};

  const searchParams = new URLSearchParams(window.location.search);
  const utms: UtmParams = {};

  const keys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'src', 'sck'];
  keys.forEach((key) => {
    const val = searchParams.get(key);
    if (val) utms[key] = val;
  });

  return utms;
};

// Append all saved UTMs to any Kirvano checkout URL
export const appendUtmsToUrl = (baseUrl: string, utms: UtmParams): string => {
  try {
    const url = new URL(baseUrl);
    Object.entries(utms).forEach(([key, value]) => {
      if (value) {
        url.searchParams.set(key, value);
      }
    });
    return url.toString();
  } catch (e) {
    return baseUrl;
  }
};

// Dispatch tracking events safely
export const trackEvent = (eventName: string, data?: Record<string, any>) => {
  console.log(`[Tracking] Event: ${eventName}`, data);

  // Meta Pixel (fbq)
  if (typeof window !== 'undefined' && (window as any).fbq) {
    (window as any).fbq('track', eventName, data);
  }

  // TikTok Pixel (ttq)
  if (typeof window !== 'undefined' && (window as any).ttq) {
    (window as any).ttq.track(eventName, data);
  }
};

