import React, { useState, useEffect } from 'react';
import { FlowConfig } from '../../types';
import { Webhook, Zap, Copy, Check, Activity, BarChart2, ShieldCheck, Save, Loader2, CheckCircle2 } from 'lucide-react';
import { supabase } from '../../lib/supabase';

interface CheckoutSettingsProps {
  flow: FlowConfig;
  onUpdateFlow: (updated: FlowConfig) => void;
  userId?: string;
}

export const CheckoutSettings: React.FC<CheckoutSettingsProps> = ({ flow, onUpdateFlow, userId }) => {
  const [copied, setCopied] = useState(false);
  const [webhookLog, setWebhookLog] = useState<string[]>([]);
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [settingsSavedMessage, setSettingsSavedMessage] = useState<string | null>(null);

  const webhookUrl = `${window.location.origin}/api/webhook`;

  // Load existing tracking settings on mount from Supabase
  useEffect(() => {
    if (!userId) return;
    supabase
      .from('settings')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle()
      .then(({ data }) => {
        if (data) {
          onUpdateFlow({
            ...flow,
            metaPixelId: data.meta_pixel_id ?? flow.metaPixelId,
            tiktokPixelId: data.tiktokPixelId ?? flow.tiktokPixelId,
          });
        }
      });
  }, [userId]);

  const copyWebhookUrl = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(webhookUrl);
      } else {
        const textArea = document.createElement('textarea');
        textArea.value = webhookUrl;
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy', err);
    }
  };

  const handleSaveTracking = async () => {
    setIsSavingSettings(true);
    setSettingsSavedMessage(null);
    try {
      const { error } = await supabase.from('settings').upsert({
        user_id: userId || 'anonymous',
        meta_pixel_id: flow.metaPixelId || null,
        tiktok_pixel_id: flow.tiktokPixelId || null,
        webhook_url: webhookUrl,
        updated_at: new Date().toISOString(),
      });
      if (error) console.warn('[Settings] Supabase settings notice:', error);

      try {
        await supabase.from('configuracoes').upsert({
          user_id: userId || 'anonymous',
          meta_pixel_id: flow.metaPixelId || null,
          tiktok_pixel_id: flow.tiktokPixelId || null,
          webhook_url: webhookUrl,
          updated_at: new Date().toISOString(),
        });
      } catch (cErr) {
        // ignore
      }

      setSettingsSavedMessage('Configurações salvas no Supabase!');
      setTimeout(() => setSettingsSavedMessage(null), 3000);
    } catch (err: any) {
      console.error('Erro ao salvar settings:', err);
      setSettingsSavedMessage('Erro ao salvar configurações no Supabase.');
    } finally {
      setIsSavingSettings(false);
    }
  };

  const simulateGatewayEvent = async (eventType: 'purchase_approved' | 'pix_generated') => {
    const fakePayload = {
      event: eventType,
      transaction_id: `evt_${Math.random().toString(36).substring(7)}`,
      product: {
        id: 'prod_ghost_9988',
        name: flow.name,
      },
      client: {
        name: 'Cliente Internacional Teste',
        email: 'lead@exemplo.com',
        phone: '+5511999998888',
      },
      payment: {
        method: eventType === 'pix_generated' ? 'pix' : 'credit_card',
        amount: 47.0,
        currency: 'BRL',
        status: eventType === 'purchase_approved' ? 'paid' : 'waiting_payment',
      },
      created_at: new Date().toISOString(),
    };

    try {
      const res = await fetch('/api/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fakePayload),
      });

      const statusText = res.ok ? 'Status OK (200)' : `Status ${res.status}`;
      const entry = `[${new Date().toLocaleTimeString()}] Evento Recebido (${eventType}): ${statusText}`;
      setWebhookLog((prev) => [entry, ...prev.slice(0, 9)]);

      if (eventType === 'purchase_approved') {
        window.dispatchEvent(new CustomEvent('x1_payment_approved'));
      }
    } catch (err: any) {
      const entry = `[${new Date().toLocaleTimeString()}] Erro no envio (${eventType}): ${err.message}`;
      setWebhookLog((prev) => [entry, ...prev.slice(0, 9)]);
    }
  };

  return (
    <div className="h-full bg-black text-slate-100 p-4 md:p-8 overflow-y-auto custom-scrollbar">
      <div className="max-w-3xl mx-auto space-y-6">
        <div>
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#00FF00]/10 border border-[#00FF00]/40 text-[#00FF00] text-xs font-black uppercase tracking-wider mb-2.5">
            <ShieldCheck className="w-3.5 h-3.5" /> X1 GHOST • CHECKOUT & PIXELS
          </div>
          <h2 className="text-2xl font-black text-white flex items-center gap-2">
            Gateways de Pagamento
          </h2>
          <p className="text-xs sm:text-sm text-gray-400 mt-1">
            Informe o link de checkout da sua plataforma de vendas (<strong>qualquer gateway de pagamento</strong>)
            e dispare eventos no Meta Pixel e TikTok.
          </p>
        </div>

        {/* Webhook Endpoint Card */}
        <div className="bg-[#0c0c0c] border border-[#1a1a1a] rounded-2xl p-5 space-y-3.5 shadow-xl">
          <div className="flex items-center gap-2 text-sm font-bold text-[#00FF00]">
            <Webhook className="w-4 h-4" />
            <span>URL do Webhook (Postback Multi-Gateway)</span>
          </div>
          <p className="text-xs text-gray-400 leading-relaxed">
            Copie a URL abaixo e cole na seção de <strong>Webhooks/Postbacks</strong> da sua plataforma de vendas
            (<strong>qualquer gateway de pagamento</strong>) para que a IA do <strong className="text-white">X1 Ghost</strong>
            seja notificada em tempo real sobre vendas e PIX gerados:
          </p>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={webhookUrl}
              className="flex-1 bg-black border border-[#222] rounded-xl px-3.5 py-2.5 text-xs text-gray-200 font-mono select-all focus:outline-none"
            />
            <button
              onClick={copyWebhookUrl}
              className="bg-[#00FF00] hover:bg-[#1aff1a] text-black font-black px-4 py-2.5 rounded-xl text-xs flex items-center gap-1.5 transition-all shadow-neon uppercase tracking-wider"
            >
              {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span>{copied ? 'Copiado!' : 'Copiar URL'}</span>
            </button>
          </div>
        </div>

        {/* Pixels and Tracking */}
        <div className="bg-[#0c0c0c] border border-[#1a1a1a] rounded-2xl p-5 space-y-4 shadow-xl">
          <div className="flex items-center gap-2 text-sm font-bold text-blue-400">
            <BarChart2 className="w-4 h-4" />
            <span>Rastreamento de Tráfego Pago (Pixels)</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-gray-300 mb-1">
                Meta Pixel ID (Facebook Ads)
              </label>
              <input
                type="text"
                placeholder="Ex: 123456789012345"
                value={flow.metaPixelId || ''}
                onChange={(e) => onUpdateFlow({ ...flow, metaPixelId: e.target.value })}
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
                value={flow.tiktokPixelId || ''}
                onChange={(e) => onUpdateFlow({ ...flow, tiktokPixelId: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-black border border-[#222] rounded-xl text-xs text-white focus:outline-none focus:border-[#00FF00] font-mono transition-colors"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-[#1a1a1a]">
            {settingsSavedMessage ? (
              <span className="text-xs text-[#00FF00] flex items-center gap-1 font-bold">
                <CheckCircle2 className="w-3.5 h-3.5" /> {settingsSavedMessage}
              </span>
            ) : (
              <span className="text-[11px] text-gray-500">Sincroniza automaticamente com o Supabase.</span>
            )}
            <button
              onClick={handleSaveTracking}
              disabled={isSavingSettings}
              className="bg-[#00FF00] hover:bg-[#1aff1a] text-black font-black px-4 py-2 rounded-xl text-xs flex items-center gap-1.5 transition-all shadow-neon uppercase tracking-wider disabled:opacity-50"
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

        {/* Webhook Simulator & Event Log */}
        <div className="bg-[#0c0c0c] border border-[#1a1a1a] rounded-2xl p-5 space-y-3.5 shadow-xl">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-bold text-[#00FF00]">
              <Activity className="w-4 h-4" />
              <span>Testar Disparo de Webhook (Simulador)</span>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => simulateGatewayEvent('pix_generated')}
                className="bg-[#181818] hover:bg-[#222] text-gray-300 border border-[#2a2a2a] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors"
              >
                Simular PIX Gerado
              </button>
              <button
                onClick={() => simulateGatewayEvent('purchase_approved')}
                className="bg-[#00FF00] hover:bg-[#1aff1a] text-black px-3 py-1.5 rounded-lg text-xs font-black transition-all shadow-neon"
              >
                Simular Compra Aprovada
              </button>
            </div>
          </div>

          <div className="bg-black border border-[#1f241f] rounded-xl p-3 font-mono text-xs text-gray-300 min-h-24 max-h-48 overflow-y-auto custom-scrollbar">
            {webhookLog.length === 0 ? (
              <span className="text-gray-600">Nenhum evento disparado ainda. Use os botões acima para simular.</span>
            ) : (
              webhookLog.map((log, i) => (
                <div key={i} className="py-0.5 text-[#00FF00]">
                  {log}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
