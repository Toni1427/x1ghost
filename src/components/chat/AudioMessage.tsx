import React, { useState, useEffect, useRef } from 'react';
import { Play, Pause, Mic, CheckCheck } from 'lucide-react';

interface AudioMessageProps {
  durationSeconds?: number;
  avatarUrl: string;
  timestamp: string;
  mediaUrl?: string;
  spokenText?: string;
  voiceType?: 'kore' | 'masculina' | 'upload';
  voiceId?: string;
  onPlayed?: () => void;
}

export const AudioMessage: React.FC<AudioMessageProps> = ({
  durationSeconds = 15,
  avatarUrl,
  timestamp,
  mediaUrl,
  onPlayed,
}) => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [actualDuration, setActualDuration] = useState(durationSeconds);
  const [playbackRate, setPlaybackRate] = useState<1 | 1.5 | 2>(1);
  const [hasBeenPlayed, setHasBeenPlayed] = useState(false);
  const [activeMediaUrl, setActiveMediaUrl] = useState<string | undefined>(mediaUrl);

  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    setActiveMediaUrl(mediaUrl);
  }, [mediaUrl]);

  // Se não houver arquivo de áudio real, nunca renderize player vazio
  if (!activeMediaUrl) {
    return null;
  }

  // Realistic WhatsApp waveform bars
  const waveBars = [
    30, 45, 80, 60, 40, 95, 75, 50, 85, 100, 65, 45, 70, 90, 55, 35, 75, 85, 95, 60,
    40, 65, 80, 50, 35, 70, 90, 60, 45, 80, 95, 70, 50, 40, 65, 85, 55, 35, 25,
  ];

  const totalDuration = actualDuration || durationSeconds || 15;

  const cyclePlaybackRate = (e: React.MouseEvent) => {
    e.stopPropagation();
    const rates: (1 | 1.5 | 2)[] = [1, 1.5, 2];
    const nextIndex = (rates.indexOf(playbackRate) + 1) % rates.length;
    const newRate = rates[nextIndex];
    setPlaybackRate(newRate);
    if (audioRef.current) {
      audioRef.current.playbackRate = newRate;
    }
  };

  const togglePlay = () => {
    if (isPlaying) {
      setIsPlaying(false);
      if (audioRef.current) audioRef.current.pause();
    } else {
      setIsPlaying(true);
      setHasBeenPlayed(true);
      if (onPlayed) onPlayed();

      if (audioRef.current) {
        audioRef.current.play().catch((err) => {
          console.warn('[AudioMessage] Audio playback failed:', err);
          setIsPlaying(false);
        });
      }
    }
  };

  const progressPercent = Math.min((currentTime / totalDuration) * 100, 100);

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  return (
    <div className="flex items-center gap-2 max-w-[310px] sm:max-w-[340px] select-none">
      <audio
        ref={audioRef}
        src={activeMediaUrl}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const dur = (e.target as HTMLAudioElement).duration;
          if (dur && !isNaN(dur) && isFinite(dur)) {
            setActualDuration(Math.round(dur));
          }
        }}
        onTimeUpdate={() => {
          if (audioRef.current) setCurrentTime(audioRef.current.currentTime);
        }}
        onEnded={() => {
          setIsPlaying(false);
          setCurrentTime(0);
        }}
        onError={() => {
          console.warn('[AudioMessage] Audio element failed to load:', activeMediaUrl);
          setIsPlaying(false);
        }}
      />

      {/* Avatar with Mic Indicator */}
      <div className="relative flex-shrink-0 cursor-pointer" onClick={togglePlay}>
        <img
          src={avatarUrl}
          alt="Voice sender"
          className="w-12 h-12 rounded-full object-cover border border-[#202c33]"
        />
        <span
          className={`absolute bottom-0 right-0 w-4 h-4 rounded-full flex items-center justify-center text-[9px] shadow-sm ${
            hasBeenPlayed ? 'bg-[#34b7f1] text-white' : 'bg-[#00a884] text-white'
          }`}
        >
          <Mic className="w-2.5 h-2.5" />
        </span>
      </div>

      {/* Audio Controller & Waveform */}
      <div className="flex-1 flex flex-col justify-center">
        <div className="flex items-center gap-2">
          {/* Play / Pause button */}
          <button
            onClick={togglePlay}
            className="w-8 h-8 flex items-center justify-center text-[#54656f] hover:text-[#111b21] transition-colors focus:outline-none flex-shrink-0"
            title={isPlaying ? 'Pausar áudio' : 'Ouvir áudio'}
          >
            {isPlaying ? (
              <Pause className="w-6 h-6 fill-current" />
            ) : (
              <Play className="w-6 h-6 fill-current ml-0.5" />
            )}
          </button>

          {/* Soundwave bars */}
          <div
            className="flex-1 flex items-center gap-[2.5px] h-7 cursor-pointer"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const clickX = e.clientX - rect.left;
              const ratio = Math.max(0, Math.min(1, clickX / rect.width));
              const newTime = ratio * totalDuration;
              setCurrentTime(newTime);
              if (audioRef.current) audioRef.current.currentTime = newTime;
            }}
          >
            {waveBars.map((height, i) => {
              const barPercent = (i / waveBars.length) * 100;
              const isPast = barPercent <= progressPercent;
              return (
                <div
                  key={i}
                  className={`w-[2.5px] rounded-full transition-colors ${
                    isPast
                      ? hasBeenPlayed
                        ? 'bg-[#34b7f1]'
                        : 'bg-[#00a884]'
                      : 'bg-[#aebac1]'
                  }`}
                  style={{ height: `${height}%` }}
                />
              );
            })}
          </div>

          {/* Speed Toggle Pill (1x, 1.5x, 2x) */}
          <button
            onClick={cyclePlaybackRate}
            className="px-1.5 py-0.5 rounded-full text-[11px] font-bold bg-[#e9edef] text-[#54656f] hover:bg-[#d1d7db] transition-colors flex-shrink-0"
          >
            {playbackRate}x
          </button>
        </div>

        {/* Timestamp & Duration */}
        <div className="flex justify-between items-center text-[11px] text-[#667781] px-1 mt-0.5">
          <span>{isPlaying ? formatTime(currentTime) : formatTime(totalDuration)}</span>
          <div className="flex items-center gap-1">
            <span>{timestamp}</span>
            <CheckCheck
              className={`w-3.5 h-3.5 ${hasBeenPlayed ? 'text-[#34b7f1]' : 'text-[#8696a0]'}`}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
