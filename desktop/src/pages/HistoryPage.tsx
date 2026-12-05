import React, { useState } from 'react';
import { Check, Copy, Download, Eye, RefreshCw, Trash2, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { SessionDetail } from '../types';

interface HistoryPageProps {
  onRefresh: () => Promise<void>;
  onSelectSession: (sessionId: number) => Promise<void>;
  onExportSession: (sessionId: number) => Promise<void>;
  onDeleteSession: (sessionId: number) => Promise<void>;
}

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function triggerTxtDownload(session: SessionDetail): void {
  const lines = [
    `IndoLecture Caption — ${session.title}`,
    `Date: ${formatDate(session.created_at)}`,
    `Duration: ${formatDuration(session.duration_s)} | Device: ${session.device}`,
    '------------------------------------------------------------',
    '',
    ...(session.segments.length > 0
      ? session.segments.map((seg) => `[${formatDuration(seg.timestamp_s)}] ${seg.text}`)
      : [session.full_text]),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${session.title.replace(/[^a-zA-Z0-9_-]+/g, '_')}.txt`;
  a.click();
  URL.revokeObjectURL(url);
}

export const HistoryPage: React.FC<HistoryPageProps> = ({
  onRefresh,
  onSelectSession,
  onExportSession,
  onDeleteSession,
}) => {
  const sessions = useAppStore((s) => s.sessions);
  const selectedSession = useAppStore((s) => s.selectedSession);
  const setSelectedSession = useAppStore((s) => s.setSelectedSession);
  const sessionsLoading = useAppStore((s) => s.sessionsLoading);
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!selectedSession) return;
    await navigator.clipboard.writeText(selectedSession.full_text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="flex h-full flex-col bg-[#FFFFFF] p-7">
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-[#DDDDDD] pb-5">
        <div>
          <h2 className="page-title">History</h2>
          <p className="mt-1 text-[13px] text-[#666666]">
            Saved Indonesian lecture transcripts stored locally in SQLite.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={sessionsLoading}
          className="btn-secondary"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${sessionsLoading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </header>

      {/* Formal Academic Table */}
      <div className="mt-5 flex min-h-0 flex-1 flex-col gap-5">
        <div
          className={`surface-panel overflow-auto ${selectedSession ? 'max-h-[42%] shrink-0' : 'flex-1'}`}
        >
          {sessions.length === 0 ? (
            <div className="px-6 py-16 text-center text-[13px] text-[#888888]">
              No saved transcription sessions found. Record a lecture and save it to view history
              here.
            </div>
          ) : (
            <table className="w-full border-collapse text-left text-[13px]">
              <thead className="sticky top-0 z-10 border-b border-[#DDDDDD] bg-[#F5F5F5] text-[11px] font-medium uppercase tracking-wide text-[#666666]">
                <tr>
                  <th className="px-4 py-2.5">Session Title</th>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Duration</th>
                  <th className="px-4 py-2.5">Transcript Preview</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DDDDDD]">
                {sessions.map((item) => {
                  const isSelected = selectedSession?.id === item.id;
                  return (
                    <tr
                      key={item.id}
                      className={isSelected ? 'bg-[#F5F5F5]' : 'hover:bg-[#FAFAFA]'}
                    >
                      <td className="max-w-[220px] truncate px-4 py-3 font-medium text-[#111111]">
                        <button
                          type="button"
                          onClick={() => void onSelectSession(item.id)}
                          className="w-full truncate text-left hover:underline"
                        >
                          {item.title}
                        </button>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-[12px] text-[#666666]">
                        {formatDate(item.created_at)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[12px] text-[#666666]">
                        {formatDuration(item.duration_s)}
                      </td>
                      <td className="max-w-[320px] truncate px-4 py-3 text-[12px] text-[#666666]">
                        {item.preview || '—'}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void onSelectSession(item.id)}
                            title="View transcript"
                            className="inline-flex items-center gap-1 rounded-[4px] border border-[#DDDDDD] bg-[#FFFFFF] px-2 py-1 text-[12px] text-[#111111] hover:bg-[#EEEEEE]"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            View
                          </button>
                          <button
                            type="button"
                            onClick={() => void onExportSession(item.id)}
                            title="Export as .txt"
                            className="inline-flex items-center gap-1 rounded-[4px] border border-[#DDDDDD] bg-[#FFFFFF] px-2 py-1 text-[12px] text-[#111111] hover:bg-[#EEEEEE]"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Export
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeleteSession(item.id)}
                            title="Delete session"
                            className="inline-flex items-center rounded-[4px] border border-[#DDDDDD] bg-[#FFFFFF] p-1 text-[#666666] hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#B91C1C]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Selected Session Reader */}
        {selectedSession && (
          <div className="surface-panel flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#DDDDDD] bg-[#F5F5F5] px-5 py-3">
              <div className="min-w-0">
                <h3 className="truncate text-[15px] font-semibold text-[#111111]">
                  {selectedSession.title}
                </h3>
                <p className="mt-0.5 text-[12px] text-[#666666]">
                  {formatDate(selectedSession.created_at)} · {formatDuration(selectedSession.duration_s)} ·{' '}
                  <span className="uppercase">{selectedSession.device}</span> ·{' '}
                  {selectedSession.segments.length} segments
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button type="button" onClick={handleCopy} className="btn-secondary">
                  {copied ? <Check className="h-3.5 w-3.5 text-[#15803D]" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied' : 'Copy Text'}
                </button>
                <button
                  type="button"
                  onClick={() => triggerTxtDownload(selectedSession)}
                  className="btn-primary"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export .txt
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedSession(null)}
                  aria-label="Close transcript viewer"
                  className="rounded-[4px] p-1.5 text-[#666666] hover:bg-[#EEEEEE] hover:text-[#111111]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto bg-[#FFFFFF] px-6 py-5">
              {selectedSession.segments.length > 0 ? (
                selectedSession.segments.map((seg) => (
                  <div key={seg.id} className="flex items-baseline gap-4">
                    <span className="w-12 shrink-0 font-mono text-[11px] text-[#888888]">
                      {formatDuration(seg.timestamp_s)}
                    </span>
                    <p className="text-[15px] leading-relaxed text-[#111111]">{seg.text}</p>
                  </div>
                ))
              ) : (
                <p className="text-[15px] leading-relaxed text-[#111111]">
                  {selectedSession.full_text || 'Empty transcript.'}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
