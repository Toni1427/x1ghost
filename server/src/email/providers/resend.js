/**
 * Provedor de e-mail: Resend (https://resend.com)
 * Via API REST, sem SDK.
 *
 * Variáveis de ambiente:
 *   RESEND_API_KEY   -> chave da API (rf_...)
 *   EMAIL_FROM       -> remetente aprovado (ex: "X1 GHOST <produto@x1ghost.com>")
 */
import { EmailProvider } from './base.js';

const RESEND_ENDPOINT = 'https://api.resend.com/emails';

function env(...names) {
  for (const name of names) {
    const value = process.env[name];
    if (value && String(value).trim()) return String(value).trim();
  }
  return '';
}

export class ResendProvider extends EmailProvider {
  constructor() {
    super();
    this.apiKey = env('RESEND_API_KEY');
    this.from = env('EMAIL_FROM') || 'X1 GHOST <onboarding@resend.dev>';
  }

  isConfigured() {
    return Boolean(this.apiKey);
  }

  getConfig() {
    return {
      provider: 'resend',
      hasApiKey: this.isConfigured(),
      from: this.from,
    };
  }

  async send({ to, subject, html, text }) {
    if (!this.isConfigured()) {
      return { sent: false, reason: 'not_configured', provider: 'resend' };
    }

    try {
      const response = await fetch(RESEND_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.from,
          to: [to],
          subject,
          html,
          text,
        }),
      });

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        console.warn(
          '[EmailService][Resend] Falha ao enviar:',
          response.status,
          detail.slice(0, 300)
        );
        return { sent: false, reason: `resend_${response.status}`, provider: 'resend' };
      }

      const data = await response.json().catch(() => ({}));
      console.log(`[EmailService][Resend] E-mail enviado para ${to}`);
      return { sent: true, emailId: data?.id || null, provider: 'resend' };
    } catch (err) {
      console.warn('[EmailService][Resend] Erro inesperado:', err?.message);
      return { sent: false, reason: 'unexpected_error', provider: 'resend' };
    }
  }
}
