import React, { useState } from 'react';
import { X, ShieldCheck, Lock, CreditCard, QrCode, ArrowRight } from 'lucide-react';
import { SupportedLanguage, UtmParams } from '../../types';
import { UI_TEXT } from '../../lib/i18n';
import { buildCheckoutUrl } from '../../lib/checkout';

declare global {
  interface Window {
    /** Trava a abertura do checkout externo enquanto o navegador processa o clique. */
    __x1ExternalCheckoutOpened?: boolean;
  }
}

interface CheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  checkoutUrl: string;
  language: SupportedLanguage;
  utms: UtmParams;
  orderId?: string;
  provider?: string;
}

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
  isOpen,
  onClose,
  checkoutUrl,
  language,
  utms,
  orderId,
  provider,
}) => {
  const t = UI_TEXT[language] || UI_TEXT.pt;

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [step, setStep] = useState<'details' | 'iframe'>('details');

  // Modo link externo: não mostra modal de dados, abre diretamente o link Kiwify
  const isExternalLink = checkoutUrl && provider !== 'integrated';

  if (!isOpen) return null;

  // Se for link externo, abrir diretamente e fechar o modal
  if (isExternalLink) {
    const finalUrl = buildCheckoutUrl(checkoutUrl, { name, email, phone, orderId }, utms, language, provider);
    // Usar setTimeout para permitir que o React termine o render antes de abrir
    if (typeof window !== 'undefined' && !window.__x1ExternalCheckoutOpened) {
      window.__x1ExternalCheckoutOpened = true;
      setTimeout(() => {
        window.open(finalUrl, '_blank');
        window.__x1ExternalCheckoutOpened = false;
        onClose();
      }, 0);
    }
    return null;
  }

  const finalUrl = buildCheckoutUrl(checkoutUrl, { name, email, phone, orderId }, utms, language, provider);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return;

    // Open checkout in iframe or new focused tab
    window.open(finalUrl, '_blank');
    setStep('iframe');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-bubble">
      <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full overflow-hidden border border-gray-100 flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="bg-[#202c33] text-white px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-[#00a884] flex items-center justify-center">
              <Lock className="w-4 h-4 text-white" />
            </div>
            <div>
              <h3 className="font-semibold text-sm leading-tight">Pagamento Seguro</h3>
              <p className="text-[11px] text-[#aebac1] flex items-center gap-1">
                <ShieldCheck className="w-3 h-3 text-[#00a884]" /> Criptografia SSL 256-bit
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-white p-1 rounded-full transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-5 overflow-y-auto custom-scrollbar flex-1">
          {step === 'details' ? (
            <form onSubmit={handleSubmit} className="space-y-3.5">
              <p className="text-xs text-gray-600 font-medium leading-relaxed">
                Preencha seus dados para vincular o acesso imediato ao seu e-mail:
              </p>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Seu Nome Completo
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ex: João da Silva"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm text-gray-900 bg-white placeholder-gray-500 rounded-lg border border-gray-300 focus:outline-none focus:border-[#00a884] focus:ring-1 focus:ring-[#00a884] focus:text-gray-900 transition-all font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Seu Melhor E-mail (Para receber o acesso)
                </label>
                <input
                  type="email"
                  required
                  placeholder="seuemail@exemplo.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm text-gray-900 bg-white placeholder-gray-500 rounded-lg border border-gray-300 focus:outline-none focus:border-[#00a884] focus:ring-1 focus:ring-[#00a884] focus:text-gray-900 transition-all font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  WhatsApp com DDD
                </label>
                <input
                  type="tel"
                  placeholder="(11) 99999-9999"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm text-gray-900 bg-white placeholder-gray-500 rounded-lg border border-gray-300 focus:outline-none focus:border-[#00a884] focus:ring-1 focus:ring-[#00a884] focus:text-gray-900 transition-all font-medium"
                />
              </div>

              {/* Payment methods badges */}
              <div className="flex items-center justify-center gap-3 pt-1 text-gray-500 text-xs font-medium">
                <span className="flex items-center gap-1">
                  <QrCode className="w-3.5 h-3.5 text-[#00a884]" /> PIX Instantâneo
                </span>
                <span>•</span>
                <span className="flex items-center gap-1">
                  <CreditCard className="w-3.5 h-3.5 text-blue-600" /> Cartão de crédito
                </span>
              </div>

              {/* Proceed CTA */}
              <button
                type="submit"
                className="w-full bg-[#00a884] hover:bg-[#008f6f] active:scale-[0.98] text-white font-bold py-3.5 px-4 rounded-xl shadow-lg transition-all flex items-center justify-center gap-2 text-sm uppercase tracking-wide mt-2"
              >
                <span>Ir para Pagamento</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          ) : (
            <div className="text-center py-4 space-y-4">
              <div className="w-14 h-14 bg-amber-100 rounded-full flex items-center justify-center mx-auto text-amber-600 animate-pulse">
                <QrCode className="w-8 h-8" />
              </div>
              <h4 className="font-bold text-gray-800 text-base">
                Aguardando Confirmação do Pagamento...
              </h4>
              <p className="text-xs text-gray-500 max-w-xs mx-auto leading-relaxed">
                A página de pagamento foi aberta. Depois de pagar, volte ao chat e atualize o status.
                O acesso só será liberado após a confirmação segura do servidor.
              </p>

            </div>
          )}
        </div>

        {/* Footer */}
        <div className="bg-gray-50 px-4 py-2.5 border-t border-gray-100 flex items-center justify-between text-[11px] text-gray-500">
          <span>{t.guaranteeNotice}</span>
          <span className="font-semibold text-gray-700">X1 Ghost Payments</span>
        </div>
      </div>
    </div>
  );
};
