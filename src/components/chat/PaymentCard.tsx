import React, { useState } from 'react';
import {
  CreditCard,
  QrCode,
  Copy,
  Check,
  ExternalLink,
  ShieldCheck,
  AlertCircle,
  FileText,
  RefreshCw,
  Download,
  Lock,
} from 'lucide-react';
import { PIX_DISCLAIMER } from '../../lib/paymentValidation';
import type { FinancialStatus, DeliveryStatus } from '../../types';

export interface PaymentCardProps {
  orderId: string;
  publicId: string;
  productName: string;
  amountFormatted: string;
  method: 'pix_manual' | 'external_link' | 'integrated';
  availableMethods?: Array<'pix_manual' | 'external_link' | 'integrated'>;
  pixData?: {
    brCode?: string;
    keyType?: string;
    keyValue?: string;
    receiverName?: string;
    bankName?: string | null;
    allowProofUpload?: boolean;
  } | null;
  externalCheckoutUrl?: string;
  financialStatus: FinancialStatus;
  deliveryStatus?: DeliveryStatus;
  deliveryPayload?: {
    type: string;
    fileUrl?: string;
    fileName?: string;
    externalUrl?: string;
    instructions?: string;
  } | null;
  proofUploaded?: boolean;
  buyerEmail?: string;
  onSaveEmail?: (email: string) => Promise<boolean>;
  onOpenProofModal?: () => void;
  onOpenCheckout?: () => void;
  onCheckStatus?: () => void;
  isCheckingStatus?: boolean;
  checkoutReady?: boolean;
  checkoutError?: string | null;
}

export const PaymentCard: React.FC<PaymentCardProps> = ({
  orderId,
  publicId,
  productName,
  amountFormatted,
  method,
  availableMethods = ['pix_manual', 'external_link'],
  pixData,
  externalCheckoutUrl,
  financialStatus,
  deliveryStatus,
  deliveryPayload,
  proofUploaded,
  buyerEmail,
  onSaveEmail,
  onOpenProofModal,
  onOpenCheckout,
  onCheckStatus,
  isCheckingStatus,
  checkoutReady = true,
  checkoutError,
}) => {
  const [activeTab, setActiveTab] = useState<'pix' | 'checkout'>(
    method === 'pix_manual' ? 'pix' : 'checkout'
  );
  const [copiedKey, setCopiedKey] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [showQrCode, setShowQrCode] = useState(false);
  const [emailDraft, setEmailDraft] = useState<string>(buyerEmail || '');
  const [emailSaveState, setEmailSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  const isConfirmed = financialStatus === 'confirmed';
  const isDelivered = deliveryStatus === 'delivered' && Boolean(deliveryPayload);
  const trustDelivered = isDelivered && !isConfirmed;

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  const handleSaveEmail = async () => {
    if (!onSaveEmail) return;
    const normalized = emailDraft.trim().toLowerCase();
    if (!normalized) return; // vazio: não salva nem reclama
    if (!EMAIL_RE.test(normalized)) {
      setEmailSaveState('error');
      return;
    }
    if (normalized === (buyerEmail || '').toLowerCase() && emailSaveState === 'saved') return;

    setEmailSaveState('saving');
    const ok = await onSaveEmail(normalized);
    setEmailSaveState(ok ? 'saved' : 'error');
  };

  const handleCopyKey = async () => {
    if (!pixData?.keyValue) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(pixData.keyValue);
      } else {
        const ta = document.createElement('textarea');
        ta.value = pixData.keyValue;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedKey(true);
      setTimeout(() => setCopiedKey(false), 2000);
    } catch (err) {
      console.error('Falha ao copiar chave', err);
    }
  };

  const handleCopyBrCode = async () => {
    if (!pixData?.brCode) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(pixData.brCode);
      } else {
        const ta = document.createElement('textarea');
        ta.value = pixData.brCode;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch (err) {
      console.error('Falha ao copiar código', err);
    }
  };

  return (
    <div className="bg-[#202c33] border border-[#2a3942] rounded-2xl shadow-xl overflow-hidden my-3 max-w-sm w-full text-slate-100 font-sans">
      {/* Top Banner */}
      <div className="bg-[#111b21] px-4 py-2.5 flex items-center justify-between border-b border-[#2a3942]">
        <div className="flex items-center gap-1.5 text-xs text-[#00a884] font-semibold">
          <ShieldCheck className="w-4 h-4 text-[#00a884]" />
          <span>{publicId ? `Pedido ${publicId}` : 'Preparando pedido...'}</span>
        </div>
        <div className="flex items-center gap-1">
          {isConfirmed ? (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#00a884]/20 text-[#00a884] border border-[#00a884]/40 flex items-center gap-1">
              <Check className="w-3 h-3" /> Pago
            </span>
          ) : trustDelivered ? (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#00a884]/20 text-[#00a884] border border-[#00a884]/40">Entregue · aguardando Pix</span>
          ) : (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/40">
              Aguardando
            </span>
          )}
        </div>
      </div>

      {/* Product & Price */}
      <div className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h4 className="font-bold text-sm text-white leading-tight">{productName}</h4>
            <p className="text-[11px] text-[#8696a0] mt-0.5">Oferta oficial aprovada</p>
          </div>
          <div className="text-right flex-shrink-0">
            <span className="text-base font-black text-[#00a884] block leading-none">
              {amountFormatted}
            </span>
            <span className="text-[9px] text-[#8696a0] uppercase tracking-wider">À vista</span>
          </div>
        </div>

        {trustDelivered && deliveryPayload?.type === 'digital_file' && deliveryPayload.fileUrl && (
          <div className="bg-[#00a884]/10 border border-[#00a884]/30 rounded-xl p-3 space-y-2 mt-2">
            <div className="text-xs font-bold text-[#00a884]">Eu confio em você: já te enviei o material.</div>
            <p className="text-[11px] text-gray-200">Agora fico no aguardo do teu pagamento pelo Pix abaixo.</p>
            <a href={deliveryPayload.fileUrl} target="_blank" rel="noopener noreferrer" download className="w-full bg-[#00a884] hover:bg-[#008f6f] text-white font-bold py-2.5 px-3 rounded-lg text-xs flex items-center justify-center gap-2"><Download className="w-4 h-4" /><span>Baixar {deliveryPayload.fileName || 'Arquivo Digital'}</span></a>
          </div>
        )}
        {/* Confirmed Delivery View */}
        {isConfirmed ? (
          <div className="bg-[#00a884]/10 border border-[#00a884]/30 rounded-xl p-3 space-y-2 mt-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[#00a884]">
              <Check className="w-4 h-4" />
              <span>Acesso Liberado com Sucesso!</span>
            </div>

            {deliveryPayload?.type === 'digital_file' && deliveryPayload.fileUrl && (
              <a
                href={deliveryPayload.fileUrl}
                target="_blank"
                rel="noopener noreferrer"
                download
                className="w-full bg-[#00a884] hover:bg-[#008f6f] text-white font-bold py-2.5 px-3 rounded-lg text-xs flex items-center justify-center gap-2 transition-all shadow-md mt-2"
              >
                <Download className="w-4 h-4" />
                <span>Baixar {deliveryPayload.fileName || 'Arquivo Digital'}</span>
              </a>
            )}

            {deliveryPayload?.type === 'external_url' && deliveryPayload.externalUrl && (
              <a
                href={deliveryPayload.externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full bg-[#00a884] hover:bg-[#008f6f] text-white font-bold py-2.5 px-3 rounded-lg text-xs flex items-center justify-center gap-2 transition-all shadow-md mt-2"
              >
                <ExternalLink className="w-4 h-4" />
                <span>Acessar Área de Membros</span>
              </a>
            )}

            {deliveryPayload?.type === 'instructions' && (
              <p className="text-xs text-gray-200 leading-relaxed bg-[#111b21] p-2.5 rounded-lg border border-[#2a3942]">
                {deliveryPayload.instructions}
              </p>
            )}

            {deliveryPayload?.type === 'checkout_handled' && (
              <p className="text-xs text-gray-300 leading-relaxed">
                As instruções e o acesso ao produto foram encaminhados pela página oficial de pagamento.
              </p>
            )}
          </div>
        ) : (
          /* Payment Selection Tabs */
          <div className="space-y-3 pt-1">
            {/* Method Tabs if both available */}
            {availableMethods.length > 1 && (
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#111b21] rounded-xl border border-[#2a3942]">
                <button
                  onClick={() => setActiveTab('pix')}
                  className={`text-xs py-1.5 px-2 rounded-lg font-bold flex items-center justify-center gap-1.5 transition-all ${
                    activeTab === 'pix'
                      ? 'bg-[#00a884] text-white shadow-sm'
                      : 'text-[#8696a0] hover:text-white'
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" /> Pix
                </button>
                <button
                  onClick={() => setActiveTab('checkout')}
                  className={`text-xs py-1.5 px-2 rounded-lg font-bold flex items-center justify-center gap-1.5 transition-all ${
                    activeTab === 'checkout'
                      ? 'bg-[#00a884] text-white shadow-sm'
                      : 'text-[#8696a0] hover:text-white'
                  }`}
                >
                  <CreditCard className="w-3.5 h-3.5" /> Cartão / Outros
                </button>
              </div>
            )}

            {/* TAB: PIX MANUAL */}
            {activeTab === 'pix' && (
              <div className="space-y-2.5">
                {pixData?.receiverName && (
                  <div className="bg-[#111b21] p-2.5 rounded-xl border border-[#2a3942] text-xs space-y-1">
                    <div className="flex justify-between text-[#8696a0]">
                      <span>Beneficiário:</span>
                      <span className="font-bold text-white">{pixData.receiverName}</span>
                    </div>
                    {pixData.bankName && (
                      <div className="flex justify-between text-[#8696a0]">
                        <span>Instituição:</span>
                        <span className="text-gray-300">{pixData.bankName}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* Chave Pix */}
                {pixData?.keyValue && (
                  <div>
                    <label className="block text-[11px] font-semibold text-[#8696a0] mb-1">
                      Chave Pix ({pixData.keyType?.toUpperCase() || 'Chave'}):
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        readOnly
                        value={pixData.keyValue}
                        className="flex-1 bg-[#111b21] border border-[#2a3942] rounded-lg px-2.5 py-1.5 text-xs text-white font-mono select-all focus:outline-none"
                      />
                      <button
                        onClick={handleCopyKey}
                        className="bg-[#2a3942] hover:bg-[#3b4a54] text-white px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 transition-colors"
                      >
                        {copiedKey ? <Check className="w-3.5 h-3.5 text-[#00a884]" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedKey ? 'Copiada' : 'Copiar'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Pix Copia e Cola / BR Code */}
                {pixData?.brCode && (
                  <div>
                    <button
                      onClick={handleCopyBrCode}
                      className="w-full bg-[#00a884] hover:bg-[#008f6f] text-white font-bold py-2 px-3 rounded-lg text-xs flex items-center justify-center gap-1.5 transition-all shadow-md"
                    >
                      {copiedCode ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      <span>{copiedCode ? 'Código Pix Copiado!' : 'Copiar Código Pix Copia e Cola'}</span>
                    </button>
                  </div>
                )}

                {/* Important Bank Advice */}
                <div className="bg-[#182229] border border-[#2a3942] rounded-lg p-2 text-[10px] text-[#8696a0] space-y-1">
                  <p className="flex items-start gap-1 leading-tight text-amber-300/90 font-medium">
                    <AlertCircle className="w-3 h-3 flex-shrink-0 mt-0.5" />
                    <span>Confira o nome do destinatário no seu app bancário antes de confirmar.</span>
                  </p>
                  <p className="text-[9px] text-[#8696a0] leading-tight">
                    {PIX_DISCLAIMER}
                  </p>
                </div>

                {/* E-mail para receber o produto (garantia extra fora do chat) */}
                {onSaveEmail && !isConfirmed && (
                  <div>
                    <label className="block text-[11px] font-semibold text-[#8696a0] mb-1">
                      Seu e-mail <span className="text-[#00a884]">(para receber seu produto também por e-mail)</span>
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="email"
                        value={emailDraft}
                        onChange={(e) => { setEmailDraft(e.target.value); setEmailSaveState('idle'); }}
                        onBlur={handleSaveEmail}
                        placeholder="seunome@email.com"
                        autoComplete="email"
                        inputMode="email"
                        disabled={emailSaveState === 'saving'}
                        className="flex-1 bg-[#111b21] border border-[#2a3942] rounded-lg px-2.5 py-1.5 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#00a884] transition-colors"
                      />
                      {emailSaveState === 'saving' && (
                        <RefreshCw className="w-3.5 h-3.5 text-[#8696a0] animate-spin flex-shrink-0" />
                      )}
                      {emailSaveState === 'saved' && (
                        <Check className="w-3.5 h-3.5 text-[#00a884] flex-shrink-0" />
                      )}
                    </div>
                    {emailSaveState === 'error' && (
                      <p className="text-[10px] text-red-300 mt-1" role="alert">
                        Não foi possível salvar o e-mail. Confira o endereço e tente de novo.
                      </p>
                    )}
                  </div>
                )}

                {/* Actions: Send Receipt & Check Status */}
                <div className="pt-1 flex items-center gap-2">
                  {pixData?.allowProofUpload && onOpenProofModal && (
                    <button
                      onClick={onOpenProofModal}
                      className="flex-1 bg-[#2a3942] hover:bg-[#3b4a54] text-white py-2 px-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors border border-[#3b4a54]"
                    >
                      <FileText className="w-3.5 h-3.5 text-[#00a884]" />
                      <span>{proofUploaded ? 'Comprovante Enviado' : 'Enviar Comprovante'}</span>
                    </button>
                  )}

                  {onCheckStatus && (
                    <button
                      onClick={onCheckStatus}
                      disabled={isCheckingStatus}
                      className="bg-[#111b21] hover:bg-[#182229] border border-[#2a3942] text-gray-300 hover:text-white p-2 rounded-lg text-xs transition-colors"
                      title="Verificar se o pagamento já foi confirmado"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isCheckingStatus ? 'animate-spin text-[#00a884]' : ''}`} />
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* TAB: CHECKOUT EXTERNO */}
            {activeTab === 'checkout' && (
              <div className="space-y-3">
                <p className="text-xs text-[#8696a0] leading-relaxed">
                  Para pagar com cartão de crédito, parcelamento ou outros métodos, toque no botão abaixo para pagar com segurança:
                </p>

                {externalCheckoutUrl ? (
                  onOpenCheckout ? (
                    <button
                      onClick={onOpenCheckout}
                      disabled={!checkoutReady}
                      className="w-full bg-[#00a884] hover:bg-[#008f6f] text-white font-bold py-2.5 px-3 rounded-lg text-xs flex items-center justify-center gap-2 transition-all shadow-md"
                    >
                      <span>{checkoutReady ? 'Ir para Pagamento Seguro' : 'Preparando pedido...'}</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <a
                      href={externalCheckoutUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full bg-[#00a884] hover:bg-[#008f6f] text-white font-bold py-2.5 px-3 rounded-lg text-xs flex items-center justify-center gap-2 transition-all shadow-md"
                    >
                      <span>Ir para Pagamento Seguro</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )
                ) : (
                  <div className="p-3 bg-[#111b21] border border-red-500/30 rounded-lg text-xs text-red-400">
                    Link de pagamento não configurado pelo vendedor.
                  </div>
                )}
                {!checkoutReady && checkoutError && (
                  <p className="text-[11px] text-red-300" role="alert">{checkoutError}</p>
                )}

                <p className="text-[10px] text-[#8696a0] flex items-center gap-1 justify-center">
                  <Lock className="w-3 h-3 text-[#00a884]" />
                  <span>Ambiente externo com criptografia SSL 256-bit</span>
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
