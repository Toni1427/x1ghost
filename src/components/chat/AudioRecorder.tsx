import React, { useState, useRef, useEffect } from 'react';
import { Mic, Square, Trash2, Send, Play, Pause, AlertCircle, Loader2 } from 'lucide-react';
import { SupportedLanguage } from '../../types';
import { UI_TEXT } from '../../lib/i18n';

interface AudioRecorderProps {
  language: SupportedLanguage;
  onSendAudio: (audioBlob: Blob, durationSeconds: number, mimeType: string) => Promise<void>;
  disabled?: boolean;
}

type RecorderState = 'idle' | 'recording' | 'preview' | 'uploading';

export const AudioRecorder: React.FC<AudioRecorderProps> = ({
  language,
  onSendAudio,
  disabled = false,
}) => {
  const t = UI_TEXT[language] || UI_TEXT.pt;

  const [state, setState] = useState<RecorderState>('idle');
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedMimeType, setRecordedMimeType] = useState<string>('audio/webm');
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [previewCurrentTime, setPreviewCurrentTime] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<any>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const MAX_DURATION_SECONDS = 120; // 2 minutes maximum

  // Clean up streams and object URLs on unmount
  useEffect(() => {
    return () => {
      stopAndReleaseStream();
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
      if (timerRef.current) {
        clearInterval(timerRef.current);
      }
    };
  }, [previewUrl]);

  const stopAndReleaseStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch (e) {
          // ignore
        }
      });
      streamRef.current = null;
    }
  };

  const getBestSupportedMimeType = (): string => {
    if (typeof MediaRecorder === 'undefined') return 'audio/webm';
    const types = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/ogg;codecs=opus',
      'audio/wav',
    ];
    for (const type of types) {
      if (MediaRecorder.isTypeSupported(type)) {
        return type;
      }
    }
    return '';
  };

  // 1. Start Recording
  const startRecording = async () => {
    setErrorMessage(null);

    // Browser feature & secure context check
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setErrorMessage(t.micNotSupported || 'Gravação não suportada neste navegador.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;

      const mimeType = getBestSupportedMimeType();
      const options = mimeType ? { mimeType } : undefined;
      const mediaRecorder = new MediaRecorder(stream, options);
      mediaRecorderRef.current = mediaRecorder;
      audioChunksRef.current = [];

      mediaRecorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };

      mediaRecorder.onstop = () => {
        const finalBlob = new Blob(audioChunksRef.current, {
          type: mimeType || 'audio/webm',
        });
        if (finalBlob.size > 0) {
          const url = URL.createObjectURL(finalBlob);
          setRecordedBlob(finalBlob);
          setRecordedMimeType(mimeType || 'audio/webm');
          setPreviewUrl(url);
          setState('preview');
        } else {
          setState('idle');
          setErrorMessage('Gravação vazia. Tente falar novamente.');
        }
        stopAndReleaseStream();
      };

      mediaRecorder.start(200); // 200ms time slice
      setState('recording');
      setRecordSeconds(0);

      timerRef.current = setInterval(() => {
        setRecordSeconds((prev) => {
          if (prev >= MAX_DURATION_SECONDS - 1) {
            stopRecording();
            return MAX_DURATION_SECONDS;
          }
          return prev + 1;
        });
      }, 1000);
    } catch (err: any) {
      console.warn('[AudioRecorder] getUserMedia error:', err);
      stopAndReleaseStream();
      setState('idle');
      if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
        setErrorMessage(t.micPermissionDenied);
      } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
        setErrorMessage('Nenhum microfone encontrado.');
      } else {
        setErrorMessage('Erro ao acessar o microfone.');
      }
    }
  };

  // 2. Stop Recording -> Go to preview
  const stopRecording = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch (e) {
        console.warn('[AudioRecorder] Error stopping MediaRecorder:', e);
      }
    }
  };

  // 3. Cancel Recording -> Discard everything, release mic
  const cancelRecording = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch (e) {
        // ignore
      }
    }
    stopAndReleaseStream();
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setRecordedBlob(null);
    setRecordSeconds(0);
    setIsPreviewPlaying(false);
    setState('idle');
  };

  // 4. Send recorded audio
  const handleSend = async () => {
    if (!recordedBlob) return;
    setState('uploading');
    try {
      await onSendAudio(recordedBlob, Math.max(recordSeconds, 1), recordedMimeType);
      cancelRecording();
    } catch (err) {
      console.error('[AudioRecorder] Send failed:', err);
      setErrorMessage('Erro ao enviar áudio.');
      setState('preview');
    }
  };

  const togglePreviewPlay = () => {
    if (!previewAudioRef.current) return;
    if (isPreviewPlaying) {
      previewAudioRef.current.pause();
      setIsPreviewPlaying(false);
    } else {
      previewAudioRef.current.play().then(() => {
        setIsPreviewPlaying(true);
      }).catch((e) => {
        console.warn('Playback error:', e);
        setIsPreviewPlaying(false);
      });
    }
  };

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  // 1. Idle state -> Microphone icon button
  if (state === 'idle') {
    return (
      <div className="relative shrink-0">
        <button
          type="button"
          onClick={startRecording}
          disabled={disabled}
          title={t.recordAudio}
          className="bg-[#00a884] text-white p-2.5 rounded-full hover:bg-[#008f6f] active:scale-95 transition-all shadow-sm shrink-0 flex items-center justify-center disabled:opacity-50"
        >
          <Mic className="w-5 h-5" />
        </button>

        {errorMessage && (
          <div className="absolute bottom-full right-0 mb-2 w-64 bg-rose-900/95 text-rose-100 text-xs rounded-xl p-2.5 shadow-xl border border-rose-700 flex items-start gap-1.5 z-50 animate-in fade-in">
            <AlertCircle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
            <div className="flex-1">
              <p>{errorMessage}</p>
              <button
                type="button"
                onClick={() => setErrorMessage(null)}
                className="text-[10px] underline mt-1 text-rose-200 hover:text-white"
              >
                Fechar
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // 2. Recording state -> WhatsApp red pulsing timer, soundwave and cancel/stop controls
  if (state === 'recording') {
    return (
      <div className="flex items-center gap-2 w-full bg-[#f0f2f5] px-2 py-1 rounded-xl">
        {/* Cancel (Trash) Button */}
        <button
          type="button"
          onClick={cancelRecording}
          title={t.cancelRecording}
          className="text-gray-500 hover:text-rose-600 p-2 rounded-full hover:bg-gray-200 transition-colors shrink-0"
        >
          <Trash2 className="w-5 h-5" />
        </button>

        {/* Pulsing Red Dot and Time */}
        <div className="flex items-center gap-2 flex-1">
          <span className="w-3 h-3 rounded-full bg-rose-600 animate-pulse shrink-0" />
          <span className="text-sm font-semibold text-rose-600 font-mono">
            {formatTimer(recordSeconds)}
          </span>

          {/* Animated soundwave bars */}
          <div className="flex items-center gap-0.5 h-5 flex-1 px-2">
            {[40, 75, 50, 90, 60, 100, 45, 80, 65, 95, 50, 70, 85, 40].map((h, i) => (
              <span
                key={i}
                className="w-1 bg-[#00a884] rounded-full animate-pulse"
                style={{
                  height: `${h}%`,
                  animationDelay: `${(i % 5) * 0.15}s`,
                }}
              />
            ))}
          </div>
        </div>

        {/* Stop Button (Checkmark / Square to enter preview) */}
        <button
          type="button"
          onClick={stopRecording}
          title={t.stopRecording}
          className="bg-[#00a884] text-white p-2.5 rounded-full hover:bg-[#008f6f] active:scale-95 transition-all shadow-sm shrink-0"
        >
          <Square className="w-4 h-4 fill-current" />
        </button>
      </div>
    );
  }

  // 3. Preview state -> Listen before sending or discard
  return (
    <div className="flex items-center gap-2 w-full bg-[#f0f2f5] px-2 py-1 rounded-xl">
      {previewUrl && (
        <audio
          ref={previewAudioRef}
          src={previewUrl}
          onTimeUpdate={() => {
            if (previewAudioRef.current) {
              setPreviewCurrentTime(previewAudioRef.current.currentTime);
            }
          }}
          onEnded={() => {
            setIsPreviewPlaying(false);
            setPreviewCurrentTime(0);
          }}
        />
      )}

      {/* Discard button */}
      <button
        type="button"
        onClick={cancelRecording}
        disabled={state === 'uploading'}
        title={t.cancelRecording}
        className="text-gray-500 hover:text-rose-600 p-2 rounded-full hover:bg-gray-200 transition-colors shrink-0"
      >
        <Trash2 className="w-5 h-5" />
      </button>

      {/* Play/Pause Button */}
      <button
        type="button"
        onClick={togglePreviewPlay}
        disabled={state === 'uploading'}
        className="text-[#00a884] hover:text-[#008f6f] p-1.5 transition-colors shrink-0"
      >
        {isPreviewPlaying ? <Pause className="w-6 h-6 fill-current" /> : <Play className="w-6 h-6 fill-current" />}
      </button>

      {/* Scrubber progress */}
      <div className="flex-1 flex flex-col justify-center px-1">
        <div className="w-full bg-gray-300 h-1.5 rounded-full overflow-hidden">
          <div
            className="bg-[#00a884] h-full transition-all duration-100"
            style={{
              width: `${(previewCurrentTime / Math.max(recordSeconds, 1)) * 100}%`,
            }}
          />
        </div>
        <div className="flex justify-between text-[10px] text-gray-500 font-mono mt-1">
          <span>{formatTimer(previewCurrentTime)}</span>
          <span>{formatTimer(recordSeconds)}</span>
        </div>
      </div>

      {/* Send Audio Button */}
      <button
        type="button"
        onClick={handleSend}
        disabled={state === 'uploading'}
        title={t.sendAudio}
        className="bg-[#00a884] text-white p-2.5 rounded-full hover:bg-[#008f6f] active:scale-95 transition-all shadow-sm shrink-0 flex items-center justify-center"
      >
        {state === 'uploading' ? (
          <Loader2 className="w-5 h-5 animate-spin" />
        ) : (
          <Send className="w-5 h-5 fill-current ml-0.5" />
        )}
      </button>
    </div>
  );
};

