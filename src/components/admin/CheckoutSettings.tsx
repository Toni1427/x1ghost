import React, { useState, useEffect, useRef } from 'react';
import { FlowConfig } from '../../types';
import { BarChart2, ShieldCheck, Save, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react';
import { supabase } from '../../lib/supabase';

interface CheckoutSettingsProps {
  flow: FlowConfig;
  onUpdateFlow: (updated: FlowConfig) => void;
  userId?: string;
  embedded?: boolean;
}

export const CheckoutSettings: React.FC<CheckoutSettingsProps> = ({
  flow,
  onUpdateFlow,
  userId,
  embedded = false,
}) => {
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [settingsSavedMessage, setSettingsSavedMessage] = useState<string | null>(null);
  // CORREÇÃO (10/12/2026): erro de pixels em estado próprio, exibido em
  // VERMELHO. Antes, o erro caía no mesmo `settingsSavedMessage` de sucesso
  // (verde, com ícone de check) e parecia que tinha dado certo.
  // Também distingue "tabela não existe" de "sem permissão", que pedem
  // ações diferentes no Supabase.
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const describePixelLoadError = (message: string): string => {
    if (/PGRST205|relation .* does not exist|tabela .* não existe/i.test(message)) {
      return 'Tabela "settings" não existe no Supabase. Rode o SQL docs/sql/settings.sql no projeto correto (SQL Editor → Run).';
    }
    if (/permission denied|42501/i.test(message)) {
      return 'Sem permissão para ler a tabela "settings" (RLS). Rode o SQL docs/sql/settings.sql no projeto correto para criar a política settings_anon_all.';
    }
    return `Erro ao carregar pixels: ${message}`;
  };
  const editedPixelFields = useRef(new Set<'metaPixelId' | 'tiktokPixelId'>());
  const editedPixelValues = useRef<{ metaPixelId?: string; tiktokPixelId?: string }>({});
  const latestFlow = useRef(flow);
  latestFlow.current = flow;

  // Load existing tracking settings on mount from Supabase
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    const loadTrackingSettings = async () => {
      try {
        const { data, error } = await supabase
          .from('settings')
          .select('*')
          .eq('user_id', userId)
          .maybeSingle();
        if (cancelled) return;
        if (error) {
          setSettingsError(describePixelLoadError(error.message));
          return;
        }
        if (data) {
          const currentFlow = latestFlow.current;
          onUpdateFlow({
            ...currentFlow,
            metaPixelId: editedPixelFields.current.has('metaPixelId')
              ? editedPixelValues.current.metaPixelId ?? currentFlow.metaPixelId
              : data.meta_pixel_id ?? currentFlow.metaPixelId,
            tiktokPixelId: editedPixelFields.current.has('tiktokPixelId')
              ? editedPixelValues.current.tiktokPixelId ?? currentFlow.tiktokPixelId
              : data.tiktok_pixel_id ?? currentFlow.tiktokPixelId,
          });
        }
      } catch (error) {
        if (cancelled) return;
        console.error('Erro ao carregar pixels:', error);
        setSettingsError('Erro ao carregar pixels salvos.');
      }
    };
    void loadTrackingSettings();
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const handleSaveTracking = async () => {
    setIsSavingSettings(true);
    setSettingsSavedMessage(null);
    setSettingsError(null);
    try {
      if (!userId) throw new Error('Faça login para salvar os pixels.');

      const { error } = await supabase.from('settings').upsert({
        user_id: userId,
        meta_pixel_id: flow.metaPixelId || null,
        tiktok_pixel_id: flow.tiktokPixelId || null,
        updated_at: new Date().toISOString(),
      });
      if (error) throw error;

      setSettingsSavedMessage('IDs de pixel salvos.');
      setTimeout(() => setSettingsSavedMessage(null), 3000);
    } catch (err) {
      console.error('Erro ao salvar settings:', err);
      setSettingsError(
        err instanceof Error ? describePixelLoadError(err.message) : 'Erro ao salvar os pixels no Supabase.'
      );
    } finally {
      setIsSavingSettings(false);
    }
  };

  return (
    <div className={embedded ? 'space-y-4' : 'h-full overflow-y-auto bg-black p-4 text-slate-100 custom-scrollbar md:p-8'}>
      <div className={embedded ? 'space-y-4' : 'mx-auto max-w-3xl space-y-6'}>
        {!embedded && (
        <div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#00FF00]/10 border border-[#00FF00]/40 text-[#00FF00] text-xs font-black uppercase tracking-wider mb-2.5">
            <ShieldCheck className="w-3.5 h-3.5" /> X1 GHOST • CHECKOUT & PIXELS
          </div>
          <h2 className="text-2xl font-black text-white flex items-center gap-2">
            Pixels e Rastreamento
          </h2>
          <p className="text-xs sm:text-sm text-gray-400 mt-1">
            Gerencie checkout, pagamentos, entrega e rastreamento dos anúncios nesta área.
          </p>
        </div>
        )}

        {/* Pixels and Tracking */}
        <div className="bg-[#0c0c0c] border border-[#1a1a1a] rounded-2xl p-5 space-y-4 shadow-xl">
          <div className="flex items-center gap-2 text-sm font-bold text-blue-400">
            <BarChart2 className="w-4 h-4" />
            <span>{embedded ? 'Pixels e Rastreamento' : 'Rastreamento de Tráfego Pago (Pixels)'}</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-gray-300 mb-1">
                Meta Pixel ID (Facebook Ads)
              </label>
              <input
                type="text"
                placeholder="Ex: 123456789012345"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                value={flow.metaPixelId || ''}
                onChange={(e) => {
                  editedPixelFields.current.add('metaPixelId');
                  editedPixelValues.current.metaPixelId = e.target.value;
                  latestFlow.current = { ...latestFlow.current, metaPixelId: e.target.value };
                  onUpdateFlow(latestFlow.current);
                }}
                className="w-full px-3.5 py-2.5 bg-black border border-[#222] rounded-xl text-xs text-white focus:outline-none focus:border-[#00FF00] font-mono transition-colors"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-300 mb-1">
                TikTok Pixel ID
              </label>
              <input
                type="text"
                placeholder="Ex: C8XXXXXXX"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                value={flow.tiktokPixelId || ''}
                onChange={(e) => {
                  editedPixelFields.current.add('tiktokPixelId');
                  editedPixelValues.current.tiktokPixelId = e.target.value;
                  latestFlow.current = { ...latestFlow.current, tiktokPixelId: e.target.value };
                  onUpdateFlow(latestFlow.current);
                }}
                className="w-full px-3.5 py-2.5 bg-black border border-[#222] rounded-xl text-xs text-white focus:outline-none focus:border-[#00FF00] font-mono transition-colors"
              />
            </div>
          </div>

          <p className="text-[11px] text-gray-500">
            Os IDs são armazenados na sua conta. A instalação e o disparo dos eventos dos pixels ainda não estão ativos no atendimento.
          </p>

          <div className="flex flex-col items-stretch gap-3 border-t border-[#1a1a1a] pt-3 sm:flex-row sm:items-center sm:justify-between">
            {settingsError ? (
              <span className="text-center text-xs text-red-400 flex items-center justify-center gap-1 font-bold sm:justify-start">
                <AlertTriangle className="w-3.5 h-3.5" /> {settingsError}
              </span>
            ) : settingsSavedMessage ? (
              <span className="text-center text-xs text-[#00FF00] flex items-center justify-center gap-1 font-bold sm:justify-start">
                <CheckCircle2 className="w-3.5 h-3.5" /> {settingsSavedMessage}
              </span>
            ) : (
              <span className="text-center text-[11px] text-gray-500 sm:text-left">Sincroniza automaticamente com o Supabase.</span>
            )}
            <button
              type="button"
              onClick={handleSaveTracking}
              disabled={isSavingSettings}
              className="flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl bg-[#00FF00] px-4 py-2 text-center text-xs font-black uppercase tracking-wider text-black shadow-neon transition-all hover:bg-[#1aff1a] disabled:opacity-50 sm:w-auto"
            >
              {isSavingSettings ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Salvando...</span>
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" />
                  <span>Salvar Pixels & Rastreamento</span>
                </>
              )}
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};
