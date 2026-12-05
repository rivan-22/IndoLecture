import React, { useEffect, useState } from 'react';
import { Save, X } from 'lucide-react';

interface SaveTranscriptModalProps {
  open: boolean;
  defaultTitle: string;
  segmentCount: number;
  durationS: number;
  onCancel: () => void;
  onConfirm: (title: string) => Promise<void>;
}

export const SaveTranscriptModal: React.FC<SaveTranscriptModalProps> = ({
  open,
  defaultTitle,
  segmentCount,
  durationS,
  onCancel,
  onConfirm,
}) => {
  const [title, setTitle] = useState(defaultTitle);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setTitle(defaultTitle);
      setError(null);
    }
  }, [open, defaultTitle]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) {
      setError('Please enter a lecture title.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onConfirm(trimmed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save transcript.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4">
      <div className="w-full max-w-md rounded-[6px] border border-[#DDDDDD] bg-[#FFFFFF] p-6">
        <div className="flex items-center justify-between border-b border-[#DDDDDD] pb-3">
          <h2 className="text-[16px] font-semibold text-[#111111]">Save Lecture Transcript</h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            className="rounded-[4px] p-1 text-[#666666] hover:bg-[#EEEEEE] hover:text-[#111111]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-3 text-[12px] text-[#666666]">
          Stores {segmentCount} confirmed segment{segmentCount === 1 ? '' : 's'} ({Math.round(durationS)}s)
          in the local SQLite database.
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label htmlFor="lecture-title" className="block text-[12px] font-medium text-[#111111]">
              Session Title
            </label>
            <input
              id="lecture-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Kuliah Machine Learning - Pertemuan 7"
              autoFocus
              className="field-control mt-1.5"
            />
          </div>

          {error && <p className="text-[12px] text-[#B91C1C]">{error}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onCancel} disabled={saving} className="btn-secondary">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-primary">
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save Transcript'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
