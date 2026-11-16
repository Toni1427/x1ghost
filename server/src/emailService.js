import 'dotenv/config';

/**
 * Serviço de envio de e-mail de entrega (Pós-pagamento).
 *
 * Quando um pedido é confirmado (webhook do gateway ou confirmação manual
 * do vendedor), o servidor envia ao comprador um e-mail com o acesso:
 *   - Arquivo digital (PDF)  -> botão de download
 *   - Link de acesso         -> botão para área de membros
 *   - Instruções em texto    -> texto da entrega
 *
 * Provedor: Resend (https://resend.com) via API REST (sem SDK).
 * Configuração opcional por variáveis de ambiente:
 *   - RESEND_API_KEY  -> chave da API Resend (rf_...)
 *   - EMAIL_FROM      -> remetente aprovado no Resend (ex: "X1 GHOST <produto@x1ghost.com>")
 *
 * Regra de segurança: a falha de e-mail NUNCA bloqueia a confirmação do
 * pagamento nem a entrega no chat — no pior caso o e-mail não sai e o
 * erro fica registrado no log do servidor.
 */

const RESEND_ENDPOINT = 'https://api.resend.com/emails';

function env(...names) {
  for (const name of names) {
    const value = process.env[name];
    if (value && String(value).trim()) return String(value).trim();
  }
  return '';
}

export function getEmailDeliveryConfig() {
  const apiKey = env('RESEND_API_KEY');
  const from = env('EMAIL_FROM') || 'X1 GHOST <onboarding@resend.dev>';
  return {
    hasApiKey: Boolean(apiKey),
    apiKey,
    from,
  };
}

export function isEmailDeliveryConfigured() {
  return getEmailDeliveryConfig().hasApiKey;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Validação tolerante de e-mail (usada no painel e nos endpoints). */
export function isValidEmail(email) {
  if (!email || typeof email !== 'string') return false;
  const trimmed = email.trim();
  return trimmed.length <= 254 && EMAIL_REGEX.test(trimmed);
}

export function normalizeEmail(email) {
  if (!email || typeof email !== 'string') return null;
  const trimmed = email.trim().toLowerCase();
  return isValidEmail(trimmed) ? trimmed : null;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildDeliveryBlock(order) {
  const payload = order.deliveryPayload;
  if (!payload) {
    return '<p>O vendedor entrará em contato para combinar a entrega.</p>';
  }

  if (payload.type === 'digital_file' && payload.fileUrl) {
    const fileName = escapeHtml(payload.fileName || 'Arquivo Digital');
    return `
      <p style="margin:0 0 16px;">Seu arquivo está pronto para download:</p>
      <p style="margin:0;">
        <a href="${escapeHtml(payload.fileUrl)}" target="_blank" rel="noopener"
           style="display:inline-block;background:#10b981;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 28px;border-radius:10px;font-size:15px;">
          Baixar ${fileName}
        </a>
      </p>
      <p style="margin:16px 0 0;font-size:12px;color:#6b7280;">Se o botão não funcionar, copie este endereço no navegador:<br />
        <span style="word-break:break-all;">${escapeHtml(payload.fileUrl)}</span>
      </p>`;
  }

  if (payload.type === 'external_url' && payload.externalUrl) {
    return `
      <p style="margin:0 0 16px;">Acesse seu conteúdo por este link:</p>
      <p style="margin:0;">
        <a href="${escapeHtml(payload.externalUrl)}" target="_blank" rel="noopener"
           style="display:inline-block;background:#10b981;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 28px;border-radius:10px;font-size:15px;">
          Acessar meu conteúdo
        </a>
      </p>
      <p style="margin:16px 0 0;font-size:12px;color:#6b7280;">Se o botão não funcionar, copie este endereço no navegador:<br />
        <span style="word-break:break-all;">${escapeHtml(payload.externalUrl)}</span>
      </p>`;
  }

  if (payload.type === 'instructions' && payload.instructions) {
    return `<p style="margin:0;white-space:pre-line;">${escapeHtml(payload.instructions)}</p>`;
  }

  return '<p>O vendedor entrará em contato para combinar a entrega.</p>';
}

function buildDeliveryEmailHtml(order) {
  const safeName = escapeHtml(order.productName || 'Seu produto');
  const safeId = escapeHtml(order.publicId || order.id);
  const safeAmount = escapeHtml(order.amountFormatted || '');
  return `<!DOCTYPE html>
<html lang="pt-BR">
  <body style="margin:0;padding:24px;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;color:#111827;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e5e7eb;">
      <div style="background:#111827;padding:20px 28px;">
        <span style="color:#34d399;font-weight:bold;font-size:16px;">X1 GHOST</span>
      </div>
      <div style="padding:28px;">
        <h1 style="margin:0 0 8px;font-size:20px;">Pagamento confirmado! 🎉</h1>
        <p style="margin:0 0 20px;font-size:14px;color:#374151;line-height:1.5;">
          Recebemos seu pagamento e liberamos o acesso ao seu produto.
          Guarde este e-mail — ele é sua garantia de acesso.
        </p>
        <table style="width:100%;border-collapse:collapse;margin:0 0 24px;font-size:13px;">
          <tr>
            <td style="padding:8px 0;color:#6b7280;">Pedido</td>
            <td style="padding:8px 0;text-align:right;font-weight:bold;">${safeId}</td>
          </tr>
          <tr>
            <td style="padding:8px 0;color:#6b7280;">Produto</td>
            <td style="padding:8px 0;text-align:right;font-weight:bold;">${safeName}</td>
          </tr>
          ${safeAmount ? `<tr><td style="padding:8px 0;color:#6b7280;">Valor</td><td style="padding:8px 0;text-align:right;font-weight:bold;">${safeAmount}</td></tr>` : ''}
        </table>
        <div style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;padding:20px;font-size:14px;line-height:1.6;">
          ${buildDeliveryBlock(order)}
        </div>
        <p style="margin:24px 0 0;font-size:12px;color:#6b7280;line-height:1.5;">
          Qualquer dúvida, responda este e-mail — nossa equipe cuida do resto.
        </p>
      </div>
    </div>
  </body>
</html>`;
}

function buildDeliveryEmailText(order) {
  const lines = [
    'Pagamento confirmado!',
    '',
    `Pedido: ${order.publicId || order.id}`,
    `Produto: ${order.productName}`,
    order.amountFormatted ? `Valor: ${order.amountFormatted}` : '',
    '',
  ].filter(Boolean);

  const payload = order.deliveryPayload;
  if (payload?.type === 'digital_file' && payload.fileUrl) {
    lines.push('Baixe seu arquivo neste endereço:', payload.fileUrl);
  } else if (payload?.type === 'external_url' && payload.externalUrl) {
    lines.push('Acesse seu conteúdo neste endereço:', payload.externalUrl);
  } else if (payload?.type === 'instructions' && payload.instructions) {
    lines.push('Instruções de entrega:', payload.instructions);
  } else {
    lines.push('O vendedor entrará em contato para combinar a entrega.');
  }

  lines.push('', 'Guarde este e-mail — ele é sua garantia de acesso.', '', 'X1 GHOST');
  return lines.join('\n');
}

/**
 * Envia o e-mail de entrega de um pedido já confirmado.
 * Nunca lança: devolve { sent, reason? } para o chamador apenas registrar.
 */
export async function sendDeliveryEmailAsync(order) {
  const cfg = getEmailDeliveryConfig();
  if (!cfg.hasApiKey) {
    return { sent: false, reason: 'not_configured' };
  }

  const to = normalizeEmail(order?.buyerEmail);
  if (!to) {
    return { sent: false, reason: 'no_buyer_email' };
  }

  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: cfg.from,
        to: [to],
        subject: `Seu acesso chegou! (${order.publicId || order.id})`,
        html: buildDeliveryEmailHtml(order),
        text: buildDeliveryEmailText(order),
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      console.warn('[EmailService] Falha ao enviar e-mail de entrega:', response.status, detail.slice(0, 300));
      return { sent: false, reason: `resend_${response.status}` };
    }

    const data = await response.json().catch(() => ({}));
    console.log(`[EmailService] E-mail de entrega enviado: pedido ${order.publicId || order.id} -> ${to}`);
    return { sent: true, emailId: data?.id || null };
  } catch (err) {
    console.warn('[EmailService] Erro inesperado no envio de e-mail:', err?.message);
    return { sent: false, reason: 'unexpected_error' };
  }
}
