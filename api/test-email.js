/**
 * api/test-email.js
 * Rota de teste de envio de e-mail via Brevo (X1 GHOST)
 *
 * Uso:
 *   POST /api/test-email
 *   Body: { email: "seu@email.com", type: "welcome" | "password-reset" | "payment-confirmed" }
 *
 * Retorna o resultado do envio para você confirmar chegada na caixa de entrada.
 */

import {
  sendEmail,
  welcomeEmail,
  passwordResetEmail,
  paymentConfirmedEmail,
  isEmailConfigured,
} from '../lib/email.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido. Use POST.' });
  }

  if (!isEmailConfigured()) {
    return res.status(500).json({
      error: 'BREVO_API_KEY não configurada no servidor.',
      code: 'NOT_CONFIGURED',
    });
  }

  const { email, type = 'welcome' } = req.body || {};

  if (!email || typeof email !== 'string') {
    return res.status(400).json({ error: 'Informe o campo "email" no corpo da requisição.' });
  }

  // Monta o conteúdo de acordo com o tipo solicitado
  let content;
  const accessUrl = 'https://x1ghost.com/painel';

  switch (type) {
    case 'password-reset':
      content = passwordResetEmail(email, `${accessUrl}?reset=true`);
      break;
    case 'payment-confirmed':
      content = paymentConfirmedEmail(email, accessUrl, 'Pro');
      break;
    case 'welcome':
    default:
      content = welcomeEmail(email, accessUrl);
      break;
  }

  try {
    const result = await sendEmail(content.to, content.subject, content.html, content.text);

    return res.status(200).json({
      success: result.sent,
      provider: 'brevo',
      from: 'X1 Ghost <contato@x1ghost.com>',
      to: content.to,
      type,
      subject: content.subject,
      reason: result.reason || null,
      messageId: result.messageId || null,
    });
  } catch (err) {
    console.error('[API /api/test-email] Erro:', err?.message);
    return res.status(500).json({
      success: false,
      error: err?.message || 'Falha ao enviar e-mail de teste.',
    });
  }
}
