import type { AIProviderId, TTSProviderId } from '../types';

export interface ProviderLinkMeta {
  label: string;
  keyUrl: string;
  keyButtonText: string;
  placeholder: string;
  freeNote?: string;
}

export interface VoicePreset {
  id: string;
  name: string;
  tone: string;
  accent?: string;
}

export interface AIModelOption {
  id: string;
  label: string;
}

export const AI_MODEL_OPTIONS: Partial<Record<AIProviderId, AIModelOption[]>> = {
  groq: [
    { id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B (Recommended)' },
    { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B (Fast)' },
    { id: 'qwen/qwen3-32b', label: 'Qwen 3 32B' },
    { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B' },
  ],
  gemini: [
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (Recommended)' },
    { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite (Fast)' },
  ],
  ollama: [
    { id: 'llama3.2:3b', label: 'Llama 3.2 3B (Recommended)' },
    { id: 'llama3.1:8b', label: 'Llama 3.1 8B' },
    { id: 'qwen2.5:7b', label: 'Qwen 2.5 7B' },
  ],
  'openai-compatible': [
    { id: 'gpt-4o-mini', label: 'GPT-4o Mini (Recommended)' },
    { id: 'gpt-4.1-mini', label: 'GPT-4.1 Mini' },
  ],
};

export const AI_PROVIDER_META: Partial<Record<AIProviderId, ProviderLinkMeta>> = {
  ollama: {
    label: 'Ollama',
    keyUrl: 'https://ollama.com/download',
    keyButtonText: 'Download Ollama',
    placeholder: '',
    freeNote: 'Runs free on your computer',
  },
  groq: {
    label: 'Groq',
    keyUrl: 'https://console.groq.com/keys',
    keyButtonText: 'Get free Groq key',
    placeholder: 'gsk_...',
    freeNote: 'Free tier, no card needed',
  },
  gemini: {
    label: 'Google Gemini',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyButtonText: 'Get free Gemini key',
    placeholder: 'AIza... or AQ...',
    freeNote: 'Free tier via AI Studio',
  },
  'openai-compatible': {
    label: 'OpenAI',
    keyUrl: 'https://platform.openai.com/api-keys',
    keyButtonText: 'Get OpenAI key',
    placeholder: 'sk-...',
  },
};

export const TTS_PROVIDER_META: Partial<Record<TTSProviderId, ProviderLinkMeta>> = {
  'gemini-tts': {
    label: 'Google Gemini',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyButtonText: 'Get free Gemini key',
    placeholder: 'AIza... or AQ...',
    freeNote: 'Free tier via AI Studio',
  },
  'google-cloud-tts': {
    label: 'Google Cloud',
    keyUrl: 'https://console.cloud.google.com/apis/credentials',
    keyButtonText: 'Get Google Cloud key',
    placeholder: 'AIza...',
  },
  elevenlabs: {
    label: 'ElevenLabs',
    keyUrl: 'https://elevenlabs.io/app/settings/api-keys',
    keyButtonText: 'Get ElevenLabs key',
    placeholder: 'sk_...',
    freeNote: 'Free monthly quota',
  },
  'openai-tts': {
    label: 'OpenAI',
    keyUrl: 'https://platform.openai.com/api-keys',
    keyButtonText: 'Get OpenAI key',
    placeholder: 'sk-...',
  },
};

export const TTS_VOICE_PRESETS: Partial<Record<TTSProviderId, VoicePreset[]>> = {
  'gemini-tts': [
    { id: 'Kore', name: 'Kore', tone: 'Firm & clear' },
    { id: 'Puck', name: 'Puck', tone: 'Warm & upbeat' },
    { id: 'Charon', name: 'Charon', tone: 'Calm & steady' },
    { id: 'Aoede', name: 'Aoede', tone: 'Bright & natural' },
  ],
  'google-cloud-tts': [
    { id: 'en-US-Neural2-F', name: 'Neural2 F', tone: 'Clear studio', accent: 'US' },
    { id: 'en-US-Neural2-D', name: 'Neural2 D', tone: 'Calm neutral', accent: 'US' },
    { id: 'en-GB-Neural2-A', name: 'Neural2 A', tone: 'Polished British', accent: 'UK' },
    { id: 'en-GB-Neural2-B', name: 'Neural2 B', tone: 'Crisp British', accent: 'UK' },
  ],
  elevenlabs: [
    { id: 'EXAVITQu4vr4xnSDxMaL', name: 'Sarah', tone: 'Soft & reassuring', accent: 'US' },
    { id: '21m00Tcm4TlvDq8ikWAM', name: 'Rachel', tone: 'Calm narration', accent: 'US' },
    { id: 'pNInz6obpgDQGcFmaJgB', name: 'Adam', tone: 'Clear & resonant', accent: 'US' },
    { id: 'onwK4e9ZLuTAKqWW03F9', name: 'Daniel', tone: 'Steady presenter', accent: 'UK' },
  ],
  'openai-tts': [
    { id: 'alloy', name: 'Alloy', tone: 'Balanced' },
    { id: 'nova', name: 'Nova', tone: 'Bright & warm' },
    { id: 'echo', name: 'Echo', tone: 'Smooth & calm' },
    { id: 'sage', name: 'Sage', tone: 'Gentle & clear' },
  ],
};
