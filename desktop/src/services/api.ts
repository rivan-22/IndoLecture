import { BufferConfig, SessionDetail, SessionSummary } from '../types';

const DEFAULT_API_BASE = 'http://127.0.0.1:8765';

async function requestJson<T>(baseUrl: string, path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Backend HTTP ${response.status}: ${body || response.statusText}`);
  }
  return (await response.json()) as T;
}

export const backendApi = {
  getSessions(baseUrl = DEFAULT_API_BASE): Promise<SessionSummary[]> {
    return requestJson<SessionSummary[]>(baseUrl, '/api/sessions');
  },

  getSession(sessionId: number, baseUrl = DEFAULT_API_BASE): Promise<SessionDetail> {
    return requestJson<SessionDetail>(baseUrl, `/api/sessions/${sessionId}`);
  },

  saveSession(
    payload: {
      title: string;
      duration_s: number;
      device: string;
      segments: Array<{ text: string; timestamp_s: number }>;
      full_text?: string;
    },
    baseUrl = DEFAULT_API_BASE
  ): Promise<SessionDetail> {
    return requestJson<SessionDetail>(baseUrl, '/api/sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  renameSession(sessionId: number, title: string, baseUrl = DEFAULT_API_BASE): Promise<SessionDetail> {
    return requestJson<SessionDetail>(baseUrl, `/api/sessions/${sessionId}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    });
  },

  deleteSession(sessionId: number, baseUrl = DEFAULT_API_BASE): Promise<{ deleted: boolean }> {
    return requestJson<{ deleted: boolean }>(baseUrl, `/api/sessions/${sessionId}`, {
      method: 'DELETE',
    });
  },

  updateBackendConfig(config: Partial<BufferConfig>, baseUrl = DEFAULT_API_BASE): Promise<{ transcription: BufferConfig }> {
    return requestJson<{ transcription: BufferConfig }>(baseUrl, '/api/config', {
      method: 'PUT',
      body: JSON.stringify(config),
    });
  },
};
