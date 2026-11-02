import React from 'react';
import { useClerk } from '@clerk/clerk-react';
import { AlertTriangle, ExternalLink, LogOut, ShieldAlert } from 'lucide-react';

interface SubscriptionBlockedModalProps {
  reason?: string;
  checkoutUrl?: string;
}

export const SubscriptionBlockedModal: React.FC<SubscriptionBlockedModalProps> = ({
  reason = 'Sua assinatura foi cancelada ou o reembolso foi processado pela Kirvano.',
  checkoutUrl = 'https://pay.kirvano.com',
}) => {
  const { signOut } = useClerk();

  const handleSignOut = async () => {
    try {
      await signOut();
      window.location.reload();
    } catch (err) {
      console.error('Error signing out:', err);
      window.location.reload();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-md p-4">
      <div className="w-full max-w-md bg-[#0d0d0d] border border-red-500/50 rounded-2xl p-6 text-center shadow-[0_0_50px_rgba(239,68,68,0.25)] relative overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Glow */}
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-48 h-20 bg-red-500/20 rounded-full blur-2xl pointer-events-none" />

        <div className="w-14 h-14 rounded-2xl bg-red-500/10 border border-red-500/30 flex items-center justify-center mx-auto mb-4 text-red-500 shadow-[0_0_20px_rgba(239,68,68,0.3)]">
          <ShieldAlert className="w-8 h-8" />
        </div>

        <h3 className="text-xl font-black text-white tracking-wide mb-2 flex items-center justify-center gap-2">
          <span>ACESSO BLOQUEADO</span>
        </h3>

        <div className="bg-red-950/30 border border-red-900/50 rounded-xl p-3 mb-4 text-left flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <p className="text-xs text-red-200 leading-relaxed font-medium">
            {reason}
          </p>
        </div>

        <p className="text-xs text-gray-400 mb-6 leading-relaxed">
          Para retomar o acesso ilimitado aos disparos de WhatsApp, inteligência artificial Gemini e áudios neurais, regularize sua assinatura na Kirvano.
        </p>

        <div className="space-y-2.5">
          <a
            href={checkoutUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full py-3 px-4 bg-[#00FF00] hover:bg-[#00dd00] text-black font-extrabold text-xs uppercase tracking-wider rounded-xl transition-all shadow-[0_0_20px_rgba(0,255,0,0.4)] flex items-center justify-center gap-2"
          >
            <ExternalLink className="w-4 h-4" />
            <span>Reativar Assinatura na Kirvano</span>
          </a>

          <button
            onClick={handleSignOut}
            className="w-full py-2.5 px-4 bg-[#161616] hover:bg-[#202020] text-gray-300 hover:text-white font-bold text-xs rounded-xl transition-all border border-[#262626] flex items-center justify-center gap-2"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sair da Conta (Logout)</span>
          </button>
        </div>
      </div>
    </div>
  );
};

