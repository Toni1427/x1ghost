import type { PaymentMethodType } from '../types';

export function getPaymentClaimReply(method: PaymentMethodType): string {
  if (method === 'pix_manual') {
    return 'Recebi sua mensagem! Para conferirmos seu Pix com segurança, envie o comprovante pelo botão "Enviar Comprovante" no card de pagamento acima. O responsável vai conferir o pagamento antes de liberar seu acesso.';
  }

  return 'Obrigado por avisar! Não consigo confirmar o pagamento apenas pela mensagem. Se você pagou pelo checkout, aguarde a confirmação do provedor; o status será atualizado aqui quando o sistema receber a confirmação. Se demorar, fale com o responsável pelo atendimento. Não envie dados do cartão, senhas ou códigos de segurança pelo chat.';
}
