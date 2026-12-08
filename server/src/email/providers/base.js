/**
 * Interface base para provedores de e-mail de entrega.
 *
 * Qualquer novo provedor (Resend, SES, Brevo, etc.) deve estender esta classe
 * e implementar os métodos: isConfigured(), getConfig() e send().
 */
export class EmailProvider {
  constructor() {}

  /** Retorna true se o provedor está configurado e pronto para enviar. */
  isConfigured() {
    return false;
  }

  /** Retorna dados de configuração (para logs / healthcheck). Não expor segredos. */
  getConfig() {
    return {};
  }

  /**
   * Envia um e-mail.
   * @param {object} params
   * @param {string} params.to - destinatário
   * @param {string} params.subject - assunto
   * @param {string} params.html - corpo HTML
   * @param {string} params.text - corpo texto simples
   * @returns {Promise<{sent: boolean, reason?: string, emailId?: string}>}
   */
  async send({ to, subject, html, text }) {
    throw new Error('send() not implemented');
  }
}
