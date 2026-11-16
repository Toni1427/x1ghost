import React, { useState } from 'react';
import { SignIn, SignUp } from '@clerk/clerk-react';
import { dark } from '@clerk/themes';
import { Shield } from 'lucide-react';
import { detectLanguage, AUTH_PAGE_TEXT } from '../../lib/i18n';

interface AuthPageProps {
  onBypassDev?: () => void;
  isKeyMissing?: boolean;
}

export const AuthPage: React.FC<AuthPageProps> = ({ onBypassDev, isKeyMissing }) => {
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const lang = detectLanguage();
  const text = AUTH_PAGE_TEXT[lang] || AUTH_PAGE_TEXT.en;

  return (
    <div className="h-[100dvh] min-h-[100svh] w-full bg-black text-white flex flex-col items-center justify-start p-4 relative overflow-x-hidden overflow-y-auto overscroll-contain select-none">
      {/* Subtle Background Neon Glow */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-[#00FF00]/10 rounded-full blur-[150px] pointer-events-none" />

      {/* Main Minimalist Container */}
      <div className="relative z-10 my-auto w-full max-w-md py-4 flex flex-col items-center text-center">
        {/* Logo in Highlight */}
        <div className="mb-3 transition-transform hover:scale-105 duration-300">
          <img
            src="/logo.png"
            alt="X1 Ghost"
            className="w-16 h-16 sm:w-20 sm:h-20 object-contain drop-shadow-[0_0_25px_rgba(0,255,0,0.6)]"
          />
        </div>

        {/* Title */}
        <h1 className="text-3xl sm:text-4xl font-black tracking-wider flex items-center justify-center gap-1.5 mb-2">
          <span className="text-white">X1</span>
          <span className="text-[#00FF00] drop-shadow-[0_0_15px_rgba(0,255,0,0.8)]">
            Ghost
          </span>
        </h1>

        {/* Dynamic Subtitle */}
        <p className="text-sm sm:text-base text-gray-400 font-medium mb-6">
          {text.subtitle}
        </p>

        {/* Auth Box / Form */}
        {isKeyMissing ? (
          <div className="w-full bg-[#0d0d0d] border border-amber-500/40 rounded-2xl p-6 text-center shadow-[0_0_30px_rgba(245,158,11,0.1)]">
            <div className="w-12 h-12 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mx-auto mb-3 text-amber-400">
              <Shield className="w-6 h-6" />
            </div>
            <h3 className="text-base font-bold text-white mb-2">Chave do Clerk Necessária</h3>
            <p className="text-xs text-gray-400 mb-4 leading-relaxed">
              Configure <code className="bg-black px-1.5 py-0.5 text-amber-300 rounded font-mono">NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY</code> no seu <code className="text-white font-mono">.env</code> e na Vercel para carregar o formulário oficial.
            </p>
            {onBypassDev && (
              <button
                onClick={() => {
                  localStorage.setItem('devPreview', 'true');
                  onBypassDev();
                }}
                className="w-full py-2.5 px-4 bg-[#00FF00] hover:bg-[#00dd00] text-black font-extrabold text-xs uppercase tracking-wider rounded-xl transition-all shadow-[0_0_15px_rgba(0,255,0,0.3)]"
              >
                Continuar em Modo Dev Preview
              </button>
            )}
          </div>
        ) : (
          <div className="w-full flex flex-col items-center">
            {/* Mode switch tabs */}
            <div className="flex bg-[#111111] p-1 rounded-xl border border-[#222] mb-4 w-full">
              <button
                onClick={() => setAuthMode('signin')}
                className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
                  authMode === 'signin'
                    ? 'bg-black text-[#00FF00] border border-[#00FF00]/40 shadow-xs'
                    : 'text-gray-400 hover:text-white'
                }`}
              >
                {text.signInTab}
              </button>
              <button
                onClick={() => setAuthMode('signup')}
                className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
                  authMode === 'signup'
                    ? 'bg-black text-[#00FF00] border border-[#00FF00]/40 shadow-xs'
                    : 'text-gray-400 hover:text-white'
                }`}
              >
                {text.signUpTab}
              </button>
            </div>

            {/* Clerk Form */}
            <div className="w-full flex justify-center">
              {authMode === 'signin' ? (
                <SignIn
                  routing="hash"
                  appearance={{
                    baseTheme: dark,
                    variables: {
                      colorPrimary: '#00FF00',
                      colorBackground: '#0a0a0a',
                      colorText: '#ffffff',
                      colorTextSecondary: '#9ca3af',
                      colorInputBackground: '#121212',
                      colorInputText: '#ffffff',
                      borderRadius: '0.75rem',
                    },
                    elements: {
                      card: 'bg-[#0a0a0a] border border-[#1f241f] shadow-[0_0_30px_rgba(0,0,0,0.8)] w-full',
                      formButtonPrimary: 'bg-[#00FF00] hover:bg-[#00dd00] text-black font-extrabold transition-all',
                      footerActionLink: 'text-[#00FF00] hover:underline',
                    },
                  }}
                />
              ) : (
                <SignUp
                  routing="hash"
                  appearance={{
                    baseTheme: dark,
                    variables: {
                      colorPrimary: '#00FF00',
                      colorBackground: '#0a0a0a',
                      colorText: '#ffffff',
                      colorTextSecondary: '#9ca3af',
                      colorInputBackground: '#121212',
                      colorInputText: '#ffffff',
                      borderRadius: '0.75rem',
                    },
                    elements: {
                      card: 'bg-[#0a0a0a] border border-[#1f241f] shadow-[0_0_30px_rgba(0,0,0,0.8)] w-full',
                      formButtonPrimary: 'bg-[#00FF00] hover:bg-[#00dd00] text-black font-extrabold transition-all',
                      footerActionLink: 'text-[#00FF00] hover:underline',
                    },
                  }}
                />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default AuthPage;
