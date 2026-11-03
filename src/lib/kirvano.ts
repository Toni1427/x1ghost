// Legado: reexporta o utilitário de checkout genérico.
// Não use mais KirvanoBuyerInfo / buildKirvanoCheckoutUrl.
// Use buildCheckoutUrl de '../lib/checkout' em vez disso.
export { buildCheckoutUrl } from './checkout';
export type { CheckoutBuyerInfo } from './checkout';
