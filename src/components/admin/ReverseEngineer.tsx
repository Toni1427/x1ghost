import React, { useState } from 'react';
import { SupportedLanguage } from '../../types';
import { Sparkles, Globe, ArrowRight, AlertCircle, Loader2, FileText, Cpu, Copy, Check, Brain, Zap } from 'lucide-react';
import { supabase } from '../../lib/supabase';

interface AgentConfig {
  product_name: string;
  checkout_link: string;
  product_price: string;
  attendant_name: string;
  deliverable_file_url?: string;
  deliverable_file_name?: string;
}

interface ReverseEngineerResult {
  systemPrompt: string;
  productConfig: AgentConfig;
  analysis: {
    originalHeadline: string;
    adaptedHeadline: string;
    targetAudience: string;
    mainPainPoint: string;
    keyObjections: string[];
    frameworkUsed: string;
    estimatedPrice: string;
  };
  scrapeInfo?: any;
}

interface ReverseEngineerProps {
  onUpdateAgentConfig: (config: AgentConfig, systemPrompt: string) => void;
  activeLanguage: SupportedLanguage;
  userId?: string;
}

export const ReverseEngineer: React.FC<ReverseEngineerProps> = ({
  onUpdateAgentConfig,
  activeLanguage,
  userId,
}) => {
  const [url, setUrl] = useState('');
  const [rawText, setRawText] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReverseEngineerResult | null>(null);
  const [copied, setCopied] = useState(false);
  const [applying, setApplying] = useState(false);

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url && !rawText) {
      setError('Por favor, informe a URL do site ou cole a copy da página.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const response = await fetch('/api/reverse-engineer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: url.trim(),
          rawContent: rawText.trim(),
          targetLanguage: activeLanguage,
          userId,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        if (data.code === 'SSRF_BLOCKED') {
          throw new Error('URL bloqueada por segurança: não é possível acessar endereços internos ou locais (proteção SSRF).');
        }
        if (data.code === 'FETCH_TIMEOUT') {
          throw new Error('O site demorou demais para responder. Tente novamente ou cole o texto da página.');
        }
        if (data.code === 'INSUFFICIENT_CONTENT') {
          throw new Error(data.error || 'A página não teve conteúdo suficiente para análise.');
        }
        if (data.code === 'FETCH_FAILED') {
          throw new Error(data.error || 'Não foi possível acessar a URL informada. Cole o conteúdo da página diretamente e tente novamente.');
        }
        if (data.code === 'JSON_PARSE_ERROR') {
          // Erro amigável quando o Gemini retorna JSON malformado
          const suggestion = data.suggestion || 'Tente novamente ou cole o conteúdo da página manualmente.';
          throw new Error(`${data.error} ${suggestion}`);
        }
        throw new Error(data.error || 'Erro ao processar engenharia reversa com o Gemini.');
      }

      setResult(data);
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Falha na conexão com a API do Gemini.');
    } finally {
      setLoading(false);
    }
  };

  const handleCopyPrompt = async () => {
    if (!result?.systemPrompt) return;
    await navigator.clipboard.writeText(result.systemPrompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleApplyAgent = async () => {
    if (!result?.systemPrompt || !result?.productConfig) return;

    setApplying(true);
    try {
      onUpdateAgentConfig(result.productConfig, result.systemPrompt);

      // Persiste no Supabase (agent_configs)
      if (userId) {
        try {
          await supabase.from('agent_configs').upsert({
            user_id: userId,
            active_config: result.productConfig,
            autonomous_prompt: result.systemPrompt,
            mode: 'autonomous',
            updated_at: new Date().toISOString(),
          });
          await supabase.from('engenharia_reversa').upsert({
            user_id: userId,
            url: url || null,
            system_prompt: result.systemPrompt,
            product_config: result.productConfig,
            analysis: result.analysis,
            created_at: new Date().toISOString(),
          });
        } catch (supabaseErr) {
          console.warn('[ReverseEngineer] Supabase agent_configs upsert notice:', supabaseErr);
        }
      }

      alert('🎉 Agente Autônomo configurado! O System Prompt foi aplicado. Teste no Simulador WhatsApp.');
    } catch (err: any) {
      console.error(err);
      alert('Erro ao aplicar configuração do agente.');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="h-full bg-black text-slate-100 p-4 md:p-8 overflow-y-auto custom-scrollbar">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#00FF00]/10 border border-[#00FF00]/40 text-[#00FF00] text-xs font-black uppercase tracking-wider mb-2.5">
            <Cpu className="w-3.5 h-3.5" /> X1 GHOST • GHOST INTEL
          </div>
          <h2 className="text-2xl font-black text-white flex items-center gap-2">
            <Brain className="w-5 h-5 text-[#00FF00]" /> Espião X1 Ghost → Funil Imbatível
          </h2>
          <p className="text-xs sm:text-sm text-gray-400 mt-1 max-w-2xl leading-relaxed">
            Cole o link do concorrente. Nossa IA espia a estrutura, os gatilhos e a copy e cria na hora um System Prompt de alta conversão para sua IA vendedora.
          </p>
        </div>

        {/* Input Form */}
        <form onSubmit={handleAnalyze} className="bg-[#0c0c0c] border border-[#1a1a1a] rounded-2xl p-5 space-y-4 shadow-xl">
          <div>
            <label className="block text-xs font-bold text-gray-300 mb-1 flex items-center gap-1.5">
              <Globe className="w-4 h-4 text-[#00FF00]" /> URL da Página de Vendas / VSL / Anúncio Concorrente
            </label>
            <input
              type="url"
              placeholder="Ex: https://www.concorrente.com/pagina-vendas ou https://vsl.exemplo.com"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-black border border-[#222] rounded-xl text-sm text-white focus:outline-none focus:border-[#00FF00] font-mono transition-all"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-gray-300 mb-1 flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-emerald-400" /> Ou Cole o Conteúdo / Copy / Script da VSL (Opcional)
            </label>
            <textarea
              rows={4}
              placeholder="Cole aqui textos da página de vendas, depoimentos, promessas, benefícios, garantias..."
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              className="w-full px-3.5 py-2.5 bg-black border border-[#222] rounded-xl text-xs text-white focus:outline-none focus:border-[#00FF00] leading-relaxed font-sans transition-all"
            />
          </div>

          {error && (
            <div className="p-3 bg-rose-950/40 border border-rose-800 rounded-xl text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={loading}
              className="bg-[#00FF00] hover:bg-[#1aff1a] active:scale-[0.98] text-black font-black py-3 px-6 rounded-xl shadow-[0_0_15px_rgba(0,255,0,0.4)] transition-all flex items-center gap-2 text-sm disabled:opacity-60 disabled:pointer-events-none uppercase tracking-wider"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Decodificando com Gemini 1.5 Flash...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>Modelar e Criar Meu Funil Imbatível</span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* Results Display */}
        {result && (
          <div className="bg-[#0c0c0c] border border-[#00FF00]/40 rounded-2xl p-5 md:p-6 space-y-5 shadow-[0_0_20px_rgba(0,255,0,0.15)] animate-bubble">
            <div className="flex items-center justify-between border-b border-[#222] pb-4">
              <div>
                <span className="text-[10px] font-black text-[#00FF00] uppercase tracking-widest block">
                  System Prompt Gerado
                </span>
                <h3 className="text-lg font-black text-white mt-0.5">
                  {result.productConfig.product_name || 'IA Vendedora Autônoma'}
                </h3>
              </div>
            </div>

            {/* Analysis Insights */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
              <div className="bg-black border border-[#222] p-3.5 rounded-xl">
                <span className="text-[10px] font-black text-gray-400 uppercase tracking-wider block mb-1">
                  Headline Original → Adaptada
                </span>
                <p className="text-xs text-gray-200 font-medium leading-relaxed">
                  "{result.analysis.adaptedHeadline || result.analysis.originalHeadline}"
                </p>
              </div>

              <div className="bg-black border border-[#222] p-3.5 rounded-xl">
                <span className="text-[10px] font-black text-gray-400 uppercase tracking-wider block mb-1">
                  Principal Dor / Desejo
                </span>
                <p className="text-xs text-gray-200 font-medium leading-relaxed">
                  {result.analysis.mainPainPoint}
                </p>
              </div>

              <div className="bg-black border border-[#222] p-3.5 rounded-xl">
                <span className="text-[10px] font-black text-gray-400 uppercase tracking-wider block mb-1">
                  Público-Alvo
                </span>
                <p className="text-xs text-gray-200 font-medium leading-relaxed">
                  {result.analysis.targetAudience}
                </p>
              </div>

              <div className="bg-black border border-[#222] p-3.5 rounded-xl">
                <span className="text-[10px] font-black text-gray-400 uppercase tracking-wider block mb-1">
                  Preço Estimado
                </span>
                <p className="text-xs text-[#00FF00] font-black leading-relaxed">
                  {result.analysis.estimatedPrice}
                </p>
              </div>
            </div>

            {/* Objections */}
            {result.analysis.keyObjections && result.analysis.keyObjections.length > 0 && (
              <div className="bg-black border border-[#222] rounded-xl p-4">
                <h4 className="text-xs font-black text-gray-300 uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-yellow-400" /> Objeções Mapeadas & Contra-argumentos
                </h4>
                <div className="space-y-2">
                  {result.analysis.keyObjections.map((obj, i) => (
                    <div key={i} className="text-xs text-gray-300 bg-[#121212] p-2.5 rounded-lg border border-[#1f241f]">
                      <span className="text-[#00FF00] font-bold">{i + 1}.</span> {obj}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* System Prompt Preview */}
            <div className="bg-black border border-[#222] rounded-xl p-4">
              <div className="flex items-center justify-between mb-3">
                <h4 className="text-xs font-black text-gray-300 uppercase tracking-wider flex items-center gap-1.5">
                  <Brain className="w-3.5 h-3.5 text-[#00FF00]" /> System Prompt da IA Vendedora (Copie e Ajuste se Quiser)
                </h4>
                <button
                  onClick={handleCopyPrompt}
                  className="px-3 py-1.5 bg-[#1a1a1a] border border-[#222] rounded-lg text-xs font-bold text-gray-300 hover:border-[#00FF00] hover:text-[#00FF00] transition-all flex items-center gap-1.5"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#00FF00]" />
                      <span>Copiado!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copiar Prompt</span>
                    </>
                  )}
                </button>
              </div>
              <div className="bg-[#0a0a0a] border border-[#1a1a1a] rounded-lg p-3.5 max-h-64 overflow-y-auto custom-scrollbar">
                <pre className="text-[10px] text-gray-300 font-mono leading-relaxed whitespace-pre-wrap break-words">
                  {result.systemPrompt}
                </pre>
              </div>
            </div>

            {/* Agent Config Preview */}
            <div className="bg-black border border-[#00FF00]/30 rounded-xl p-4">
              <h4 className="text-xs font-black text-gray-300 uppercase tracking-wider mb-3 flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-[#00FF00]" /> Configuração do Agente Autônomo (Será Aplicada)
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="bg-[#121212] border border-[#1f241f] p-3 rounded-lg">
                  <span className="text-[10px] font-black text-gray-400 uppercase tracking-wider block mb-1">Nome da Atendente</span>
                  <p className="text-xs text-white font-medium">{result.productConfig.attendant_name}</p>
                </div>
                <div className="bg-[#121212] border border-[#1f241f] p-3 rounded-lg">
                  <span className="text-[10px] font-black text-gray-400 uppercase tracking-wider block mb-1">Produto</span>
                  <p className="text-xs text-white font-medium">{result.productConfig.product_name}</p>
                </div>
                <div className="bg-[#121212] border border-[#1f241f] p-3 rounded-lg">
                  <span className="text-[10px] font-black text-gray-400 uppercase tracking-wider block mb-1">Preço</span>
                  <p className="text-xs text-[#00FF00] font-black">{result.productConfig.product_price}</p>
                </div>
                <div className="bg-[#121212] border border-[#1f241f] p-3 rounded-lg">
                  <span className="text-[10px] font-black text-gray-400 uppercase tracking-wider block mb-1">Checkout Link</span>
                  <p className="text-xs text-gray-300 font-mono truncate">{result.productConfig.checkout_link}</p>
                </div>
              </div>
            </div>

            {/* Apply Button */}
            <div className="flex justify-center pt-2">
              <button
                onClick={handleApplyAgent}
                disabled={applying}
                className="bg-[#00FF00] hover:bg-[#1aff1a] active:scale-[0.98] text-black font-black py-3 px-8 rounded-xl shadow-[0_0_20px_rgba(0,255,0,0.5)] transition-all flex items-center gap-2 text-sm disabled:opacity-60 disabled:pointer-events-none uppercase tracking-wider"
              >
                {applying ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Aplicando Agente Autônomo...</span>
                  </>
                ) : (
                  <>
                    <Zap className="w-4 h-4" />
                    <span>Ativar como IA Vendedora Autônoma</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default ReverseEngineer;