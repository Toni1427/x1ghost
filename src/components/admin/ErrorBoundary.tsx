import React, { Component, ErrorInfo, ReactNode } from 'react';

type Props = {
  children: ReactNode;
  fallback?: ReactNode;
};

type State = {
  hasError: boolean;
  errorMessage: string;
};

/**
 * ErrorBoundary para abas do painel admin.
 * Se alguma aba lançar erro durante o render, mostra uma tela de erro amigável
 * em vez de deixar o site inteiro em tela preta.
 */
export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error?.message ?? 'Erro inesperado ao carregar esta aba.',
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[ErrorBoundary] Erro capturado:', error, errorInfo.componentStack);
  }

  render() {
    if (this.state.hasError) {
      const fallback = this.props.fallback ?? (
        <div className="h-full flex flex-col items-center justify-center p-8 text-center bg-black text-slate-300">
          <div className="bg-[#dc2626]/10 border border-[#dc2626]/30 rounded-2xl p-8 max-w-md w-full">
            <div className="w-10 h-10 rounded-full bg-[#dc2626]/20 flex items-center justify-center mx-auto mb-4 text-[#dc2626]">
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.859-3.207l-.309-.767a2 2 0 0 0-1.859-2.224l-2.302-1.535a2 2 0 0 0-2.302 0l-2.302 1.535a2 2 0 0 0-1.859 2.224l-.309.767c-.643 1.54.319 3.207 1.859 3.207z" />
              </svg>
            </div>
            <h2 className="text-xl font-bold text-white mb-2">Ops, esta aba teve um erro</h2>
            <p className="text-sm text-slate-400 mb-6">
              {this.state.errorMessage}
            </p>
            <button
              onClick={() => {
                this.setState({ hasError: false, errorMessage: '' });
              }}
              className="bg-[#00FF00] text-black px-4 py-2 rounded-xl font-bold hover:bg-[#33FF33] transition-colors"
            >
              Tentar novamente
            </button>
          </div>
        </div>
      );
      return <div className="h-full">{fallback}</div>;
    }

    return this.props.children;
  }
}
