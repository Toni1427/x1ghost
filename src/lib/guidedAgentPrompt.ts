import type { StructuredProductData } from '../types';

export function buildGuidedAgentPrompt(
  product: StructuredProductData,
  additionalInstructions = ''
): string {
  const clean = (value?: string) => value?.trim() || '';
  const list = (values?: string[]) => (values || []).map((value) => value.trim()).filter(Boolean);
  const faqs = (product.faqs || []).filter(
    (faq) => faq.question.trim() && faq.answer.trim()
  );
  const benefits = list(product.benefits);
  const differentials = list(product.differentials);
  // BÔNUS INCLUSOS (10/12/2026): antes, `pricing.offers` nunca entrava no
  // prompt e a IA era proibida de citar bônus — então a apresentação nunca
  // mencionava os 3 bônus. Fonte: campo dedicado `bonuses`, senão
  // `pricing.offers`, senão nada (nunca inventar).
  const bonuses = list(product.bonuses).length
    ? list(product.bonuses)
    : list(product.pricing?.offers);
  const paymentConditions = list(product.payment_conditions);
  const restrictions = list(product.commercial_restrictions);
  const sections = [
    `Nome do produto: ${clean(product.product_name) || 'não informado'}`,
    clean(product.description) ? `Descrição: ${clean(product.description)}` : '',
    clean(product.target_audience) ? `Público indicado: ${clean(product.target_audience)}` : '',
    benefits.length ? `Benefícios confirmados:\n- ${benefits.join('\n- ')}` : '',
    bonuses.length
      ? `Bônus inclusos (cite-os na apresentação, como parte da oferta):\n- ${bonuses.join('\n- ')}`
      : '',
    differentials.length ? `Diferenciais:\n- ${differentials.join('\n- ')}` : '',
    clean(product.pricing?.cash_price) ? `Preço: ${clean(product.pricing?.cash_price)}` : '',
    clean(product.pricing?.installments) ? `Parcelamento: ${clean(product.pricing?.installments)}` : '',
    paymentConditions.length
      ? `Pagamento:\n- ${paymentConditions.join('\n- ')}`
      : '',
    clean(product.delivery) ? `Entrega: ${clean(product.delivery)}` : '',
    clean(product.guarantee) ? `Garantia: ${clean(product.guarantee)}` : '',
    clean(product.refund_policy)
      ? `Política de cancelamento/reembolso: ${clean(product.refund_policy)}`
      : '',
    faqs.length
      ? `Perguntas frequentes:\n${faqs
          .map((faq) => `P: ${faq.question.trim()}\nR: ${faq.answer.trim()}`)
          .join('\n')}`
      : '',
    clean(product.tone_of_voice)
      ? `Estilo da conversa (respostas em texto): ${clean(product.tone_of_voice)}`
      : '',
    restrictions.length
      ? `O que a IA nunca deve prometer:\n- ${restrictions.join('\n- ')}`
      : '',
    additionalInstructions.trim()
      ? `Orientações adicionais do lojista:\n${additionalInstructions.trim()}`
      : '',
  ].filter(Boolean);

  return [
    'FICHA DO PRODUTO — informações fornecidas pelo lojista:',
    ...sections,
    '',
    'REGRAS DE PRECISÃO:',
    '- Use somente os dados desta ficha; não invente preço, condições, benefícios, resultados, provas, bônus, garantias ou prazos.',
    '- Se uma informação não estiver cadastrada, diga que ela não foi informada e ofereça encaminhar a dúvida ao lojista.',
    '- Não crie urgência ou escassez e não pressione o comprador.',
    '- Nunca confirme pagamento, libere acesso ou declare entrega sem confirmação do sistema.',
  ].join('\n');
}
