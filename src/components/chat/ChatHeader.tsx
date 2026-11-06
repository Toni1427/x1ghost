import React from 'react';
import { MoreVertical, ArrowLeft, Mic, Settings, Video, Phone } from 'lucide-react';
import { SupportedLanguage, AttendantStatusType } from '../../types';
import { UI_TEXT } from '../../lib/i18n';

interface ChatHeaderProps {
  name: string;
  avatarUrl: string;
  verified?: boolean;
  isBusinessAccount?: boolean;
  statusType?: AttendantStatusType;
  lastSeenTime?: string;
  description?: string;
  status: 'online' | 'typing' | 'recording';
  language: SupportedLanguage;
  isPublicView?: boolean;
  onOpenProfileSettings?: () => void;
}

export const ChatHeader: React.FC<ChatHeaderProps> = ({
  name,
  avatarUrl,
  verified = true,
  isBusinessAccount = true,
  statusType = 'online',
  lastSeenTime = 'hoje às 14:32',
  description,
  status,
  language,
  isPublicView = false,
  onOpenProfileSettings,
}) => {
  const t = UI_TEXT[language] || UI_TEXT.pt;

  const renderStatus = () => {
    // 1. Live Action Status (Simulates typing / recording with WhatsApp green animation)
    if (status === 'typing') {
      return (
        <span className="text-white/85 font-medium text-xs flex items-center gap-1 animate-pulse">
          {t.typing || 'digitando...'}
        </span>
      );
    }
    if (status === 'recording') {
      return (
        <span className="text-white/85 font-medium text-xs flex items-center gap-1 animate-pulse">
          <Mic className="w-3 h-3 text-white/85" />
          {t.recording || 'gravando áudio...'}
        </span>
      );
    }

    // 2. Resting Status
    switch (statusType) {
      case 'last_seen':
        return (
          <span className="text-white/80 text-xs font-normal truncate max-w-[210px]">
            {language === 'pt'
              ? `visto por último ${lastSeenTime}`
              : language === 'es'
                ? `visto por última vez ${lastSeenTime}`
                : `last seen ${lastSeenTime}`}
          </span>
        );
      case 'business':
        return (
          <span className="text-white/80 text-xs font-normal">
            {description || t.businessAccount || 'Conta comercial'}
          </span>
        );
      case 'blank':
        return null;
      case 'online':
      default:
        return <span className="text-white/80 text-xs font-normal">{t.online || 'online'}</span>;
    }
  };

  const handleProfileClick = () => {
    if (!isPublicView && onOpenProfileSettings) {
      onOpenProfileSettings();
    }
  };

  return (
    <header className="bg-[#075E54] text-[#e9edef] px-3 py-2 flex items-center justify-between shadow-md select-none sticky top-0 z-20 border-b border-black/10 rounded-none">
      {/* Contact Profile Info Area */}
      <div
        onClick={handleProfileClick}
        className={`flex items-center gap-2.5 flex-1 mr-2 rounded-none ${!isPublicView && onOpenProfileSettings ? 'cursor-pointer group' : 'cursor-default'
          }`}
        title={!isPublicView ? 'Clique para personalizar o perfil do atendente' : undefined}
      >
        {!isPublicView && (
          <button
            type="button"
            className="text-[#e9edef] hover:text-white p-1 -ml-1 rounded-none transition-colors md:hidden"
            title="Voltar"
            onClick={(e) => e.stopPropagation()}
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
        )}

        {/* Circular Avatar with 1:1 aspect ratio and status indicator */}
        <div className="relative shrink-0">
          <img
            src={avatarUrl}
            alt={name}
            className="w-10 h-10 rounded-full aspect-square object-cover bg-white border border-white/20 transition-all"
            onError={(e) => {
              (e.target as HTMLImageElement).src =
                'https://ui-avatars.com/api/?name=' + encodeURIComponent(name) + '&background=ffffff&color=075e54';
            }}
          />
        </div>

        {/* Name and Online Status */}
        <div className="flex flex-col ml-0.5 text-left overflow-hidden">
          <div className="flex items-center gap-1.5">
            <h2 className="text-sm font-semibold text-white leading-tight line-clamp-1 max-w-[170px] sm:max-w-xs transition-colors">
              {name}
            </h2>
            {verified && (
              <img
                src="/verificado-removebg-preview.png"
                alt="Verificado"
                className="w-[18px] h-[18px] ml-[6px] inline-block align-middle"
              />
            )}
            {isBusinessAccount && !verified && (
              <span className="text-[9px] bg-white/15 text-white px-1 py-0.2 rounded border border-white/25 uppercase font-bold shrink-0">
                PRO
              </span>
            )}
          </div>
          <div className="h-4 flex items-center">{renderStatus()}</div>
        </div>
      </div>

      {/* Action Icons - igual referência 02.00.36: vídeo, telefone, ⋮ */}
      <div className="flex items-center gap-1 sm:gap-2 text-white shrink-0">
        <button
          type="button"
          className="hover:text-[#cfd8dc] transition-colors p-1.5 rounded-lg"
          title="Chamada de vídeo"
        >
          <Video className="w-5 h-5 fill-current" />
        </button>
        <button
          type="button"
          className="hover:text-[#cfd8dc] transition-colors p-1.5 rounded-lg"
          title="Chamada de voz"
        >
          <Phone className="w-5 h-5 fill-current" />
        </button>
        <button
          type="button"
          className="hover:text-[#cfd8dc] transition-colors p-1 rounded-lg"
          title="Opções"
        >
          <MoreVertical className="w-4 h-4 sm:w-5 sm:h-5" />
        </button>
      </div>
    </header>
  );
};

export default ChatHeader;
