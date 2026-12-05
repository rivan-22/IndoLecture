import React from 'react';
import { Moon, RefreshCw, Sun } from 'lucide-react';
import { formatDeviceLabel } from '../components/Sidebar';
import { useAppStore } from '../store/useAppStore';
import { BufferConfig, OverlayPosition, OverlaySettings, OverlayTheme } from '../types';

interface SettingsPageProps {
  onRefreshDevices: () => Promise<void>;
  onUpdateOverlaySettings: (patch: Partial<OverlaySettings>) => Promise<void>;
  onUpdateBufferConfig: (patch: Partial<BufferConfig>) => Promise<void>;
}

const TEXT_COLOR_PRESETS = [
  { label: 'Black', value: '#111111' },
  { label: 'Dark Gray', value: '#333333' },
  { label: 'White', value: '#FFFFFF' },
  { label: 'High-Contrast Yellow', value: '#FDE047' },
];

export const SettingsPage: React.FC<SettingsPageProps> = ({
  onRefreshDevices,
  onUpdateOverlaySettings,
  onUpdateBufferConfig,
}) => {
  const audioDevices = useAppStore((s) => s.audioDevices);
  const selectedDeviceId = useAppStore((s) => s.selectedDeviceId);
  const setSelectedDeviceId = useAppStore((s) => s.setSelectedDeviceId);
  const micPermission = useAppStore((s) => s.micPermission);
  const overlaySettings = useAppStore((s) => s.overlaySettings);
  const bufferConfig = useAppStore((s) => s.bufferConfig);
  const backendStatus = useAppStore((s) => s.backendStatus);
  const platform = useAppStore((s) => s.platform);
  const arch = useAppStore((s) => s.arch);
  const clickThroughShortcutLabel = useAppStore((s) => s.clickThroughShortcutLabel);

  const applyOverlayTheme = (theme: OverlayTheme) => {
    if (theme === 'light') {
      void onUpdateOverlaySettings({
        theme: 'light',
        textColor: '#111111',
        backgroundOpacity: 0.92,
      });
    } else {
      void onUpdateOverlaySettings({
        theme: 'dark',
        textColor: '#FFFFFF',
        backgroundOpacity: 0.85,
      });
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-8 p-7">
      <header className="border-b border-[#DDDDDD] pb-5">
        <h2 className="page-title">Settings</h2>
        <p className="mt-1 text-[13px] text-[#666666]">
          Configure microphone input, subtitle overlay appearance, rolling buffer parameters, and
          local inference settings.
        </p>
      </header>

      {/* 1. Microphone Input */}
      <section className="space-y-4 border-b border-[#DDDDDD] pb-7">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="section-heading">Microphone</h3>
            <p className="mt-0.5 text-[12px] text-[#666666]">
              Permission status: <span className="font-medium text-[#111111]">{micPermission}</span>
            </p>
          </div>
          <button type="button" onClick={onRefreshDevices} className="btn-secondary">
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh Devices
          </button>
        </div>

        <div className="max-w-xl">
          <label htmlFor="mic-select" className="block text-[12px] font-medium text-[#111111]">
            Input Device
          </label>
          <select
            id="mic-select"
            value={selectedDeviceId}
            onChange={(e) => setSelectedDeviceId(e.target.value)}
            className="field-control mt-1.5"
          >
            <option value="default">System Default Microphone</option>
            {audioDevices.map((device) => (
              <option key={device.deviceId} value={device.deviceId}>
                {device.label}
              </option>
            ))}
          </select>
          <p className="mt-1.5 text-[12px] text-[#888888]">
            Captured via AudioWorklet and resampled with an anti-aliased FIR filter to 16 kHz mono
            PCM16. System audio capture is not included in this version.
          </p>
        </div>
      </section>

      {/* 2. Subtitle Overlay */}
      <section className="space-y-5 border-b border-[#DDDDDD] pb-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="section-heading">Subtitle Overlay</h3>
            <p className="mt-0.5 text-[12px] text-[#666666]">
              Click-through shortcut:{' '}
              <span className="font-mono text-[#111111]">{clickThroughShortcutLabel}</span>
            </p>
          </div>

          {/* One-click Light / Dark Overlay Theme Switcher */}
          <div className="inline-flex rounded-[6px] border border-[#DDDDDD] bg-[#F5F5F5] p-0.5">
            <button
              type="button"
              onClick={() => applyOverlayTheme('light')}
              className={`inline-flex items-center gap-1.5 rounded-[4px] px-3 py-1.5 text-[12px] font-medium transition-colors ${
                overlaySettings.theme === 'light'
                  ? 'bg-[#FFFFFF] text-[#111111] ring-1 ring-inset ring-[#DDDDDD]'
                  : 'text-[#666666] hover:text-[#111111]'
              }`}
            >
              <Sun className="h-3.5 w-3.5" />
              Light (Default)
            </button>
            <button
              type="button"
              onClick={() => applyOverlayTheme('dark')}
              className={`inline-flex items-center gap-1.5 rounded-[4px] px-3 py-1.5 text-[12px] font-medium transition-colors ${
                overlaySettings.theme === 'dark'
                  ? 'bg-[#171717] text-[#FFFFFF]'
                  : 'text-[#666666] hover:text-[#111111]'
              }`}
            >
              <Moon className="h-3.5 w-3.5" />
              Dark Mode
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2">
          <div>
            <div className="flex justify-between text-[13px]">
              <span className="text-[#111111]">Subtitle Font Size</span>
              <span className="font-mono text-[12px] text-[#666666]">{overlaySettings.fontSize}px</span>
            </div>
            <input
              type="range"
              min={18}
              max={52}
              step={2}
              value={overlaySettings.fontSize}
              onChange={(e) => void onUpdateOverlaySettings({ fontSize: Number(e.target.value) })}
              className="mt-2 w-full"
            />
          </div>

          <div>
            <div className="flex justify-between text-[13px]">
              <span className="text-[#111111]">Background Opacity</span>
              <span className="font-mono text-[12px] text-[#666666]">
                {Math.round(overlaySettings.backgroundOpacity * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0.2}
              max={0.98}
              step={0.02}
              value={overlaySettings.backgroundOpacity}
              onChange={(e) =>
                void onUpdateOverlaySettings({ backgroundOpacity: Number(e.target.value) })
              }
              className="mt-2 w-full"
            />
          </div>

          <div>
            <div className="flex justify-between text-[13px]">
              <span className="text-[#111111]">Maximum Displayed Lines</span>
              <span className="font-mono text-[12px] text-[#666666]">
                {overlaySettings.maxLines} lines
              </span>
            </div>
            <input
              type="range"
              min={1}
              max={5}
              step={1}
              value={overlaySettings.maxLines}
              onChange={(e) => void onUpdateOverlaySettings({ maxLines: Number(e.target.value) })}
              className="mt-2 w-full"
            />
          </div>

          <div>
            <span className="block text-[13px] text-[#111111]">Default Position</span>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {(['bottom', 'top', 'custom'] as OverlayPosition[]).map((pos) => (
                <button
                  key={pos}
                  type="button"
                  onClick={() => void onUpdateOverlaySettings({ position: pos })}
                  className={`rounded-[5px] border py-1.5 text-[12px] font-medium capitalize transition-colors ${
                    overlaySettings.position === pos
                      ? 'border-[#171717] bg-[#171717] text-[#FFFFFF]'
                      : 'border-[#DDDDDD] bg-[#FFFFFF] text-[#666666] hover:bg-[#EEEEEE] hover:text-[#111111]'
                  }`}
                >
                  {pos}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex justify-between text-[13px]">
              <span className="text-[#111111]">Overlay Width</span>
              <span className="font-mono text-[12px] text-[#666666]">{overlaySettings.width}px</span>
            </div>
            <input
              type="range"
              min={480}
              max={1360}
              step={20}
              value={overlaySettings.width}
              onChange={(e) => void onUpdateOverlaySettings({ width: Number(e.target.value) })}
              className="mt-2 w-full"
            />
          </div>

          <div>
            <div className="flex justify-between text-[13px]">
              <span className="text-[#111111]">Overlay Height</span>
              <span className="font-mono text-[12px] text-[#666666]">{overlaySettings.height}px</span>
            </div>
            <input
              type="range"
              min={104}
              max={340}
              step={8}
              value={overlaySettings.height}
              onChange={(e) => void onUpdateOverlaySettings({ height: Number(e.target.value) })}
              className="mt-2 w-full"
            />
          </div>
        </div>

        <div>
          <span className="block text-[13px] text-[#111111]">Subtitle Text Color</span>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {TEXT_COLOR_PRESETS.map((preset) => {
              const active = overlaySettings.textColor.toLowerCase() === preset.value.toLowerCase();
              return (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => void onUpdateOverlaySettings({ textColor: preset.value })}
                  className={`inline-flex items-center gap-2 rounded-[5px] border px-3 py-1.5 text-[12px] transition-colors ${
                    active
                      ? 'border-[#171717] bg-[#F5F5F5] font-medium text-[#111111]'
                      : 'border-[#DDDDDD] bg-[#FFFFFF] text-[#666666] hover:bg-[#EEEEEE]'
                  }`}
                >
                  <span
                    style={{ backgroundColor: preset.value }}
                    className="h-3 w-3 rounded-full border border-[#CCCCCC]"
                  />
                  {preset.label}
                </button>
              );
            })}
            <input
              type="color"
              aria-label="Custom subtitle color"
              value={overlaySettings.textColor}
              onChange={(e) => void onUpdateOverlaySettings({ textColor: e.target.value })}
              className="h-8 w-10 cursor-pointer rounded-[5px] border border-[#DDDDDD] bg-[#FFFFFF] p-0.5"
            />
          </div>
        </div>
      </section>

      {/* 3. Audio Buffering Parameters */}
      <section className="space-y-4 border-b border-[#DDDDDD] pb-7">
        <div>
          <h3 className="section-heading">Audio Buffering</h3>
          <p className="mt-0.5 text-[12px] text-[#666666]">
            Controls rolling-window near-real-time Whisper transcription stability and latency.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2">
          <div>
            <div className="flex justify-between text-[13px]">
              <span className="text-[#111111]">Rolling Buffer Window</span>
              <span className="font-mono text-[12px] text-[#666666]">
                {bufferConfig.buffer_duration_s.toFixed(1)}s
              </span>
            </div>
            <input
              type="range"
              min={6}
              max={20}
              step={1}
              value={bufferConfig.buffer_duration_s}
              onChange={(e) =>
                void onUpdateBufferConfig({ buffer_duration_s: Number(e.target.value) })
              }
              className="mt-2 w-full"
            />
          </div>

          <div>
            <div className="flex justify-between text-[13px]">
              <span className="text-[#111111]">Overlap Duration</span>
              <span className="font-mono text-[12px] text-[#666666]">
                {bufferConfig.overlap_duration_s.toFixed(1)}s
              </span>
            </div>
            <input
              type="range"
              min={1.0}
              max={5.0}
              step={0.5}
              value={bufferConfig.overlap_duration_s}
              onChange={(e) =>
                void onUpdateBufferConfig({ overlap_duration_s: Number(e.target.value) })
              }
              className="mt-2 w-full"
            />
          </div>

          <div>
            <div className="flex justify-between text-[13px]">
              <span className="text-[#111111]">Update Interval</span>
              <span className="font-mono text-[12px] text-[#666666]">
                {bufferConfig.update_interval_s.toFixed(1)}s
              </span>
            </div>
            <input
              type="range"
              min={0.8}
              max={3.0}
              step={0.2}
              value={bufferConfig.update_interval_s}
              onChange={(e) =>
                void onUpdateBufferConfig({ update_interval_s: Number(e.target.value) })
              }
              className="mt-2 w-full"
            />
          </div>

          <div>
            <div className="flex justify-between text-[13px]">
              <span className="text-[#111111]">Pause Commit Delay</span>
              <span className="font-mono text-[12px] text-[#666666]">
                {bufferConfig.silence_commit_s.toFixed(1)}s
              </span>
            </div>
            <input
              type="range"
              min={0.6}
              max={3.0}
              step={0.2}
              value={bufferConfig.silence_commit_s}
              onChange={(e) =>
                void onUpdateBufferConfig({ silence_commit_s: Number(e.target.value) })
              }
              className="mt-2 w-full"
            />
          </div>
        </div>
      </section>

      {/* 4. Backend & Inference Information */}
      <section className="space-y-4">
        <h3 className="section-heading">Backend &amp; Inference Information</h3>

        <div className="surface-panel overflow-hidden">
          <dl className="divide-y divide-[#DDDDDD] text-[13px]">
            <div className="grid grid-cols-3 gap-4 px-4 py-2.5">
              <dt className="text-[#666666]">Active Compute Device</dt>
              <dd className="col-span-2 font-medium text-[#111111]">
                {formatDeviceLabel(backendStatus.device)}
                {backendStatus.cudaDeviceName ? ` (${backendStatus.cudaDeviceName})` : ''}
              </dd>
            </div>
            <div className="grid grid-cols-3 gap-4 px-4 py-2.5">
              <dt className="text-[#666666]">Hardware Accelerators</dt>
              <dd className="col-span-2 text-[#111111]">
                CUDA: {backendStatus.cudaAvailable ? 'Available' : 'Unavailable'} · Apple MPS:{' '}
                {backendStatus.mpsAvailable ? 'Available' : 'Unavailable'}
              </dd>
            </div>
            <div className="grid grid-cols-3 gap-4 px-4 py-2.5">
              <dt className="text-[#666666]">Platform</dt>
              <dd className="col-span-2 font-mono text-[12px] text-[#111111]">
                {platform} ({arch || 'unknown'}) · Backend {backendStatus.url}
              </dd>
            </div>
            <div className="grid grid-cols-3 gap-4 px-4 py-2.5">
              <dt className="text-[#666666]">Local Model Path</dt>
              <dd className="col-span-2 break-all font-mono text-[12px] text-[#111111]">
                {backendStatus.modelPath || 'Detecting...'}
              </dd>
            </div>
            {backendStatus.fallbackReason && (
              <div className="grid grid-cols-3 gap-4 bg-[#FFFBEB] px-4 py-2.5">
                <dt className="text-[#B45309]">Fallback Notice</dt>
                <dd className="col-span-2 text-[#92400E]">{backendStatus.fallbackReason}</dd>
              </div>
            )}
          </dl>
        </div>
      </section>
    </div>
  );
};
