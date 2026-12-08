/**
 * Provedor de e-mail: Brevo (https://www.brevo.com)
 * Via API SMTP/Transactional REST.
 *
 * Variáveis de ambiente:
 *   BREVO_API_KEY    -> chave da API Brevo
 *   BREVO_FROM_EMAIL -> e-mail remetente verificado no Brevo
 *   BREVO_FROM_NAME  -> nome do remetente (opcional, padrão "X1 GHOST")
 */
import { EmailProvider } from './base.js';

const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';

function env(...names) {
  for (const name of names) {
    const value = process.env[name];
    if (value && String(value).trim()) return String(value).trim();
  }
  return '';
}

export class BrevoProvider extends EmailProvider {
  constructor() {
    super();
    this.apiKey = env('BREVO_API_KEY');
    this.fromEmail = env('BREVO_FROM_EMAIL') || 'nao-responda@seudominio.com';
    this.fromName = env('BREVO_FROM_NAME') || 'X1 GHOST';
  }

  isConfigured() {
    return Boolean(this.apiKey && this.fromEmail);
  }

  getConfig() {
    return {
      provider: 'brevo',
      hasApiKey: this.isConfigured(),
      from: `${this.fromName} <${this.fromEmail}>`,
    };
  }

  async send({ to, subject, html, text }) {
    if (!this.isConfigured()) {
      return { sent: false, reason: 'not_configured', provider: 'brevo' };
    }

    try {
      const response = await fetch(BREVO_ENDPOINT, {
        method: 'POST',
        headers: {
          'api-key': this.apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          sender: { name: this.fromName, email: this.fromEmail },
          to: [{ email: to }],
          subject,
          htmlContent: html,
          textContent: text,
        }),
      });

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        console.warn(
          '[EmailService][Brevo] Falha ao enviar:',
          response.status,
          detail.slice(0, 300)
        );
        return { sent: false, reason: `brevo_${response.status}`, provider: 'brevo' };
      }

      const data = await response.json().catch(() => ({}));
      console.log(`[EmailService][Brevo] E-mail enviado para ${to}`);
      return { sent: true, emailId: data?.messageId || null, provider: 'brevo' };
    } catch (err) {
      console.warn('[EmailService][Brevo] Erro inesperado:', err?.message);
      return { sent: false, reason: 'unexpected_error', provider: 'brevo' };
    }
  }
}
