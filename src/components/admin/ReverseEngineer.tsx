import React, { useState } from 'react';
import { FlowConfig, SupportedLanguage } from '../../types';
import { Sparkles, Globe, ArrowRight, AlertCircle, Loader2, FileText, Cpu } from 'lucide-react';
import { supabase } from '../../lib/supabase';

interface ReverseEngineerProps {
  onImportFlow: (newFlow: FlowConfig) => void;
  activeLanguage: SupportedLanguage;
  userId?: string;
}

export const ReverseEngineer: React.FC<ReverseEngineerProps> = ({
  onImportFlow,
  activeLanguage,
  userId,
}) => {
  const [url, setUrl] = useState('');
  const [rawText, setRawText] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<any | null>(null);

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url && !rawText) {
      setError('Por favor, informe a URL do site ou cole a copy da página.');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      let response = await fetch('/api/engenharia-reversa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: url.trim(),
          rawContent: rawText.trim(),
          targetLanguage: activeLanguage,
          userId,
        }),
      });

      if (!response.ok && response.status === 404) {
        response = await fetch('/api/reverse-engineer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: url.trim(),
            rawContent: rawText.trim(),
            targetLanguage: activeLanguage,
            userId,
          }),
        });
      }

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Erro ao processar engenharia reversa com o Gemini.');
      }

      setResult(data);

      // Save to Supabase funnels & engenharia_reversa tables
      if (userId && data.flow) {
        try {
          await supabase.from('funnels').upsert({
            user_id: userId,
            flow: data.flow,
            analysis: data.analysis,
            updated_at: new Date().toISOString(),
          });
          await supabase.from('engenharia_reversa').upsert({
            user_id: userId,
            url: url || null,
            flow: data.flow,
            analysis: data.analysis,
            created_at: new Date().toISOString(),
          });
        } catch (supabaseErr) {
          console.warn('[ReverseEngineer] Supabase funnels upsert notice:', supabaseErr);
        }
      }
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Falha na conexão com a API do Gemini.');
    } finally {
      setLoading(false);
    }
  };

  const [isApplyingWithTts, setIsApplyingWithTts] = useState(false);
  const [applyStatusText, setApplyStatusText] = useState('');

  const handleApply = async () => {
    if (!result?.flow) return;

    setIsApplyingWithTts(true);
    setApplyStatusText('Gerando áudios dos nós com Voz Kore (Feminina)...');

    try {
      const updatedFlow = JSON.parse(JSON.stringify(result.flow));
      const nodes = updatedFlow.nodes || {};

      for (const nodeId of Object.keys(nodes)) {
        const node = nodes[nodeId];
        if (node && node.type === 'audio') {
          // Preserve previously chosen voice type if present, default to 'kore'
          const voiceType = node.voiceType || node.tipo_voz || 'kore';
          const isMasculine = voiceType === 'masculina';
          const voiceId = isMasculine ? 'Puck' : 'Kore';
          const voiceName = isMasculine ? 'Masculina - Voz Grave Humanizada' : 'Kore - Feminina Humanizada';

          node.voiceType = voiceType;
          node.tipo_voz = voiceType;
          node.voiceId = voiceId;
          node.voiceName = voiceName;

          if (voiceType === 'upload' && (node.uploadedAudioUrl || node.url_audio_upload)) {
            continue; // Keep uploaded audio file
          }

          const textToSpeak = node.content?.pt || node.content?.[activeLanguage] || '';
          if (textToSpeak && textToSpeak.trim()) {
            setApplyStatusText(`Sintetizando áudio [${nodeId}] com ${voiceName}...`);
            try {
              const res = await fetch('/api/tts/generate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  text: textToSpeak.trim(),
                  language: 'pt-BR',
                  nodeId: node.id,
                  voiceId,
                  voiceType,
                  speakingRate: 1.0,
                  pitch: 0,
                }),
              });
              const ttsData = await res.json();
              if (ttsData.audioUrl) {
                node.mediaUrl = ttsData.audioUrl;
                node.mediaUrls = {
                  pt: ttsData.audioUrl,
                  ...(node.mediaUrls || {}),
                };
                node.audioDurationSeconds = ttsData.durationSeconds || node.audioDurationSeconds || 15;
                node.audioDurations = {
                  pt: ttsData.durationSeconds || 15,
                  ...(node.audioDurations || {}),
                };
                node.voiceId = voiceId;
                node.voiceName = voiceName;
                node.voiceType = voiceType;
                node.tipo_voz = voiceType;
                node.languageCode = 'pt-BR';
                node.speakingRate = 1.0;
                node.pitch = 0;
              }
            } catch (ttsErr) {
              console.warn(`[ReverseEngineer] Failed to pre-generate TTS for node ${nodeId}:`, ttsErr);
            }
          }
        }
      }

      onImportFlow(updatedFlow);

      if (userId) {
        try {
          await supabase.from('funnels').upsert({
            user_id: userId,
            flow: updatedFlow,
            analysis: result.analysis,
            updated_at: new Date().toISOString(),
          });
        } catch (saveErr) {
          console.warn('[ReverseEngineer] Failed to persist imported flow:', saveErr);
        }
      }

      alert('🎉 Funil importado com sucesso! Áudios configurados e prontos para ouvir no Simulador WhatsApp.');
    } catch (err: any) {
      console.error(err);
      onImportFlow(result.flow);
    } finally {
      setIsApplyingWithTts(false);
      setApplyStatusText('');
    }
  };

  return (
    <div className="h-full bg-black text-slate-100 p-4 md:p-8 overflow-y-auto custom-scrollbar">
      <div className="max-w-4xl mx-auto space-y-6">
        <div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#00FF00]/10 border border-[#00FF00]/40 text-[#00FF00] text-xs font-black uppercase tracking-wider mb-2.5">
            <Cpu className="w-3.5 h-3.5" /> X1 GHOST • AI REVERSE ENGINE
          </div>
          <h2 className="text-2xl font-black text-white flex items-center gap-2">
            Engenharia Reversa de Funis & VSLs
          </h2>
          <p className="text-xs sm:text-sm text-gray-400 mt-1 max-w-2xl leading-relaxed">
            Copie a URL de qualquer concorrente ou cole a copy de uma página de vendas. A inteligência
            do <strong className="text-white">X1 GHOST</strong> decodifica a promessa, quebra as objeções
            e gera uma esteira completa para WhatsApp em 3 idiomas (<strong className="text-[#00FF00]">PT, EN, ES</strong>).
          </p>
        </div>

        {/* Input Form */}
        <form onSubmit={handleAnalyze} className="bg-[#0c0c0c] border border-[#1a1a1a] rounded-2xl p-5 space-y-4 shadow-xl">
          <div>
            <label className="block text-xs font-bold text-gray-300 mb-1 flex items-center gap-1.5">
              <Globe className="w-4 h-4 text-[#00FF00]" /> URL da Página de Vendas ou Site Concorrente
            </label>
            <input
              type="url"
              placeholder="Ex: https://www.paginaconcorrente.com ou https://www.exemplo-de-funil.com"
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
              placeholder="Cole aqui textos da página de vendas, depoimentos, promessas ou benefícios..."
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
                  <span>Decodificando com Gemini...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>Executar Engenharia Reversa</span>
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
                  Decodificação Concluída
                </span>
                <h3 className="text-lg font-black text-white mt-0.5">
                  {result.analysis?.productName || 'Funil Engenheirado'}
                </h3>
              </div>
              <button
                onClick={handleApply}
                disabled={isApplyingWithTts}
                className="bg-[#00FF00] hover:bg-[#1aff1a] active:scale-[0.98] text-black font-black py-2.5 px-4 rounded-xl shadow-neon transition-all flex items-center gap-2 text-xs uppercase tracking-wider disabled:opacity-60"
              >
                {isApplyingWithTts ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{applyStatusText || 'Gerando Áudios Kore...'}</span>
                  </>
                ) : (
                  <>
                    <span>Importar Funil para o Chat</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>

            {/* Extracted Insights Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <div className="bg-black border border-[#222] p-3.5 rounded-xl">
                <span className="text-[10px] font-black text-gray-400 uppercase tracking-wider block mb-1">
                  Promessa / Headline Principal
                </span>
                <p className="text-xs text-gray-200 font-medium leading-relaxed">
                  "{result.analysis?.headline}"
                </p>
              </div>

              <div className="bg-black border border-[#222] p-3.5 rounded-xl">
                <span className="text-[10px] font-black text-gray-400 uppercase tracking-wider block mb-1">
                  Principal Dor / Desejo do Público
                </span>
                <p className="text-xs text-gray-200 font-medium leading-relaxed">
                  {result.analysis?.mainPainPoint}
                </p>
              </div>

              <div className="bg-black border border-[#222] p-3.5 rounded-xl">
                <span className="text-[10px] font-black text-gray-400 uppercase tracking-wider block mb-1">
                  Público-Alvo Mapeado
                </span>
                <p className="text-xs text-gray-200 font-medium leading-relaxed">
                  {result.analysis?.targetAudience}
                </p>
              </div>

              <div className="bg-black border border-[#222] p-3.5 rounded-xl">
                <span className="text-[10px] font-black text-gray-400 uppercase tracking-wider block mb-1">
                  Oferta & Preço Estimado
                </span>
                <p className="text-xs text-[#00FF00] font-black leading-relaxed">
                  {result.analysis?.estimatedPrice} (Kirvano Checkout)
                </p>
              </div>
            </div>

            {/* Generated Steps Preview */}
            <div>
              <h4 className="text-xs font-black text-gray-300 uppercase tracking-wider mb-2.5">
                Estrutura Gerada ({Object.keys(result.flow?.nodes || {}).length} Etapas)
              </h4>
              <div className="space-y-2">
                {Object.values(result.flow?.nodes || {}).map((node: any, idx) => (
                  <div
                    key={node.id}
                    className="p-3 bg-black border border-[#1f241f] rounded-xl flex items-start gap-3"
                  >
                    <span className="px-2 py-0.5 bg-[#121212] text-[#00FF00] border border-[#00FF00]/30 text-[10px] font-black rounded">
                      #{idx + 1} {node.type.toUpperCase()}
                    </span>
                    <p className="text-xs text-gray-300 flex-1 leading-relaxed">
                      {node.content?.[activeLanguage] || node.content?.pt}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
