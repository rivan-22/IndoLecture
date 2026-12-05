import React, { useEffect, useMemo, useState } from 'react';
import { DEFAULT_OVERLAY_SETTINGS } from '../store/useAppStore';
import { OverlaySettings, OverlaySubtitlePayload } from '../types';

export const OverlayPage: React.FC = () => {
  const [settings, setSettings] = useState<OverlaySettings>(DEFAULT_OVERLAY_SETTINGS);
  const [shortcutLabel, setShortcutLabel] = useState<string>(
    navigator.userAgent.includes('Windows') ? 'Ctrl+Shift+T' : '⌘⇧T'
  );
  const [subtitle, setSubtitle] = useState<OverlaySubtitlePayload>({
    confirmedLines: [],
    provisionalText: '',
    isRecording: false,
    connectionStatus: 'connected',
  });

  useEffect(() => {
    document.body.classList.remove('app-shell');
    document.body.classList.add('overlay-shell');

    const bridge = window.indoLecture;
    if (!bridge) return;

    void bridge.getAppInfo().then((info) => {
      setShortcutLabel(info.clickThroughShortcutLabel);
    });
    void bridge.getOverlayState().then((snapshot) => {
      setSettings(snapshot.settings);
    });

    const offSettings = bridge.onOverlaySettings((next) => setSettings(next));
    const offSubtitle = bridge.onOverlaySubtitle((payload) => {
      setSubtitle(payload);
      if (payload.shortcutLabel) {
        setShortcutLabel(payload.shortcutLabel);
      }
    });

    return () => {
      offSettings();
      offSubtitle();
    };
  }, []);

  const displayLines = useMemo(() => {
    const confirmed = subtitle.confirmedLines.filter((l) => l.trim().length > 0);
    const prov = subtitle.provisionalText.trim();
    const maxLines = Math.max(1, Math.min(6, settings.maxLines));

    if (confirmed.length === 0 && !prov) {
      return [];
    }

    const items: Array<{ text: string; provisional: boolean }> = confirmed.map((text) => ({
      text,
      provisional: false,
    }));
    if (prov) {
      items.push({ text: prov, provisional: true });
    }
    return items.slice(-maxLines);
  }, [subtitle.confirmedLines, subtitle.provisionalText, settings.maxLines]);

  const isDark = settings.theme === 'dark';
  const clampedOpacity = Math.max(0.2, Math.min(0.98, settings.backgroundOpacity));
  const bgRgba = isDark
    ? `rgba(17, 17, 17, ${clampedOpacity})`
    : `rgba(255, 255, 255, ${clampedOpacity})`;
  const provisionalColor = isDark ? '#CCCCCC' : '#555555';
  const borderColor = isDark
    ? settings.clickThrough
      ? 'rgba(255, 255, 255, 0.14)'
      : 'rgba(255, 255, 255, 0.45)'
    : settings.clickThrough
      ? 'rgba(17, 17, 17, 0.14)'
      : 'rgba(17, 17, 17, 0.40)';

  const interactive = !settings.clickThrough;

  return (
    <div className="no-drag flex h-screen w-screen flex-col justify-end p-2.5">
      <div
        style={{
          backgroundColor: bgRgba,
          borderColor,
          borderWidth: '1px',
          borderStyle: 'solid',
        }}
        className={`flex max-h-full w-full flex-col justify-center rounded-[6px] px-6 py-3.5 ${
          interactive ? 'drag-region' : ''
        }`}
      >
        {interactive && (
          <div
            style={{ color: isDark ? '#A3A3A3' : '#666666' }}
            className="mb-1.5 text-center text-[10px] font-medium tracking-wide"
          >
            Drag to position · Resize edges · {shortcutLabel} for click-through
          </div>
        )}

        <div className="space-y-1 text-center">
          {displayLines.length === 0 ? (
            <p
              style={{
                fontSize: `${Math.max(15, Math.round(settings.fontSize * 0.72))}px`,
                color: settings.textColor,
                opacity: 0.7,
              }}
              className="font-normal leading-snug"
            >
              {subtitle.isRecording
                ? 'Mendengarkan kuliah...'
                : 'IndoLecture Caption — Siap menampilkan subtitle'}
            </p>
          ) : (
            displayLines.map((line, index) => (
              <p
                key={`${index}-${line.provisional ? 'p' : 'f'}`}
                style={{
                  fontSize: `${settings.fontSize}px`,
                  color: line.provisional ? provisionalColor : settings.textColor,
                }}
                className={`leading-snug tracking-tight ${
                  line.provisional ? 'italic font-normal' : 'font-medium'
                }`}
              >
                {line.text}
              </p>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
