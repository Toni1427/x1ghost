/**
 * lib/email.ts
 * Módulo de envio de e-mail exclusivo para BREVO (X1 GHOST)
 *
 * - Remetente fixo: X1 Ghost <contato@x1ghost.com>
 * - Chave da API: variável de ambiente BREVO_API_KEY
 * - Suporta 3 modelos: boas-vindas, redefinição de senha, confirmação de pagamento/assinatura
 */

const BREVO_API_KEY = process.env.BREVO_API_KEY;
const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';
const FROM_EMAIL = 'contato@x1ghost.com';
const FROM_NAME = 'X1 Ghost';

export interface EmailResult {
  sent: boolean;
  reason?: string;
  messageId?: string;
}

export interface EmailContent {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/* ------------------------------------------------------------------ */
/* Envio via Brevo                                                    */
/* ------------------------------------------------------------------ */

async function brevoSend(to: string, subject: string, html: string, text: string): Promise<EmailResult> {
  if (!BREVO_API_KEY) {
    return { sent: false, reason: 'not_configured' };
  }

  try {
    const response = await fetch(BREVO_ENDPOINT, {
      method: 'POST',
      headers: {
        'api-key': BREVO_API_KEY,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: FROM_NAME, email: FROM_EMAIL },
        to: [{ email: to }],
        subject,
        htmlContent: html,
        textContent: text,
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      console.warn('[Email][Brevo] Falha ao enviar:', response.status, detail.slice(0, 300));
      return { sent: false, reason: `brevo_${response.status}` };
    }

    const data = await response.json().catch(() => ({}));
    console.log(`[Email][Brevo] E-mail enviado para ${to}`);
    return { sent: true, messageId: data?.messageId || null };
  } catch (err) {
    console.warn('[Email][Brevo] Erro inesperado:', err?.message);
    return { sent: false, reason: 'unexpected_error' };
  }
}

/* ------------------------------------------------------------------ */
/* Montagem base do e-mail (visual X1 Ghost)                          */
/* ------------------------------------------------------------------ */

function baseHtml(title: string, body: string, buttonText: string, buttonUrl: string): string {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
</head>
<body style="margin:0;padding:0;background:#000000;font-family:Arial,Helvetica,sans-serif;color:#ffffff;">
  <table width="100%" cellpadding="0" cellspacing="0" role="presentation">
    <tr>
      <td align="center" style="padding:32px 16px;">
        <table width="100%" style="max-width:600px;background:#111827;border-radius:14px;border:1px solid #1f2937;overflow:hidden;">
          <tr>
            <td align="center" style="background:#000000;padding:24px 32px;border-bottom:1px solid #1f2937;">
              <img src="https://x1ghost.com/logo.png" alt="X1 Ghost" width="120" style="display:block;" />
            </td>
          </tr>
          <tr>
            <td style="padding:32px;">
              <h1 style="margin:0 0 16px;font-size:22px;color:#00FF00;">${title}</h1>
              <p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:#e5e7eb;">${body}</p>
              <table cellpadding="0" cellspacing="0">
                <tr>
                  <td>
                    <a href="${buttonUrl}" target="_blank"
                       style="display:inline-block;background:#00FF00;color:#000000;text-decoration:none;font-weight:bold;padding:14px 32px;border-radius:8px;font-size:16px;">
                      ${buttonText}
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:20px;font-size:12px;color:#9ca3af;border-top:1px solid #1f2937;">
              X1 Ghost — Plataforma de Funis Conversacionais<br />
              Se você não solicitou este e-mail, pode ignorá-lo com segurança.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function baseText(title: string, body: string, buttonUrl: string): string {
  return `${title}\n\n${body}\n\nAcessar: ${buttonUrl}\n\n---\nX1 Ghost`;
}

/* ------------------------------------------------------------------ */
/* 1) Boas-vindas / confirmação de cadastro                           */
/* ------------------------------------------------------------------ */

export function welcomeEmail(to: string, accessUrl: string): EmailContent {
  const subject = 'Bem-vindo ao X1 Ghost';
  const body = 'Sua conta foi criada com sucesso. Acesse seu painel para começar a criar seus funis de conversão.';
  return {
    to,
    subject,
    html: baseHtml(subject, body, 'Acessar meu painel', accessUrl),
    text: baseText(subject, body, accessUrl),
  };
}

/* ------------------------------------------------------------------ */
/* 2) Redefinição de senha                                            */
/* ------------------------------------------------------------------ */

export function passwordResetEmail(to: string, resetUrl: string): EmailContent {
  const subject = 'Redefinição de senha - X1 Ghost';
  const body = 'Você solicitou a redefinição de senha. Clique no botão abaixo para criar uma nova senha. Este link expira em 1 hora.';
  return {
    to,
    subject,
    html: baseHtml(subject, body, 'Redefinir minha senha', resetUrl),
    text: baseText(subject, body, resetUrl),
  };
}

/* ------------------------------------------------------------------ */
/* 3) Confirmação de pagamento / assinatura ativa                     */
/* ------------------------------------------------------------------ */

export function paymentConfirmedEmail(to: string, accessUrl: string, plan?: string): EmailContent {
  const subject = 'Pagamento confirmado — Assinatura ativa';
  const body = `Seu pagamento foi confirmado e sua assinatura do X1 Ghost está ativa${plan ? ` (${plan})` : ''}. Acesse a plataforma para gerenciar seus funis e vendas.`;
  return {
    to,
    subject,
    html: baseHtml(subject, body, 'Acessar plataforma', accessUrl),
    text: baseText(subject, body, accessUrl),
  };
}

/* ------------------------------------------------------------------ */
/* Envio genérico                                                     */
/* ------------------------------------------------------------------ */

export async function sendEmail(to: string, subject: string, html: string, text: string): Promise<EmailResult> {
  return brevoSend(to, subject, html, text);
}

export function isEmailConfigured(): boolean {
  return Boolean(BREVO_API_KEY);
}

export { FROM_EMAIL, FROM_NAME };
