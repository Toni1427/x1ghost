/**
 * Provedor de e-mail: Amazon SES (https://aws.amazon.com/ses/)
 *
 * Estrutura pronta para troca. Para ativar o envio real pelo SES via HTTP
 * é necessário assinatura AWS SigV4; recomenda-se instalar
 *   npm install @aws-sdk/client-ses
 * e adaptar este provedor para usar SendEmailCommand.
 *
 * Variáveis de ambiente:
 *   AWS_ACCESS_KEY_ID     -> chave de acesso AWS
 *   AWS_SECRET_ACCESS_KEY -> chave secreta AWS
 *   AWS_REGION            -> região (padrão us-east-1)
 *   AWS_SES_FROM_EMAIL    -> e-mail remetente verificado no SES
 */
import { EmailProvider } from './base.js';

export class SesProvider extends EmailProvider {
  constructor() {
    super();
    this.accessKeyId = process.env.AWS_ACCESS_KEY_ID;
    this.secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
    this.region = process.env.AWS_REGION || 'us-east-1';
    this.from = process.env.AWS_SES_FROM_EMAIL || 'X1 GHOST <nao-responda@seudominio.com>';
  }

  isConfigured() {
    return Boolean(this.accessKeyId && this.secretAccessKey && this.from);
  }

  getConfig() {
    return {
      provider: 'ses',
      hasCredentials: this.isConfigured(),
      from: this.from,
      region: this.region,
      note:
        'SDK AWS não integrado. Para enviar de verdade, instale @aws-sdk/client-ses e implemente SendEmailCommand aqui.',
    };
  }

  async send({ to, subject, html, text }) {
    if (!this.isConfigured()) {
      return { sent: false, reason: 'not_configured', provider: 'ses' };
    }

    // Placeholder: provedor selecionado, mas integração real com AWS SES ainda não codificada.
    console.warn(
      '[EmailService][SES] Provedor SES selecionado, mas envio real não implementado. ' +
        'Instale @aws-sdk/client-ses e adapte este arquivo.'
    );
    return { sent: false, reason: 'ses_not_implemented', provider: 'ses' };
  }
}
