import React from 'react';
import {
  AlertCircle,
  ArrowRight,
  Captions,
  Moon,
  MousePointerClick,
  Play,
  RefreshCw,
  Square,
  Sun,
} from 'lucide-react';
import { formatDeviceLabel } from '../components/Sidebar';
import { StatusBadge, StatusTone } from '../components/StatusBadge';
import { useAppStore } from '../store/useAppStore';

interface DashboardPageProps {
  onStartLecture: () => Promise<void>;
  onStopLecture: () => Promise<void>;
  onToggleOverlay: () => Promise<void>;
  onToggleClickThrough: () => Promise<void>;
  onToggleOverlayTheme: () => Promise<void>;
  onRequestMicPermission: () => Promise<void>;
  onRestartBackend: () => Promise<void>;
  onOpenSession: (sessionId: number) => Promise<void>;
}

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function formatDateShort(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  onStartLecture,
  onStopLecture,
  onToggleOverlay,
  onToggleClickThrough,
  onToggleOverlayTheme,
  onRequestMicPermission,
  onRestartBackend,
  onOpenSession,
}) => {
  const backendStatus = useAppStore((s) => s.backendStatus);
  const wsState = useAppStore((s) => s.wsState);
  const micPermission = useAppStore((s) => s.micPermission);
  const isRecording = useAppStore((s) => s.isRecording);
  const overlayOpen = useAppStore((s) => s.overlayOpen);
  const overlaySettings = useAppStore((s) => s.overlaySettings);
  const clickThroughShortcutLabel = useAppStore((s) => s.clickThroughShortcutLabel);
  const sessions = useAppStore((s) => s.sessions);
  const setActivePage = useAppStore((s) => s.setActivePage);

  const modelReady = backendStatus.modelStatus === 'ready';
  const backendReady = backendStatus.state === 'running' && backendStatus.backendStatus === 'ready';
  const canStart = backendReady && modelReady && wsState === 'connected' && !isRecording;

  const backendTone: StatusTone = backendReady
    ? 'success'
    : backendStatus.state === 'error'
      ? 'danger'
      : 'warning';

  const modelTone: StatusTone =
    backendStatus.modelStatus === 'ready'
      ? 'success'
      : backendStatus.modelStatus === 'error'
        ? 'danger'
        : 'warning';

  const deviceTone: StatusTone =
    backendStatus.device === 'cuda' || backendStatus.device === 'mps'
      ? 'success'
      : backendStatus.device === 'cpu'
        ? 'neutral'
        : 'warning';

  const micTone: StatusTone =
    micPermission === 'granted'
      ? 'success'
      : micPermission === 'denied' || micPermission === 'restricted'
        ? 'danger'
        : 'warning';

  const deviceDetail =
    backendStatus.device === 'cuda' && backendStatus.cudaDeviceName
      ? backendStatus.cudaDeviceName
      : backendStatus.device === 'mps'
        ? 'Apple Silicon Metal acceleration'
        : backendStatus.fallbackReason
          ? 'CPU fallback active'
          : backendStatus.device === 'cpu'
            ? 'CPU local inference'
            : 'Detecting hardware';

  return (
    <div className="mx-auto max-w-5xl space-y-8 p-7">
      {/* Formal Page Header */}
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[#DDDDDD] pb-5">
        <div>
          <h2 className="page-title">Dashboard</h2>
          <p className="mt-1 text-[13px] text-[#666666]">
            Offline Indonesian lecture captioning powered by local fine-tuned Whisper Small.
          </p>
        </div>

        <div className="flex items-center gap-2">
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

          <button type="button" onClick={onToggleOverlay} className="btn-secondary">
            <Captions className="h-4 w-4" />
            {overlayOpen ? 'Close Overlay' : 'Open Overlay'}
          </button>
        </div>
      </header>

      {/* Backend / Model Error Notice */}
      {(backendStatus.error || backendStatus.state === 'error') && (
        <div className="flex items-start justify-between gap-4 rounded-[6px] border border-[#FECACA] bg-[#FEF2F2] p-4">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#B91C1C]" />
            <div>
              <p className="text-[13px] font-medium text-[#B91C1C]">Backend or Model Error</p>
              <p className="mt-1 break-words text-[12px] text-[#7F1D1D]">{backendStatus.error}</p>
            </div>
          </div>
          <button type="button" onClick={onRestartBackend} className="btn-secondary shrink-0">
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      )}

      {/* System Status Summary Grid */}
      <section aria-label="System status">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="section-heading">System Status</h3>
          <button
            type="button"
            onClick={onRestartBackend}
            className="inline-flex items-center gap-1.5 text-[12px] text-[#666666] hover:text-[#111111]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Restart Backend
          </button>
        </div>

        <div className="grid grid-cols-1 divide-y divide-[#DDDDDD] rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4">
          <div className="p-4">
            <p className="text-[11px] font-medium uppercase tracking-wide text-[#888888]">Backend</p>
            <div className="mt-2">
              <StatusBadge
                value={backendReady ? 'Running' : backendStatus.backendStatus}
                tone={backendTone}
              />
            </div>
            <p className="mt-1.5 text-[12px] text-[#666666]">
              127.0.0.1:8765 · WS {wsState}
            </p>
          </div>

          <div className="p-4">
            <p className="text-[11px] font-medium uppercase tracking-wide text-[#888888]">Model</p>
            <div className="mt-2">
              <StatusBadge
                value={
                  backendStatus.modelStatus === 'ready'
                    ? 'Ready'
                    : backendStatus.modelStatus === 'loading'
                      ? 'Loading...'
                      : backendStatus.modelStatus
                }
                tone={modelTone}
              />
            </div>
            <p className="mt-1.5 truncate text-[12px] text-[#666666]" title={backendStatus.modelPath}>
              {backendStatus.modelLoadTimeS !== null
                ? `whisper-small-id (${backendStatus.modelLoadTimeS.toFixed(2)}s)`
                : 'whisper-small-id (local)'}
            </p>
          </div>

          <div className="p-4">
            <p className="text-[11px] font-medium uppercase tracking-wide text-[#888888]">
              Inference Device
            </p>
            <div className="mt-2">
              <StatusBadge value={formatDeviceLabel(backendStatus.device)} tone={deviceTone} />
            </div>
            <p className="mt-1.5 truncate text-[12px] text-[#666666]" title={deviceDetail}>
              {deviceDetail}
            </p>
          </div>

          <div className="p-4">
            <p className="text-[11px] font-medium uppercase tracking-wide text-[#888888]">
              Microphone
            </p>
            <div className="mt-2">
              <StatusBadge value={micPermission} tone={micTone} />
            </div>
            {micPermission !== 'granted' ? (
              <button
                type="button"
                onClick={onRequestMicPermission}
                className="mt-1.5 text-[12px] font-medium text-[#111111] underline underline-offset-2 hover:text-[#555555]"
              >
                Request Access
              </button>
            ) : (
              <p className="mt-1.5 text-[12px] text-[#666666]">16 kHz mono PCM16</p>
            )}
          </div>
        </div>
      </section>

      {/* Session & Subtitle Overlay Controls */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="surface-panel p-5">
          <h3 className="section-heading">Lecture Session</h3>
          <p className="mt-1 text-[13px] text-[#666666]">
            Capture microphone speech locally and display real-time Indonesian captions in the live
            view and subtitle overlay.
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-2.5">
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

            <button
              type="button"
              onClick={() => setActivePage('live')}
              className="btn-secondary"
            >
              Open Live View
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {!modelReady && backendStatus.state !== 'error' && (
            <p className="mt-3 text-[12px] text-[#B45309]">
              Loading local fine-tuned Whisper Small model. Start Lecture will enable once ready.
            </p>
          )}
        </div>

        <div className="surface-panel p-5">
          <div className="flex items-center justify-between">
            <h3 className="section-heading">Subtitle Overlay</h3>
            <span className="text-[12px] text-[#666666]">
              {overlayOpen ? 'Visible' : 'Closed'}
            </span>
          </div>
          <p className="mt-1 text-[13px] text-[#666666]">
            Transparent always-on-top caption window designed to float above lecture slides.
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <button type="button" onClick={onToggleOverlay} className="btn-secondary">
              <Captions className="h-4 w-4" />
              {overlayOpen ? 'Close Overlay' : 'Open Overlay'}
            </button>

            <button
              type="button"
              onClick={onToggleClickThrough}
              disabled={!overlayOpen}
              className="btn-secondary"
            >
              <MousePointerClick className="h-3.5 w-3.5" />
              Click-Through: {overlaySettings.clickThrough ? 'On' : 'Off'}
              <span className="ml-1 rounded border border-[#DDDDDD] bg-[#F5F5F5] px-1.5 py-0.5 font-mono text-[10px] text-[#666666]">
                {clickThroughShortcutLabel}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleOverlayTheme}
              title="Switch overlay between Light and Dark contrast themes"
              className="btn-secondary"
            >
              {overlaySettings.theme === 'dark' ? (
                <>
                  <Sun className="h-3.5 w-3.5" />
                  Overlay: Dark
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5" />
                  Overlay: Light
                </>
              )}
            </button>
          </div>
        </div>
      </section>

      {/* Minimal Recent Sessions Summary */}
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="section-heading">Recent Sessions</h3>
          <button
            type="button"
            onClick={() => setActivePage('history')}
            className="text-[12px] font-medium text-[#111111] underline underline-offset-2 hover:text-[#555555]"
          >
            View All ({sessions.length})
          </button>
        </div>

        <div className="surface-panel overflow-hidden">
          {sessions.length === 0 ? (
            <div className="px-5 py-8 text-center text-[13px] text-[#888888]">
              No saved lecture transcripts yet. Record a session and click Save Transcript to store
              it locally.
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-[#DDDDDD] bg-[#F5F5F5] text-[11px] font-medium uppercase tracking-wide text-[#666666]">
                  <th className="px-4 py-2.5">Session</th>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Duration</th>
                  <th className="px-4 py-2.5">Device</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDDDDD]">
                {sessions.slice(0, 5).map((session) => (
                  <tr key={session.id} className="hover:bg-[#F5F5F5]">
                    <td className="max-w-[260px] truncate px-4 py-2.5 font-medium text-[#111111]">
                      {session.title}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-[#666666]">
                      {formatDateShort(session.created_at)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[12px] text-[#666666]">
                      {formatDuration(session.duration_s)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-[12px] uppercase text-[#666666]">
                      {session.device}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => onOpenSession(session.id)}
                        className="text-[12px] font-medium text-[#111111] underline underline-offset-2 hover:text-[#555555]"
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
};
