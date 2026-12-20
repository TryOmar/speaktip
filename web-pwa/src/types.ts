export type ThemeMode = 'obsidian' | 'paper' | 'forest' | 'slate' | 'sepia';
export type StudioMode = 'transcribe' | 'coach';
export type RegisterMode = 'casual' | 'workplace' | 'native';
export type AIProviderId = 'offline' | 'ollama' | 'groq' | 'gemini' | 'openai-compatible';
export type TTSProviderId = 'browser' | 'google-cloud-tts' | 'gemini-tts' | 'elevenlabs' | 'openai-tts';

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
  tierUsed: AIProviderId;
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
  tierUsed: AIProviderId;
  hasAudio: boolean;
  audioDurationSec?: number;
  hasShadowAudio?: boolean;
  shadowScore?: number;
  shadowDurationSec?: number;
  shadowWpm?: number;
  fillerCount: number;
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
  studioMode: StudioMode;
  register: RegisterMode;
  aiProvider: AIProviderId;
  ollamaUrl: string;
  aiBaseUrl: string;
  aiModel: string;
  aiSessionOnly: boolean;
  ttsProvider: TTSProviderId;
  ttsBaseUrl: string;
  ttsVoiceId: string;
  ttsRate: number;
  ttsSessionOnly: boolean;
}

export const DEFAULT_SETTINGS: StudioSettings = {
  theme: 'obsidian',
  studioMode: 'transcribe',
  register: 'workplace',
  aiProvider: 'groq',
  ollamaUrl: 'http://localhost:11434',
  aiBaseUrl: 'https://api.openai.com/v1',
  aiModel: '',
  aiSessionOnly: false,
  ttsProvider: 'browser',
  ttsBaseUrl: 'https://api.openai.com/v1',
  ttsVoiceId: '',
  ttsRate: 1,
  ttsSessionOnly: false,
};
