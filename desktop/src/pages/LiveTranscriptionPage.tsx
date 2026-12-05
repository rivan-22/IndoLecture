import React, { useEffect, useRef } from 'react';
import { Captions, Play, Save, Square, Trash2 } from 'lucide-react';
import { AudioMeter } from '../components/AudioMeter';
import { StatusBadge } from '../components/StatusBadge';
import { useAppStore } from '../store/useAppStore';

interface LiveTranscriptionPageProps {
  onStartLecture: () => Promise<void>;
  onStopLecture: () => Promise<void>;
  onOpenSaveModal: () => void;
  onToggleOverlay: () => Promise<void>;
}

function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const LiveTranscriptionPage: React.FC<LiveTranscriptionPageProps> = ({
  onStartLecture,
  onStopLecture,
  onOpenSaveModal,
  onToggleOverlay,
}) => {
  const backendStatus = useAppStore((s) => s.backendStatus);
  const wsState = useAppStore((s) => s.wsState);
  const isRecording = useAppStore((s) => s.isRecording);
  const recordingDurationS = useAppStore((s) => s.recordingDurationS);
  const confirmedSegments = useAppStore((s) => s.confirmedSegments);
  const provisionalText = useAppStore((s) => s.provisionalText);
  const lastInferenceTimeS = useAppStore((s) => s.lastInferenceTimeS);
  const audioLevel = useAppStore((s) => s.audioLevel);
  const actualInputSampleRate = useAppStore((s) => s.actualInputSampleRate);
  const overlayOpen = useAppStore((s) => s.overlayOpen);
  const clearTranscript = useAppStore((s) => s.clearTranscript);

  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [confirmedSegments.length, provisionalText]);

  const canStart =
    backendStatus.state === 'running' &&
    backendStatus.modelStatus === 'ready' &&
    wsState === 'connected' &&
    !isRecording;

  const hasContent = confirmedSegments.length > 0 || provisionalText.trim().length > 0;

  return (
    <div className="flex h-full flex-col bg-[#FFFFFF]">
      {/* Control Header */}
      <div className="border-b border-[#DDDDDD] px-7 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {!isRecording ? (
              <button
                type="button"
                onClick={onStartLecture}
                disabled={!canStart}
                className="btn-primary"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Start Lecture
              </button>
            ) : (
              <button type="button" onClick={onStopLecture} className="btn-danger">
                <Square className="h-3.5 w-3.5 fill-current" />
                Stop Lecture
              </button>
            )}

            <span className="rounded-[4px] border border-[#DDDDDD] bg-[#F5F5F5] px-2.5 py-1.5 font-mono text-[13px] font-medium text-[#111111]">
              {formatClock(recordingDurationS)}
            </span>

            <StatusBadge
              value={wsState === 'connected' ? 'Connected' : wsState}
              tone={wsState === 'connected' ? 'success' : 'warning'}
            />
          </div>

          <div className="flex items-center gap-2">
            <button type="button" onClick={onToggleOverlay} className="btn-secondary">
              <Captions className="h-4 w-4" />
              {overlayOpen ? 'Close Overlay' : 'Open Overlay'}
            </button>

            <button
              type="button"
              onClick={clearTranscript}
              disabled={!hasContent || isRecording}
              title={isRecording ? 'Stop recording before clearing' : 'Clear transcript'}
              className="btn-secondary"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear
            </button>

            <button
              type="button"
              onClick={onOpenSaveModal}
              disabled={confirmedSegments.length === 0}
              className="btn-primary"
            >
              <Save className="h-3.5 w-3.5" />
              Save
            </button>
          </div>
        </div>

        {/* Audio Input & Metadata Bar */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-[#EEEEEE] pt-3 text-[12px] text-[#666666]">
          <div className="flex items-center gap-3">
            <span>{isRecording ? 'Microphone active' : 'Microphone idle'}</span>
            <AudioMeter rms={audioLevel} active={isRecording} />
            {actualInputSampleRate && (
              <span className="text-[#888888]">{actualInputSampleRate} Hz → 16 kHz PCM16</span>
            )}
          </div>
          <div className="flex items-center gap-4 text-[12px] text-[#666666]">
            {lastInferenceTimeS !== null && (
              <span className="font-mono text-[#666666]">
                Latency: {Math.round(lastInferenceTimeS * 1000)} ms
              </span>
            )}
            <span>Confirmed: black · Provisional: muted italic</span>
          </div>
        </div>
      </div>

      {/* Main Open Transcript Reading Area */}
      <div className="flex-1 overflow-y-auto px-7 py-6">
        <div className="mx-auto max-w-4xl">
          {!hasContent ? (
            <div className="py-20 text-center">
              <h3 className="text-[16px] font-medium text-[#111111]">
                {isRecording ? 'Mendengarkan suara kuliah...' : 'Ready for Live Transcription'}
              </h3>
              <p className="mx-auto mt-2 max-w-md text-[13px] text-[#666666]">
                {isRecording
                  ? 'Speak in Indonesian near the microphone. Provisional words appear in muted italic before locking into confirmed transcript lines.'
                  : 'Select Start Lecture to begin local Indonesian speech-to-text captioning.'}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {confirmedSegments.map((seg) => (
                <div key={seg.id} className="flex items-baseline gap-4">
                  <span className="w-12 shrink-0 font-mono text-[11px] text-[#888888]">
                    {formatClock(seg.timestamp)}
                  </span>
                  <p className="text-[18px] font-normal leading-[1.65] text-[#111111]">
                    {seg.text}
                  </p>
                </div>
              ))}

              {provisionalText.trim().length > 0 && (
                <div className="flex items-baseline gap-4 border-l-2 border-[#CCCCCC] pl-3">
                  <span className="w-12 shrink-0 text-[11px] font-medium uppercase tracking-wide text-[#888888]">
                    Live
                  </span>
                  <p className="text-[18px] italic leading-[1.65] text-[#666666]">
                    {provisionalText}
                  </p>
                </div>
              )}

              <div ref={bottomRef} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
