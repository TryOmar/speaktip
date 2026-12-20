export type ThemeMode = 'light' | 'dark';
export type RegisterMode = 'casual' | 'workplace' | 'native';
export type CoachingTier = 'offline' | 'ollama' | 'groq';

export interface DiffSpan {
  bad: string;
  good: string;
  category: string;
  why: string;
}

export interface CoachingResult {
  isAccurate: boolean;
  correctedText: string;
  nativeUpgrade: string;
  category: string;
  tip: string;
  diffs: DiffSpan[];
  tierUsed: CoachingTier;
  latencyMs: number;
  fillerCount: number;
}

export interface UtteranceRecord {
  id: string;
  createdAt: number;
  rawText: string;
  correctedText: string;
  nativeUpgrade: string;
  category: string;
  tip: string;
  diffs: DiffSpan[];
  isAccurate: boolean;
  register: RegisterMode;
  tierUsed: CoachingTier;
  hasAudio: boolean;
  shadowScore?: number;
  fillerCount: number;
  wpm?: number;
}

export interface FlashcardRecord {
  id: string;
  utteranceId: string;
  prompt: string;
  targetPhrase: string;
  tip: string;
  repetitionNumber: number;
  easinessFactor: number;
  intervalDays: number;
  dueDateMs: number;
}

export interface StudioSettings {
  theme: ThemeMode;
  register: RegisterMode;
  coachingTier: CoachingTier;
  ollamaUrl: string;
  ollamaModel: string;
  groqModel: string;
  voiceName: string;
  saveGroqKeyToSessionOnly: boolean;
}

export const DEFAULT_SETTINGS: StudioSettings = {
  theme: 'light',
  register: 'workplace',
  coachingTier: 'offline',
  ollamaUrl: 'http://localhost:11434',
  ollamaModel: 'llama3.2:3b',
  groqModel: 'llama-3.3-70b-versatile',
  voiceName: '',
  saveGroqKeyToSessionOnly: false,
};
