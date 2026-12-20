import type { FlashcardRecord, StudioSettings, UtteranceRecord } from './types';
import { DEFAULT_SETTINGS } from './types';

const DB_NAME = 'speaktip_studio_v1';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('utterances')) {
        const u = db.createObjectStore('utterances', { keyPath: 'id' });
        u.createIndex('by_createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('flashcards')) {
        const f = db.createObjectStore('flashcards', { keyPath: 'id' });
        f.createIndex('by_dueDateMs', 'dueDateMs', { unique: false });
      }
      if (!db.objectStoreNames.contains('audio_blobs')) {
        db.createObjectStore('audio_blobs', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings', { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadAllUtterances(): Promise<UtteranceRecord[]> {
  const db = await openDb();
  const tx = db.transaction('utterances', 'readonly');
  const rows = (await txPromise(tx.objectStore('utterances').getAll())) as UtteranceRecord[];
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export async function saveUtterance(record: UtteranceRecord, audioBlob?: Blob | null): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['utterances', 'audio_blobs'], 'readwrite');
  tx.objectStore('utterances').put(record);
  if (audioBlob) {
    tx.objectStore('audio_blobs').put({ id: record.id, blob: audioBlob, size: audioBlob.size, createdAt: Date.now() });
  }
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

export async function deleteUtterance(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['utterances', 'audio_blobs'], 'readwrite');
  tx.objectStore('utterances').delete(id);
  tx.objectStore('audio_blobs').delete(id);
  tx.objectStore('audio_blobs').delete(`shadow:${id}`);
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

export async function saveShadowAudio(id: string, audioBlob: Blob): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('audio_blobs', 'readwrite');
  tx.objectStore('audio_blobs').put({
    id: `shadow:${id}`,
    blob: audioBlob,
    mimeType: audioBlob.type || 'audio/webm',
    size: audioBlob.size,
    createdAt: Date.now(),
  });
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

export async function getShadowAudioBlob(id: string): Promise<Blob | null> {
  return getAudioBlob(`shadow:${id}`);
}

export async function getAudioBlob(id: string): Promise<Blob | null> {
  const db = await openDb();
  const tx = db.transaction('audio_blobs', 'readonly');
  const row = (await txPromise(tx.objectStore('audio_blobs').get(id))) as { blob?: Blob } | undefined;
  return row?.blob ?? null;
}

export async function loadAllFlashcards(): Promise<FlashcardRecord[]> {
  const db = await openDb();
  const tx = db.transaction('flashcards', 'readonly');
  const rows = (await txPromise(tx.objectStore('flashcards').getAll())) as FlashcardRecord[];
  return rows.sort((a, b) => a.dueDateMs - b.dueDateMs);
}

export async function saveFlashcard(card: FlashcardRecord): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('flashcards', 'readwrite');
  tx.objectStore('flashcards').put(card);
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

export async function deleteFlashcard(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('flashcards', 'readwrite');
  tx.objectStore('flashcards').delete(id);
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

export async function loadSettings(): Promise<StudioSettings> {
  const db = await openDb();
  const tx = db.transaction('settings', 'readonly');
  const row = (await txPromise(tx.objectStore('settings').get('main'))) as { value?: Partial<StudioSettings> } | undefined;
  return { ...DEFAULT_SETTINGS, ...(row?.value || {}) };
}

export async function saveSettings(settings: StudioSettings): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('settings', 'readwrite');
  tx.objectStore('settings').put({ key: 'main', value: settings });
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

export async function getStorageStats(): Promise<{ audioBytes: number; audioCount: number }> {
  const db = await openDb();
  const tx = db.transaction('audio_blobs', 'readonly');
  const rows = (await txPromise(tx.objectStore('audio_blobs').getAll())) as Array<{ size?: number }>;
  return {
    audioCount: rows.length,
    audioBytes: rows.reduce((sum, r) => sum + (r.size || 0), 0),
  };
}

export async function clearAllStudioData(): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['utterances', 'flashcards', 'audio_blobs'], 'readwrite');
  tx.objectStore('utterances').clear();
  tx.objectStore('flashcards').clear();
  tx.objectStore('audio_blobs').clear();
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

export function exportJournalMarkdown(utterances: UtteranceRecord[]): string {
  const lines = ['# SpeakTip Learning Journal', '', `Exported: ${new Date().toLocaleString()}`, ''];
  for (const u of utterances) {
    const dt = new Date(u.createdAt).toLocaleString();
    lines.push(`## ${dt} (${u.category})`);
    lines.push(`- **You said:** ${u.rawText}`);
    if (!u.isAccurate) {
      lines.push(`- **Corrected:** ${u.correctedText}`);
      lines.push(`- **Natural phrasing:** ${u.nativeUpgrade}`);
      lines.push(`- **Tip:** ${u.tip}`);
    } else {
      lines.push('- **Status:** Fluent and natural.');
    }
    if (typeof u.shadowScore === 'number') {
      lines.push(`- **Shadowing match:** ${u.shadowScore}%`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

export async function importBackupJson(raw: string): Promise<{ utterances: number; flashcards: number }> {
  const parsed = JSON.parse(raw) as { utterances?: UtteranceRecord[]; flashcards?: FlashcardRecord[] };
  const db = await openDb();
  const tx = db.transaction(['utterances', 'flashcards'], 'readwrite');
  let uCount = 0;
  let fCount = 0;
  for (const u of parsed.utterances || []) {
    if (u.id && u.rawText) { tx.objectStore('utterances').put(u); uCount++; }
  }
  for (const f of parsed.flashcards || []) {
    if (f.id && f.targetPhrase) { tx.objectStore('flashcards').put(f); fCount++; }
  }
  await new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
  return { utterances: uCount, flashcards: fCount };
}
