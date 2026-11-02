import React, { useEffect } from 'react';
import { CheckCircle, Sparkles, ArrowRight, ShieldCheck } from 'lucide-react';
import { SupportedLanguage } from '../../types';
import { UI_TEXT } from '../../lib/i18n';
import { trackEvent } from '../../lib/tracking';

interface PaymentSuccessModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: SupportedLanguage;
  accessUrl?: string;
}

export const PaymentSuccessModal: React.FC<PaymentSuccessModalProps> = ({
  isOpen,
  onClose,
  language,
  accessUrl = '#',
}) => {
  const t = UI_TEXT[language] || UI_TEXT.pt;

  useEffect(() => {
    if (isOpen) {
      // Fire Purchase conversion event
      trackEvent('Purchase', {
        currency: language === 'pt' ? 'BRL' : 'USD',
        value: language === 'pt' ? 47.0 : 27.0,
      });
    }
  }, [isOpen, language]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-bubble">
      <div className="bg-white rounded-3xl shadow-2xl max-w-sm w-full p-6 text-center border border-emerald-100 flex flex-col items-center">
        {/* Animated Check Icon */}
        <div className="w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center text-emerald-600 mb-4 animate-bounce">
          <CheckCircle className="w-10 h-10" />
        </div>

        <h3 className="text-xl font-black text-gray-900 mb-2 leading-tight">
          {t.paymentApprovedTitle}
        </h3>

        <p className="text-xs text-gray-600 mb-5 leading-relaxed">
          {t.paymentApprovedMsg}
        </p>

        {/* Access Button */}
        <a
          href={accessUrl}
          className="w-full bg-[#00a884] hover:bg-[#008f6f] active:scale-[0.98] text-white font-bold py-3.5 px-4 rounded-xl shadow-lg transition-all flex items-center justify-center gap-2 text-sm uppercase tracking-wider mb-3 group"
        >
          <span>{t.accessCourseNow}</span>
          <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
        </a>

        <div className="flex items-center justify-center gap-1.5 text-[11px] text-gray-400">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          <span>Acesso liberado e garantido</span>
        </div>
      </div>
    </div>
  );
};

