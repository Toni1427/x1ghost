import React from 'react';
import { CheckCheck, Lock, ExternalLink, ShieldCheck, Sparkles } from 'lucide-react';
import { FlowNode, SupportedLanguage } from '../../types';
import { AudioMessage } from './AudioMessage';
import { DocumentMessage } from './DocumentMessage';
import { UI_TEXT } from '../../lib/i18n';

interface MessageBubbleProps {
  node: FlowNode;
  sender: 'bot' | 'user';
  userText?: string;
  userAudioUrl?: string;
  userAudioDuration?: number;
  avatarUrl: string;
  timestamp: string;
  language: SupportedLanguage;
  onOpenCheckout?: () => void;
}

export const MessageBubble: React.FC<MessageBubbleProps> = ({
  node,
  sender,
  userText,
  userAudioUrl,
  userAudioDuration = 5,
  avatarUrl,
  timestamp,
  language,
  onOpenCheckout,
}) => {
  const t = UI_TEXT[language] || UI_TEXT.pt;
  const isUser = sender === 'user';

  const localizedText = node.content ? node.content[language] || node.content.pt : '';

  // Render text with WhatsApp-style bold (*text*)
  const renderFormattedText = (raw: string) => {
    const parts = raw.split(/(\*[^*]+\*)/g);
    return parts.map((part, idx) => {
      if (part.startsWith('*') && part.endsWith('*')) {
        return <strong key={idx} className="font-semibold text-inherit">{part.slice(1, -1)}</strong>;
      }
      return part;
    });
  };

  if (isUser) {
    const isAudio = node.type === 'audio' || !!userAudioUrl;
    const audioUrl = userAudioUrl || node.uploadedAudioUrl || node.mediaUrl;

    return (
      <div className="flex justify-end mb-2.5 animate-bubble select-text">
        <div className="relative bg-[#d9fdd3] text-[#111b21] rounded-2xl rounded-tr-none px-3.5 py-2 shadow-sm max-w-[85%] sm:max-w-[75%] break-words">
          {isAudio && audioUrl ? (
            <div className="space-y-1">
              <AudioMessage
                durationSeconds={userAudioDuration}
                avatarUrl="https://ui-avatars.com/api/?name=Eu&background=00a884&color=fff"
                timestamp={timestamp}
                mediaUrl={audioUrl}
              />
              {userText && (
                <p className="text-xs text-gray-700 italic pt-1 border-t border-[#c2e7bc]">
                  {userText}
                </p>
              )}
            </div>
          ) : (
            <p className="text-sm whitespace-pre-wrap leading-relaxed">{userText}</p>
          )}
          <div className="flex items-center justify-end gap-1 mt-1 text-[11px] text-[#667781]">
            <span>{timestamp}</span>
            <CheckCheck className="w-3.5 h-3.5 text-[#34b7f1]" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-start mb-2.5 animate-bubble select-text">
      <div className="relative bg-[#ffffff] text-[#111b21] rounded-2xl rounded-tl-none px-3.5 py-2 shadow-sm max-w-[88%] sm:max-w-[80%] border border-black/5">
        {/* Audio Message or Text Alternative Fallback */}
        {node.type === 'audio' && (() => {
          const currentAudioUrl =
            node.mediaUrls?.[language] ||
            node.uploadedAudioUrl ||
            node.url_audio_upload ||
            (node.fallbackPolicy === 'base_language' ? (node.mediaUrls?.pt || node.mediaUrl) : (language === 'pt' ? node.mediaUrl : undefined));

          const textAlt =
            node.textAlternative?.[language] ||
            node.textAlternative?.pt ||
            node.content?.[language] ||
            node.content?.pt;

          const currentDuration =
            node.audioDurations?.[language] ||
            (language === 'pt' ? node.audioDurationSeconds : undefined) ||
            node.audioDurationSeconds ||
            15;

          // Se existe arquivo de áudio real, renderiza o player do WhatsApp
          if (currentAudioUrl) {
            return (
              <div className="space-y-2">
                <AudioMessage
                  key={`${node.id}_${language}_${currentAudioUrl}`}
                  durationSeconds={currentDuration}
                  avatarUrl={avatarUrl}
                  timestamp={timestamp}
                  mediaUrl={currentAudioUrl}
                />
                {textAlt && (
                  <div className="text-sm whitespace-pre-wrap leading-relaxed text-[#111b21] pt-1">
                    {renderFormattedText(textAlt)}
                  </div>
                )}
              </div>
            );
          }

          // Se não há arquivo de áudio, verifica se há alternativa em texto configurada
          if (textAlt && node.fallbackPolicy !== 'skip') {
            return (
              <div className="text-sm whitespace-pre-wrap leading-relaxed text-[#111b21]">
                {renderFormattedText(textAlt)}
              </div>
            );
          }

          // Caso contrário (pular etapa sem áudio), não renderiza nada
          return null;
        })()}

        {/* Image Message */}
        {node.type === 'image' && node.mediaUrl && (
          <div className="mb-2 -mx-1.5 -mt-1 rounded-t-xl overflow-hidden">
            <img
              src={node.mediaUrl}
              alt="Media"
              className="w-full max-h-72 object-cover rounded-xl"
              loading="lazy"
            />
          </div>
        )}

        {/* Document / PDF Message (WhatsApp Style) */}
        {node.type === 'file' && (
          <div className="mb-2 -mx-1 -mt-0.5">
            <DocumentMessage node={node} timestamp={timestamp} />
          </div>
        )}

        {/* Text Message or Caption */}
        {node.type !== 'audio' && localizedText && (
          <div className="text-sm whitespace-pre-wrap leading-relaxed text-[#111b21]">
            {renderFormattedText(localizedText)}
          </div>
        )}

        {/* Checkout Offer Card (Kirvano Integrated) */}
        {node.type === 'checkout' && node.kirvanoOffer && (
          <div className="mt-3 pt-3 border-t border-gray-100 flex flex-col gap-2.5">
            {/* Price badge */}
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-2.5 text-center">
              <span className="text-xs uppercase tracking-wider font-bold text-amber-800 flex items-center justify-center gap-1">
                <Sparkles className="w-3.5 h-3.5" />
                {node.kirvanoOffer.priceText[language] || node.kirvanoOffer.priceText.pt}
              </span>
            </div>

            {/* Kirvano CTA Button */}
            <button
              onClick={onOpenCheckout}
              className="w-full bg-[#00a884] hover:bg-[#008f6f] active:scale-[0.98] text-white font-bold py-3 px-4 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 text-sm uppercase tracking-wide group"
            >
              <span>{node.kirvanoOffer.buttonText[language] || node.kirvanoOffer.buttonText.pt}</span>
              <ExternalLink className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
            </button>

            {/* Security and Guarantee badges */}
            <div className="flex items-center justify-center gap-2 text-[11px] text-gray-500 font-medium pt-1">
              <ShieldCheck className="w-4 h-4 text-[#00a884]" />
              <span>{t.kirvanoSecureBadge}</span>
            </div>
          </div>
        )}

        {/* Timestamp for regular messages */}
        {node.type !== 'audio' && (
          <div className="flex items-center justify-end gap-1 mt-1 text-[11px] text-[#667781]">
            <span>{timestamp}</span>
          </div>
        )}
      </div>
    </div>
  );
};

