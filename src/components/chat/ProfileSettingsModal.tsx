import React, { useState, useRef } from 'react';
import { FlowConfig, AttendantStatusType } from '../../types';
import {
  X,
  Camera,
  UploadCloud,
  CheckCircle2,
  ShieldCheck,
  Clock,
  Briefcase,
  Loader2,
  Sparkles,
  User,
} from 'lucide-react';

interface ProfileSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  flow: FlowConfig;
  onUpdateFlow: (updated: FlowConfig) => void;
}

export const ProfileSettingsModal: React.FC<ProfileSettingsModalProps> = ({
  isOpen,
  onClose,
  flow,
  onUpdateFlow,
}) => {
  const attendant = flow.attendant || {
    name: 'Atendimento Comercial',
    avatarUrl: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?q=80&w=300&auto=format&fit=crop',
    verifiedBadge: true,
    isBusinessAccount: true,
    statusType: 'online',
    lastSeenTime: 'hoje às 14:32',
    description: 'Atendimento virtual comercial',
  };

  const [name, setName] = useState(attendant.name);
  const [avatarUrl, setAvatarUrl] = useState(attendant.avatarUrl);
  const [verifiedBadge, setVerifiedBadge] = useState(attendant.verifiedBadge ?? true);
  const [isBusinessAccount, setIsBusinessAccount] = useState(attendant.isBusinessAccount ?? true);
  const [statusType, setStatusType] = useState<AttendantStatusType>(attendant.statusType || 'online');
  const [lastSeenTime, setLastSeenTime] = useState(attendant.lastSeenTime || 'hoje às 14:32');
  const [description, setDescription] = useState(attendant.description || 'Atendimento virtual comercial');

  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  // Preset professional avatars
  const presetAvatars = [
    {
      name: 'Atendente Oficial',
      url: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?q=80&w=300&auto=format&fit=crop',
    },
    {
      name: 'Consultor Homem',
      url: 'https://images.unsplash.com/photo-1560250097-0b93528c311a?q=80&w=300&auto=format&fit=crop',
    },
    {
      name: 'Especialista',
      url: 'https://images.unsplash.com/photo-1580489944761-15a19d654956?q=80&w=300&auto=format&fit=crop',
    },
    {
      name: 'Suporte Corporativo',
      url: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?q=80&w=300&auto=format&fit=crop',
    },
    {
      name: 'Logo Oficial',
      url: '/logo.png',
    },
  ];

  // Upload image to Vercel Blob (or local storage fallback)
  const handleImageUpload = async (file: File) => {
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setUploadError('Por favor, selecione uma imagem válida (PNG, JPG, WEBP).');
      return;
    }

    setIsUploading(true);
    setUploadError(null);

    try {
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const base64 = (reader.result as string).split(',')[1];
          const response = await fetch('/api/upload', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              filename: file.name,
              base64,
              contentType: file.type || 'image/png',
              size: file.size,
            }),
          });

          const data = await response.json();
          if (!response.ok || !data.url) {
            throw new Error(data.error || 'Falha no upload da imagem.');
          }

          setAvatarUrl(data.url);
        } catch (err: any) {
          console.error('[Avatar Upload Error]:', err);
          setUploadError(err.message || 'Erro durante o upload.');
        } finally {
          setIsUploading(false);
        }
      };

      reader.onerror = () => {
        setUploadError('Erro ao ler a imagem local.');
        setIsUploading(false);
      };

      reader.readAsDataURL(file);
    } catch (err: any) {
      setUploadError(err.message);
      setIsUploading(false);
    }
  };

  const handleSave = () => {
    onUpdateFlow({
      ...flow,
      attendant: {
        ...flow.attendant,
        name: name.trim() || 'Atendimento Comercial',
        avatarUrl,
        verifiedBadge,
        isBusinessAccount,
        statusType,
        lastSeenTime,
        description: description.trim() || 'Atendimento virtual comercial',
      },
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-4 animate-in fade-in duration-200">
      <div className="w-full max-w-lg bg-[#0e0e0e] border border-[#222] rounded-3xl overflow-hidden shadow-[0_0_50px_rgba(0,255,0,0.15)] flex flex-col max-h-[92vh]">
        {/* Hidden file input for Avatar */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/jpg"
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files[0]) {
              handleImageUpload(e.target.files[0]);
            }
          }}
        />

        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-[#1f241f] flex items-center justify-between bg-black/50">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#00FF00]/10 border border-[#00FF00]/30 flex items-center justify-center text-[#00FF00]">
              <User className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-black text-white flex items-center gap-2">
                <span>Configurações de Perfil</span>
                <span className="text-[10px] bg-[#00FF00]/10 text-[#00FF00] font-bold px-1.5 py-0.5 rounded border border-[#00FF00]/30 uppercase">
                  WhatsApp
                </span>
              </h3>
              <p className="text-[11px] text-gray-400">Personalize o topo do chat para aumentar autoridade e vendas</p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 text-gray-400 hover:text-white rounded-lg hover:bg-[#1a1a1a] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5 custom-scrollbar text-left text-white">
          {/* 1. Upload de Foto de Perfil (Avatar) */}
          <div className="bg-[#121212] p-4 rounded-2xl border border-[#222] flex flex-col sm:flex-row items-center gap-4">
            {/* Avatar Preview */}
            <div className="relative group cursor-pointer" onClick={() => fileInputRef.current?.click()}>
              <img
                src={avatarUrl}
                alt={name}
                className="w-20 h-20 rounded-full object-cover border-2 border-[#00FF00]/60 shadow-[0_0_20px_rgba(0,255,0,0.3)] group-hover:opacity-80 transition-opacity"
              />
              <div className="absolute inset-0 rounded-full bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity text-white">
                <Camera className="w-6 h-6" />
              </div>
              <span className="absolute bottom-1 right-1 w-4 h-4 bg-[#00FF00] border-2 border-black rounded-full" />
            </div>

            {/* Upload Controls */}
            <div className="flex-1 text-center sm:text-left space-y-2">
              <div>
                <h4 className="text-xs font-bold text-white uppercase tracking-wider">Foto de Perfil (Avatar)</h4>
                <p className="text-[11px] text-gray-400">
                  Hospedagem em nuvem com <strong>Vercel Blob</strong>. Formatos: JPG, PNG, WEBP.
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap justify-center sm:justify-start">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isUploading}
                  className="px-3.5 py-2 bg-[#00FF00] hover:bg-[#1aff1a] text-black font-extrabold text-xs rounded-xl flex items-center gap-1.5 transition-all shadow-neon disabled:opacity-50"
                >
                  {isUploading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Enviando...</span>
                    </>
                  ) : (
                    <>
                      <UploadCloud className="w-3.5 h-3.5" />
                      <span>Fazer Upload de Foto</span>
                    </>
                  )}
                </button>
              </div>

              {uploadError && <p className="text-xs text-red-400">{uploadError}</p>}
            </div>
          </div>

          {/* Quick Presets */}
          <div>
            <label className="block text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-2">
              Ou escolha um modelo pronto:
            </label>
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {presetAvatars.map((preset, idx) => (
                <button
                  key={idx}
                  onClick={() => setAvatarUrl(preset.url)}
                  className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl border text-xs font-medium transition-all shrink-0 ${
                    avatarUrl === preset.url
                      ? 'bg-[#00FF00]/15 border-[#00FF00] text-[#00FF00]'
                      : 'bg-[#121212] border-[#222] text-gray-400 hover:text-white hover:border-[#333]'
                  }`}
                >
                  <img src={preset.url} alt={preset.name} className="w-5 h-5 rounded-full object-cover" />
                  <span>{preset.name}</span>
                </button>
              ))}
            </div>
          </div>

          {/* 2. Nome do Contato */}
          <div>
            <label className="block text-xs font-bold text-gray-300 mb-1.5">
              Nome do Contato no WhatsApp
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex: Dra. Carolina Mendes, Suporte Loja X, João - Especialista"
              className="w-full px-4 py-2.5 bg-[#121212] border border-[#222] rounded-xl text-sm text-white focus:outline-none focus:border-[#00FF00] transition-colors"
            />
          </div>

          {/* 3. Selos Psicológicos de Autoridade */}
          <div className="bg-[#121212] p-4 rounded-2xl border border-[#222] space-y-3">
            <h4 className="text-xs font-bold text-gray-300 uppercase tracking-wider flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#00FF00]" />
              <span>Selos de Autoridade & Confiança</span>
            </h4>

            {/* Verified Badge */}
            <label className="flex items-center justify-between p-2.5 bg-black/60 rounded-xl border border-[#222] cursor-pointer hover:border-[#333] transition-colors">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-[#00a884] fill-[#00a884] text-black" />
                <div>
                  <span className="text-xs font-bold text-white block">Selo de Verificado Oficial</span>
                  <span className="text-[11px] text-gray-400">Exibe o ícone verde oficial do WhatsApp ao lado do nome</span>
                </div>
              </div>
              <input
                type="checkbox"
                checked={verifiedBadge}
                onChange={(e) => setVerifiedBadge(e.target.checked)}
                className="w-4 h-4 accent-[#00FF00] cursor-pointer"
              />
            </label>

            {/* Business Account Tag */}
            <label className="flex items-center justify-between p-2.5 bg-black/60 rounded-xl border border-[#222] cursor-pointer hover:border-[#333] transition-colors">
              <div className="flex items-center gap-2.5">
                <Briefcase className="w-4 h-4 text-[#00FF00]" />
                <div>
                  <span className="text-xs font-bold text-white block">Identificação de "Conta Comercial"</span>
                  <span className="text-[11px] text-gray-400">Transmite que é uma empresa ou suporte oficial</span>
                </div>
              </div>
              <input
                type="checkbox"
                checked={isBusinessAccount}
                onChange={(e) => setIsBusinessAccount(e.target.checked)}
                className="w-4 h-4 accent-[#00FF00] cursor-pointer"
              />
            </label>
          </div>

          {/* 4. Status Psicológico de Atividade */}
          <div className="bg-[#121212] p-4 rounded-2xl border border-[#222] space-y-3">
            <h4 className="text-xs font-bold text-gray-300 uppercase tracking-wider flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-[#00FF00]" />
              <span>Status de Atividade (Abaixo do Nome)</span>
            </h4>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {[
                { id: 'online', label: '🟢 Online (Padrão)', desc: 'Sempre disponível' },
                { id: 'last_seen', label: '🕒 Visto por último hoje', desc: 'Sensação de humano real' },
                { id: 'business', label: '💼 Conta Comercial', desc: 'Gera autoridade imediata' },
                { id: 'blank', label: '⚪ Em branco', desc: 'Sem texto de status' },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setStatusType(item.id as AttendantStatusType)}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    statusType === item.id
                      ? 'bg-[#00FF00]/10 border-[#00FF00] text-white shadow-xs'
                      : 'bg-black/60 border-[#222] text-gray-400 hover:text-white hover:border-[#333]'
                  }`}
                >
                  <p className="text-xs font-bold text-white">{item.label}</p>
                  <p className="text-[10px] text-gray-400 mt-0.5">{item.desc}</p>
                </button>
              ))}
            </div>

            {statusType === 'last_seen' && (
              <div className="pt-2">
                <label className="block text-[11px] font-bold text-gray-300 mb-1">
                  Texto do Horário de "Visto por último"
                </label>
                <input
                  type="text"
                  value={lastSeenTime}
                  onChange={(e) => setLastSeenTime(e.target.value)}
                  placeholder="Ex: hoje às 14:32"
                  className="w-full px-3.5 py-2 bg-black border border-[#222] rounded-xl text-xs text-white focus:outline-none focus:border-[#00FF00]"
                />
              </div>
            )}
          </div>

          {/* Psychological Notice */}
          <div className="p-3 bg-[#0a120a] border border-[#00FF00]/30 rounded-xl text-[11px] text-gray-400 leading-relaxed flex items-start gap-2">
            <Sparkles className="w-4 h-4 text-[#00FF00] shrink-0 mt-0.5" />
            <p>
              Durante a conversa, o simulador alterna automaticamente para <strong className="text-white">"digitando..."</strong> ou <strong className="text-white">"gravando áudio..."</strong> durante o delay de cada mensagem, voltando ao status selecionado logo em seguida!
            </p>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-4 border-t border-[#1f241f] flex items-center justify-end gap-3 bg-black/60">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-[#181818] hover:bg-[#222] text-gray-300 hover:text-white rounded-xl text-xs font-bold transition-colors"
          >
            Cancelar
          </button>
          <button
            onClick={handleSave}
            className="px-5 py-2 bg-[#00FF00] hover:bg-[#1aff1a] text-black font-extrabold text-xs uppercase tracking-wider rounded-xl transition-all shadow-neon"
          >
            Salvar Perfil
          </button>
        </div>
      </div>
    </div>
  );
};

export default ProfileSettingsModal;

