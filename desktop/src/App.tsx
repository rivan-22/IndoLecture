import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, X } from 'lucide-react';
import { enumerateMicrophones, MicrophoneAudioSource } from './audio/MicrophoneAudioSource';
import { SaveTranscriptModal } from './components/SaveTranscriptModal';
import { Sidebar } from './components/Sidebar';
import { DashboardPage } from './pages/DashboardPage';
import { HistoryPage, triggerTxtDownload } from './pages/HistoryPage';
import { LiveTranscriptionPage } from './pages/LiveTranscriptionPage';
import { SettingsPage } from './pages/SettingsPage';
import { backendApi } from './services/api';
import { BackendWsMessage, TranscriptionWsClient } from './services/wsClient';
import { useAppStore } from './store/useAppStore';
import { BufferConfig, OverlaySettings } from './types';

export const App: React.FC = () => {
  const activePage = useAppStore((s) => s.activePage);
  const platform = useAppStore((s) => s.platform);
  const backendStatus = useAppStore((s) => s.backendStatus);
  const wsState = useAppStore((s) => s.wsState);
  const isRecording = useAppStore((s) => s.isRecording);
  const confirmedSegments = useAppStore((s) => s.confirmedSegments);
  const provisionalText = useAppStore((s) => s.provisionalText);
  const recordingDurationS = useAppStore((s) => s.recordingDurationS);
  const clickThroughShortcutLabel = useAppStore((s) => s.clickThroughShortcutLabel);
  const errorBanner = useAppStore((s) => s.errorBanner);

  const [saveModalOpen, setSaveModalOpen] = useState(false);

  const wsRef = useRef<TranscriptionWsClient | null>(null);
  const audioSourceRef = useRef<MicrophoneAudioSource>(new MicrophoneAudioSource());

  const refreshSessions = useCallback(async () => {
    const store = useAppStore.getState();
    store.setSessionsLoading(true);
    try {
      const list = await backendApi.getSessions(store.backendStatus.url);
      store.setSessions(list);
    } catch {
      // Backend may still be booting
    } finally {
      store.setSessionsLoading(false);
    }
  }, []);

  const refreshAudioDevices = useCallback(async () => {
    try {
      const devices = await enumerateMicrophones();
      useAppStore.getState().setAudioDevices(devices);
    } catch {
      // Ignore enumerate failure prior to permission grant
    }
  }, []);

  const stopAudioCaptureOnly = useCallback(async () => {
    await audioSourceRef.current.stop();
    useAppStore.getState().setAudioLevel(0);
    useAppStore.getState().setIsRecording(false);
  }, []);

  useEffect(() => {
    document.body.classList.remove('overlay-shell');
    document.body.classList.add('app-shell');

    const bridge = window.indoLecture;
    const store = useAppStore.getState();

    if (bridge) {
      void bridge.getAppInfo().then((info) => {
        store.setPlatformInfo({
          platform: info.platform,
          arch: info.arch,
          clickThroughShortcut: info.clickThroughShortcut,
          clickThroughShortcutLabel: info.clickThroughShortcutLabel,
        });
      });
      void bridge.getBackendStatus().then((status) => {
        store.setBackendStatus(status);
      });
      void bridge.getMicStatus().then((status) => {
        store.setMicPermission(status);
      });
      // Push persisted overlay settings to Electron main process on startup
      void bridge.updateOverlaySettings(store.overlaySettings).then((snapshot) => {
        store.setOverlayState(snapshot.isOpen, snapshot.settings);
      });

      const offBackend = bridge.onBackendStatus((status) => {
        useAppStore.getState().setBackendStatus(status);
      });
      const offOverlay = bridge.onOverlayState((snapshot) => {
        useAppStore.getState().setOverlayState(snapshot.isOpen, snapshot.settings);
      });

      void refreshAudioDevices();

      return () => {
        offBackend();
        offOverlay();
      };
    } else {
      store.setMicPermission('prompt');
      void refreshAudioDevices();
      void fetch('http://127.0.0.1:8765/health')
        .then((r) => (r.ok ? r.json() : null))
        .then((h) => {
          if (!h) return;
          useAppStore.getState().setBackendStatus({
            ...useAppStore.getState().backendStatus,
            state: 'running',
            managedByApp: false,
            backendStatus: h.backend_status,
            modelStatus: h.model_status,
            device: h.device,
            cudaAvailable: Boolean(h.cuda_available),
            cudaDeviceName: h.cuda_device_name ?? null,
            mpsAvailable: Boolean(h.mps_available),
            modelPath: h.model_path,
            modelLoadTimeS: h.model_load_time_s,
            fallbackReason: h.fallback_reason,
            error: h.error,
          });
        })
        .catch(() => {});
    }
  }, [refreshAudioDevices]);

  useEffect(() => {
    const handleMessage = (msg: BackendWsMessage) => {
      const store = useAppStore.getState();
      switch (msg.event) {
        case 'model_status':
          store.patchModelStatusFromWs({
            status: msg.status,
            device: msg.device,
            cuda_available: msg.cuda_available,
            cuda_device_name: msg.cuda_device_name,
            mps_available: msg.mps_available,
            model_path: msg.model_path,
            model_load_time_s: msg.model_load_time_s,
            fallback_reason: msg.fallback_reason,
            error: msg.error,
          });
          break;
        case 'transcription':
          if (msg.type === 'final' && msg.text) {
            store.appendFinalSegment(
              msg.text,
              msg.timestamp ?? store.recordingDurationS,
              msg.inference_time_s
            );
          } else if (msg.type === 'partial') {
            store.setProvisionalText(msg.text ?? '', msg.inference_time_s);
          }
          break;
        case 'recording_stopped':
          store.setProvisionalText('');
          store.setIsRecording(false);
          break;
        case 'error':
          store.setErrorBanner(msg.message || 'Backend reported a transcription error.');
          break;
        default:
          break;
      }
    };

    const client = new TranscriptionWsClient({
      onStateChange: (state) => {
        const store = useAppStore.getState();
        store.setWsState(state);
        if ((state === 'disconnected' || state === 'reconnecting') && store.isRecording) {
          void stopAudioCaptureOnly();
          store.setErrorBanner('WebSocket connection lost during recording. Attempting to reconnect...');
        }
      },
      onMessage: handleMessage,
    });

    wsRef.current = client;
    return () => {
      client.disconnect();
      wsRef.current = null;
    };
  }, [stopAudioCaptureOnly]);

  useEffect(() => {
    if (backendStatus.state === 'running' && wsRef.current) {
      wsRef.current.connect(backendStatus.wsUrl);
      void refreshSessions();
    }
  }, [backendStatus.state, backendStatus.wsUrl, refreshSessions]);

  useEffect(() => {
    if (!isRecording) return;
    const interval = window.setInterval(() => {
      useAppStore.getState().incrementRecordingDuration();
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isRecording]);

  useEffect(() => {
    const bridge = window.indoLecture;
    if (!bridge) return;
    bridge.sendOverlaySubtitle({
      confirmedLines: confirmedSegments.slice(-8).map((s) => s.text),
      provisionalText,
      isRecording,
      connectionStatus: wsState,
      shortcutLabel: clickThroughShortcutLabel,
    });
  }, [confirmedSegments, provisionalText, isRecording, wsState, clickThroughShortcutLabel]);

  const handleRequestMicPermission = useCallback(async () => {
    const bridge = window.indoLecture;
    const store = useAppStore.getState();
    if (bridge && store.platform === 'darwin') {
      const res = await bridge.requestMicAccess();
      store.setMicPermission(res.status);
    } else {
      // On Windows/other OS, probe getUserMedia directly to verify OS privacy access and unlock device labels
      try {
        const probe = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        for (const track of probe.getTracks()) track.stop();
        store.setMicPermission('granted');
      } catch (err) {
        store.setMicPermission('denied');
        const msg = err instanceof Error ? err.message : String(err);
        store.setErrorBanner(
          `Microphone access unavailable (${msg}). Check your OS Privacy & Security → Microphone settings.`
        );
      }
    }
    await refreshAudioDevices();
  }, [refreshAudioDevices]);

  const handleStartLecture = useCallback(async () => {
    const store = useAppStore.getState();
    store.setErrorBanner(null);

    if (!wsRef.current?.isConnected()) {
      store.setErrorBanner('WebSocket is not connected to the local backend.');
      return;
    }

    if (window.indoLecture && store.platform === 'darwin' && store.micPermission !== 'granted') {
      const res = await window.indoLecture.requestMicAccess();
      store.setMicPermission(res.status);
      if (!res.granted) {
        store.setErrorBanner(
          'Microphone permission denied. Open macOS System Settings → Privacy & Security → Microphone to allow access.'
        );
        return;
      }
    }

    try {
      const started = await audioSourceRef.current.start({
        deviceId: store.selectedDeviceId,
        targetSampleRate: 16000,
        onChunk: (chunk) => {
          useAppStore.getState().setAudioLevel(chunk.rms);
          wsRef.current?.sendPcmChunk(chunk.pcm16Buffer);
        },
        onError: (err) => {
          useAppStore.getState().setErrorBanner(err.message);
        },
      });

      store.setMicPermission('granted');
      store.setActualInputSampleRate(started.actualInputSampleRate);
      wsRef.current.sendStartRecording(started.outputSampleRate, store.bufferConfig);
      store.setIsRecording(true);
      store.setActivePage('live');
      await refreshAudioDevices();
    } catch (err) {
      await stopAudioCaptureOnly();
      const message = err instanceof Error ? err.message : String(err);
      if (message.toLowerCase().includes('permission') || message.toLowerCase().includes('notallowed')) {
        store.setMicPermission('denied');
      }
      store.setErrorBanner(`Unable to capture microphone audio: ${message}`);
    }
  }, [refreshAudioDevices, stopAudioCaptureOnly]);

  const handleStopLecture = useCallback(async () => {
    await stopAudioCaptureOnly();
    wsRef.current?.sendStopRecording();
  }, [stopAudioCaptureOnly]);

  const handleToggleOverlay = useCallback(async () => {
    const bridge = window.indoLecture;
    if (!bridge) return;
    const store = useAppStore.getState();
    if (store.overlayOpen) {
      const snap = await bridge.closeOverlay();
      store.setOverlayState(snap.isOpen, snap.settings);
    } else {
      const snap = await bridge.openOverlay(store.overlaySettings);
      store.setOverlayState(snap.isOpen, snap.settings);
      bridge.sendOverlaySubtitle({
        confirmedLines: store.confirmedSegments.slice(-8).map((s) => s.text),
        provisionalText: store.provisionalText,
        isRecording: store.isRecording,
        connectionStatus: store.wsState,
        shortcutLabel: store.clickThroughShortcutLabel,
      });
    }
  }, []);

  const handleToggleClickThrough = useCallback(async () => {
    const bridge = window.indoLecture;
    if (!bridge) return;
    const snap = await bridge.toggleOverlayClickThrough();
    useAppStore.getState().setOverlayState(snap.isOpen, snap.settings);
  }, []);

  const handleUpdateOverlaySettings = useCallback(async (patch: Partial<OverlaySettings>) => {
    const store = useAppStore.getState();
    store.updateOverlaySettingsLocal(patch);
    if (window.indoLecture) {
      const snap = await window.indoLecture.updateOverlaySettings(patch);
      store.setOverlayState(snap.isOpen, snap.settings);
    }
  }, []);

  const handleToggleOverlayTheme = useCallback(async () => {
    const current = useAppStore.getState().overlaySettings.theme;
    const nextPatch: Partial<OverlaySettings> =
      current === 'dark'
        ? { theme: 'light', textColor: '#111111', backgroundOpacity: 0.92 }
        : { theme: 'dark', textColor: '#FFFFFF', backgroundOpacity: 0.85 };
    await handleUpdateOverlaySettings(nextPatch);
  }, [handleUpdateOverlaySettings]);

  const handleUpdateBufferConfig = useCallback(async (patch: Partial<BufferConfig>) => {
    const store = useAppStore.getState();
    store.updateBufferConfigLocal(patch);
    wsRef.current?.sendUpdateConfig(patch);
    try {
      await backendApi.updateBackendConfig(patch, store.backendStatus.url);
    } catch {
      // Backend receives config on next start_recording
    }
  }, []);

  const handleRestartBackend = useCallback(async () => {
    const bridge = window.indoLecture;
    if (!bridge) return;
    useAppStore.getState().setErrorBanner(null);
    await stopAudioCaptureOnly();
    const status = await bridge.restartBackend();
    useAppStore.getState().setBackendStatus(status);
  }, [stopAudioCaptureOnly]);

  const handleSaveTranscript = useCallback(
    async (title: string) => {
      const store = useAppStore.getState();
      const saved = await backendApi.saveSession(
        {
          title,
          duration_s: store.recordingDurationS,
          device: store.backendStatus.device,
          segments: store.confirmedSegments.map((s) => ({
            text: s.text,
            timestamp_s: s.timestamp,
          })),
        },
        store.backendStatus.url
      );
      setSaveModalOpen(false);
      await refreshSessions();
      store.setSelectedSession(saved);
      store.setActivePage('history');
    },
    [refreshSessions]
  );

  const handleSelectSession = useCallback(async (sessionId: number) => {
    const store = useAppStore.getState();
    try {
      const detail = await backendApi.getSession(sessionId, store.backendStatus.url);
      store.setSelectedSession(detail);
      store.setActivePage('history');
    } catch (err) {
      store.setErrorBanner(err instanceof Error ? err.message : 'Failed to load session.');
    }
  }, []);

  const handleExportSession = useCallback(async (sessionId: number) => {
    const store = useAppStore.getState();
    try {
      const detail = await backendApi.getSession(sessionId, store.backendStatus.url);
      triggerTxtDownload(detail);
    } catch (err) {
      store.setErrorBanner(err instanceof Error ? err.message : 'Failed to export session.');
    }
  }, []);

  const handleDeleteSession = useCallback(
    async (sessionId: number) => {
      const store = useAppStore.getState();
      await backendApi.deleteSession(sessionId, store.backendStatus.url);
      if (store.selectedSession?.id === sessionId) {
        store.setSelectedSession(null);
      }
      await refreshSessions();
    },
    [refreshSessions]
  );

  const defaultLectureTitle = `Kuliah ${new Date().toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })}`;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#FFFFFF] text-[#111111]">
      <Sidebar />

      <div className="flex min-w-0 flex-1 flex-col bg-[#FFFFFF]">
        {/* Subtle macOS hiddenInset drag bar; Windows uses its native title bar */}
        {platform === 'darwin' && (
          <div className="drag-region h-8 shrink-0 border-b border-[#EEEEEE] bg-[#FFFFFF]" />
        )}

        {errorBanner && (
          <div className="flex items-center justify-between gap-3 border-b border-[#FECACA] bg-[#FEF2F2] px-5 py-2.5 text-[12px] text-[#991B1B]">
            <span className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-[#B91C1C]" />
              {errorBanner}
            </span>
            <button
              type="button"
              onClick={() => useAppStore.getState().setErrorBanner(null)}
              aria-label="Dismiss alert"
              className="rounded-[4px] p-1 hover:bg-[#FEE2E2]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <main className="min-h-0 flex-1 overflow-y-auto bg-[#FFFFFF]">
          {activePage === 'dashboard' && (
            <DashboardPage
              onStartLecture={handleStartLecture}
              onStopLecture={handleStopLecture}
              onToggleOverlay={handleToggleOverlay}
              onToggleClickThrough={handleToggleClickThrough}
              onToggleOverlayTheme={handleToggleOverlayTheme}
              onRequestMicPermission={handleRequestMicPermission}
              onRestartBackend={handleRestartBackend}
              onOpenSession={handleSelectSession}
            />
          )}

          {activePage === 'live' && (
            <LiveTranscriptionPage
              onStartLecture={handleStartLecture}
              onStopLecture={handleStopLecture}
              onOpenSaveModal={() => setSaveModalOpen(true)}
              onToggleOverlay={handleToggleOverlay}
            />
          )}

          {activePage === 'history' && (
            <HistoryPage
              onRefresh={refreshSessions}
              onSelectSession={handleSelectSession}
              onExportSession={handleExportSession}
              onDeleteSession={handleDeleteSession}
            />
          )}

          {activePage === 'settings' && (
            <SettingsPage
              onRefreshDevices={refreshAudioDevices}
              onUpdateOverlaySettings={handleUpdateOverlaySettings}
              onUpdateBufferConfig={handleUpdateBufferConfig}
            />
          )}
        </main>
      </div>

      <SaveTranscriptModal
        open={saveModalOpen}
        defaultTitle={defaultLectureTitle}
        segmentCount={confirmedSegments.length}
        durationS={recordingDurationS}
        onCancel={() => setSaveModalOpen(false)}
        onConfirm={handleSaveTranscript}
      />
    </div>
  );
};
