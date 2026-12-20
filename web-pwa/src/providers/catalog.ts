import type { AIProviderId, TTSProviderId } from '../types';

export interface ProviderLinkMeta {
  label: string;
  keyUrl: string;
  keyButtonText: string;
  placeholder: string;
  freeNote?: string;
}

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
