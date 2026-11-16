import React, { useEffect, useState } from 'react';
import { X, Upload, FileText, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';

interface ProofUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  orderId: string;
  publicId?: string;
  buyerSessionId: string;
  buyerEmail?: string;
  onProofSubmitted: (proofUrl: string) => void;
}

export const ProofUploadModal: React.FC<ProofUploadModalProps> = ({
  isOpen,
  onClose,
  orderId,
  publicId,
  buyerSessionId,
  buyerEmail,
  onProofSubmitted,
}) => {
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSuccess, setIsSuccess] = useState(false);
  const [email, setEmail] = useState<string>(buyerEmail || '');

  // Se o comprador já salvou o e-mail no cartão, o modal abre preenchido.
  useEffect(() => {
    if (isOpen && buyerEmail && !email) setEmail(buyerEmail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, buyerEmail]);

  if (!isOpen) return null;

  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const selected = e.target.files?.[0];
    if (!selected) return;

    if (selected.size > 5 * 1024 * 1024) {
      setError('O arquivo excede o limite máximo de 5MB.');
      return;
    }

    const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    if (!allowedTypes.includes(selected.type)) {
      setError('Formato não suportado. Envie uma imagem (JPG, PNG, WEBP) ou PDF.');
      return;
    }

    setFile(selected);
    if (selected.type.startsWith('image/')) {
      setPreviewUrl(URL.createObjectURL(selected));
    } else {
      setPreviewUrl(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError('Selecione um comprovante antes de enviar.');
      return;
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !EMAIL_RE.test(normalizedEmail)) {
      setError('Digite seu e-mail para receber seu produto também por e-mail.');
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      // Converte para base64
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const base64Data = (reader.result as string).split(',')[1];
          const res = await fetch('/api/payment/proof', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              orderId,
              buyerSessionId,
              base64: base64Data,
              mimeType: file.type,
              buyerEmail: normalizedEmail,
            }),
          });

          const data = await res.json();
          if (!res.ok || !data.success) {
            throw new Error(data.error || 'Erro ao enviar comprovante');
          }

          setIsSuccess(true);
          onProofSubmitted(data.order?.proofUrl || 'comprovante_enviado');
          setTimeout(() => {
            setIsSuccess(false);
            onClose();
          }, 2500);
        } catch (err: any) {
          setError(err.message || 'Falha ao transmitir comprovante.');
        } finally {
          setIsSubmitting(false);
        }
      };
      reader.readAsDataURL(file);
    } catch (err: any) {
      setError(err.message || 'Erro ao processar arquivo.');
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-bubble">
      <div className="bg-[#202c33] border border-[#2a3942] rounded-2xl shadow-2xl max-w-sm w-full overflow-hidden text-slate-100 flex flex-col">
        {/* Header */}
        <div className="bg-[#111b21] px-4 py-3 flex items-center justify-between border-b border-[#2a3942]">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-[#00a884]" />
            <h3 className="font-bold text-sm text-white">Enviar Comprovante Pix</h3>
          </div>
          <button
            onClick={onClose}
            className="text-gray-400 hover:text-white p-1 rounded-full transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4">
          {isSuccess ? (
            <div className="text-center py-4 space-y-2">
              <div className="w-12 h-12 bg-[#00a884]/20 text-[#00a884] rounded-full flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <h4 className="font-bold text-sm text-white">Comprovante Recebido!</h4>
              <p className="text-xs text-gray-300 leading-relaxed px-2">
                O pagamento ainda precisa ser verificado pelo vendedor no extrato bancário. Assim que confirmado, sua entrega será liberada automaticamente aqui no chat e no seu e-mail!
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <p className="text-xs text-gray-300 leading-relaxed">
                Anexe o comprovante da transferência Pix {publicId ? `do pedido ${publicId}` : ''} para agilizar a conferência:
              </p>

              {/* E-mail do comprador (para envio do produto) */}
              <div>
                <label className="block text-[11px] font-semibold text-[#8696a0] mb-1">
                  Seu e-mail <span className="text-[#00a884]">(para receber seu produto também por e-mail)</span>
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="seunome@email.com"
                  autoComplete="email"
                  inputMode="email"
                  className="w-full bg-[#111b21] border border-[#2a3942] rounded-lg px-2.5 py-2 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-[#00a884] transition-colors"
                />
              </div>

              {/* Upload Drop Zone */}
              <label className="border-2 border-dashed border-[#2a3942] hover:border-[#00a884] rounded-xl p-4 flex flex-col items-center justify-center cursor-pointer transition-colors bg-[#111b21]">
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  onChange={handleFileChange}
                  className="hidden"
                />
                {previewUrl ? (
                  <div className="space-y-2 text-center">
                    <img
                      src={previewUrl}
                      alt="Prévia"
                      className="max-h-32 rounded-lg mx-auto object-contain border border-[#2a3942]"
                    />
                    <p className="text-[11px] text-gray-400">{file?.name}</p>
                  </div>
                ) : file ? (
                  <div className="space-y-1 text-center">
                    <FileText className="w-8 h-8 text-[#00a884] mx-auto" />
                    <p className="text-xs font-semibold text-white">{file.name}</p>
                    <p className="text-[10px] text-gray-400">{(file.size / 1024).toFixed(0)} KB</p>
                  </div>
                ) : (
                  <div className="space-y-1 text-center">
                    <Upload className="w-6 h-6 text-gray-400 mx-auto" />
                    <p className="text-xs font-semibold text-gray-200">Clique para selecionar</p>
                    <p className="text-[10px] text-gray-400">JPG, PNG, WEBP ou PDF (máx. 5MB)</p>
                  </div>
                )}
              </label>

              {error && (
                <div className="p-2.5 bg-red-500/10 border border-red-500/30 rounded-lg text-xs text-red-400 flex items-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="bg-[#182229] border border-[#2a3942] rounded-lg p-2.5 text-[10px] text-gray-400 space-y-1">
                <p className="font-semibold text-amber-300">Atenção:</p>
                <p>
                  O envio do comprovante não marca o pedido como pago imediatamente. O vendedor fará a conferência diretamente no extrato oficial do banco.
                </p>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="flex-1 bg-[#2a3942] hover:bg-[#3b4a54] text-gray-200 font-bold py-2.5 px-3 rounded-lg text-xs transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={!file || isSubmitting}
                  className="flex-1 bg-[#00a884] hover:bg-[#008f6f] disabled:opacity-50 text-white font-bold py-2.5 px-3 rounded-lg text-xs transition-colors flex items-center justify-center gap-1.5 shadow-md"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Enviando...</span>
                    </>
                  ) : (
                    <span>Enviar Comprovante</span>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};

