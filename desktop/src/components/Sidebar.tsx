import React from 'react';
import { Clock, LayoutDashboard, Radio, Settings } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { PageId } from '../types';

const NAV_ITEMS: Array<{ id: PageId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'live', label: 'Live Transcription', icon: Radio },
  { id: 'history', label: 'History', icon: Clock },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function formatDeviceLabel(device: string): string {
  if (device === 'cuda') return 'NVIDIA CUDA';
  if (device === 'mps') return 'Apple MPS';
  if (device === 'cpu') return 'CPU';
  return 'Initializing';
}

export const Sidebar: React.FC = () => {
  const activePage = useAppStore((s) => s.activePage);
  const setActivePage = useAppStore((s) => s.setActivePage);
  const platform = useAppStore((s) => s.platform);
  const isRecording = useAppStore((s) => s.isRecording);
  const backendStatus = useAppStore((s) => s.backendStatus);
  const wsState = useAppStore((s) => s.wsState);

  const isMac = platform === 'darwin';

  return (
    <aside className="flex h-full w-56 shrink-0 flex-col border-r border-[#DDDDDD] bg-[#F5F5F5]">
      {/* macOS hiddenInset traffic light clearance only on macOS */}
      {isMac && <div className="drag-region h-10 shrink-0" />}

      <div className={`border-b border-[#DDDDDD] px-5 ${isMac ? 'pb-4 pt-1' : 'py-5'}`}>
        <h1 className="text-[15px] font-semibold tracking-[-0.01em] text-[#111111]">
          IndoLecture Caption
        </h1>
        <p className="mt-0.5 text-[11px] text-[#666666]">Local Indonesian ASR</p>
      </div>

      <nav className="flex-1 space-y-0.5 px-3 py-4" aria-label="Main navigation">
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const active = activePage === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActivePage(id)}
              className={`no-drag flex w-full items-center justify-between rounded-[5px] px-3 py-2 text-[13px] transition-colors ${
                active
                  ? 'bg-[#FFFFFF] font-medium text-[#111111] ring-1 ring-inset ring-[#DDDDDD]'
                  : 'font-normal text-[#555555] hover:bg-[#EEEEEE] hover:text-[#111111]'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className={`h-4 w-4 ${active ? 'text-[#111111]' : 'text-[#666666]'}`} />
                {label}
              </span>
              {id === 'live' && isRecording && (
                <span className="h-2 w-2 rounded-full bg-[#B91C1C]" title="Recording active" />
              )}
            </button>
          );
        })}
      </nav>

      <div className="border-t border-[#DDDDDD] px-5 py-4 text-[12px]">
        <div className="flex items-center justify-between py-1">
          <span className="text-[#666666]">Device</span>
          <span className="font-medium text-[#111111]">{formatDeviceLabel(backendStatus.device)}</span>
        </div>
        <div className="flex items-center justify-between py-1">
          <span className="text-[#666666]">Model</span>
          <span className="font-mono text-[11px] text-[#111111]">whisper-small-id</span>
        </div>
        <div className="flex items-center justify-between py-1">
          <span className="text-[#666666]">Stream</span>
          <span className="capitalize text-[#111111]">{wsState}</span>
        </div>
      </div>
    </aside>
  );
};
