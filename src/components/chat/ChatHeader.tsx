import React from 'react';
import { MoreVertical, ArrowLeft, CheckCircle2, Mic, Settings } from 'lucide-react';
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
        <span className="text-[#00a884] font-medium text-xs flex items-center gap-1 animate-pulse">
          {t.typing || 'digitando...'}
        </span>
      );
    }
    if (status === 'recording') {
      return (
        <span className="text-[#00a884] font-medium text-xs flex items-center gap-1 animate-pulse">
          <Mic className="w-3 h-3 text-[#00a884]" />
          {t.recording || 'gravando áudio...'}
        </span>
      );
    }

    // 2. Resting Status
    switch (statusType) {
      case 'last_seen':
        return (
          <span className="text-[#8696a0] text-xs font-normal truncate max-w-[210px]">
            {language === 'pt'
              ? `visto por último ${lastSeenTime}`
              : language === 'es'
                ? `visto por última vez ${lastSeenTime}`
                : `last seen ${lastSeenTime}`}
          </span>
        );
      case 'business':
        return (
          <span className="text-[#8696a0] text-xs font-normal">
            {description || t.businessAccount || 'Conta comercial'}
          </span>
        );
      case 'blank':
        return null;
      case 'online':
      default:
        return <span className="text-[#8696a0] text-xs font-normal">{t.online || 'online'}</span>;
    }
  };

  const handleProfileClick = () => {
    if (!isPublicView && onOpenProfileSettings) {
      onOpenProfileSettings();
    }
  };

  return (
    <header className="bg-[#202c33] text-[#e9edef] px-3 py-2 flex items-center justify-between shadow-md select-none sticky top-0 z-20 border-b border-[#2a3942] rounded-none">
      {/* Contact Profile Info Area */}
      <div
        onClick={handleProfileClick}
        className={`flex items-center gap-2 flex-1 mr-2 rounded-none ${!isPublicView && onOpenProfileSettings ? 'cursor-pointer group' : 'cursor-default'
          }`}
        title={!isPublicView ? 'Clique para personalizar o perfil do atendente' : undefined}
      >
        {!isPublicView && (
          <button
            type="button"
            className="text-[#aebac1] hover:text-white p-1 -ml-1 rounded-none transition-colors md:hidden"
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
            className="w-10 h-10 rounded-full aspect-square object-cover border border-[#3b4a54] transition-all"
            onError={(e) => {
              (e.target as HTMLImageElement).src =
                'https://ui-avatars.com/api/?name=' + encodeURIComponent(name) + '&background=00a884&color=fff';
            }}
          />
          {statusType === 'online' && (
            <span className="absolute bottom-0 right-0 w-3 h-3 bg-[#00a884] border-2 border-[#202c33] rounded-full" />
          )}
        </div>

        {/* Name and Online Status */}
        <div className="flex flex-col ml-1 text-left overflow-hidden">
          <div className="flex items-center gap-1.5">
            <h2 className="text-sm font-semibold text-[#e9edef] leading-tight line-clamp-1 max-w-[170px] sm:max-w-xs transition-colors">
              {name}
            </h2>
            {verified && (
              <CheckCircle2 className="w-4 h-4 text-[#00a884] fill-[#00a884] shrink-0" />
            )}
            {isBusinessAccount && !verified && (
              <span className="text-[9px] bg-[#111b21] text-[#00a884] px-1 py-0.2 rounded border border-[#00a884]/30 uppercase font-bold shrink-0">
                PRO
              </span>
            )}
          </div>
          <div className="h-4 flex items-center">{renderStatus()}</div>
        </div>
      </div>

      {/* Action Icons */}
      <div className="flex items-center gap-2 sm:gap-3 text-[#aebac1] shrink-0">
        {!isPublicView && onOpenProfileSettings && (
          <button
            onClick={onOpenProfileSettings}
            className="p-1 hover:text-[#00FF00] hover:bg-[#2a3942] rounded-lg transition-colors"
            title="Configurações de Perfil (WhatsApp)"
          >
            <Settings className="w-4 h-4" />
          </button>
        )}
        <button
          type="button"
          className="hover:text-white transition-colors p-1 rounded-lg"
          title="Opções"
        >
          <MoreVertical className="w-4 h-4 sm:w-5 sm:h-5" />
        </button>
      </div>
    </header>
  );
};

export default ChatHeader;
