'use client';

import { createContext, useContext, type ReactNode } from 'react';
import {
  useBrowserTTS,
  type BrowserTTSController,
} from '@/hooks/useBrowserTTS';

export const TTSContext = createContext<BrowserTTSController | null>(null);

/**
 * Shares one speech-synthesis controller between the navbar voice menu and
 * the practice workspace, so the selected voice and playback state never
 * drift apart.
 */
export function TTSProvider({ children }: { children: ReactNode }) {
  const tts = useBrowserTTS();

  return <TTSContext.Provider value={tts}>{children}</TTSContext.Provider>;
}

export function useTTS(): BrowserTTSController {
  const context = useContext(TTSContext);
  if (!context) {
    throw new Error('useTTS must be used inside a TTSProvider');
  }
  return context;
}

export function useOptionalTTS(): BrowserTTSController | null {
  return useContext(TTSContext);
}
