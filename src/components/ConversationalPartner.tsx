'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  MessageSquare,
  Mic,
  MicOff,
  Volume2,
  Send,
  Sparkles,
  CheckCircle,
  AlertCircle,
  RotateCcw,
  BookOpen,
  Briefcase,
  Users,
} from 'lucide-react';
import {
  DialogueRole,
  DialogueState,
  DialogueStateMachine,
  ROLE_CONFIGS,
  PartnerCoachingFeedback,
} from '@/lib/coach/partner';

interface SpeechRecognitionResultItem {
  transcript: string;
}

interface SpeechRecognitionResultList {
  length: number;
  [index: number]: { [index: number]: SpeechRecognitionResultItem; isFinal: boolean };
}

interface SpeechRecognitionEvent {
  resultIndex: number;
  results: SpeechRecognitionResultList;
}

interface BrowserSpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

interface TurnMessage {
  id: string;
  speaker: 'ai' | 'user';
  text: string;
  timestamp: number;
  stage?: string;
  feedback?: PartnerCoachingFeedback | null;
  pacingWpm?: number;
}

interface ConversationalPartnerProps {
  onAddSRSCard?: (feedback: PartnerCoachingFeedback) => void;
}

export function ConversationalPartner({ onAddSRSCard }: ConversationalPartnerProps) {
  const [role, setRole] = useState<DialogueRole>('ielts_examiner');
  const [topic, setTopic] = useState('My Career & Professional Goals');
  const [turns, setTurns] = useState<TurnMessage[]>([]);
  const [dialogueState, setDialogueState] = useState<DialogueState>('IDLE');
  const [inputText, setInputText] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [recordingDurationMs, setRecordingDurationMs] = useState(0);

  const isMuted = dialogueState === 'AI_SPEAKING' || dialogueState === 'USER_TRANSITION' || dialogueState === 'AI_THINKING';

  const stateMachineRef = useRef<DialogueStateMachine | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognitionInstance | null>(null);
  const recordingTimerRef = useRef<NodeJS.Timeout | null>(null);
  const recordingStartRef = useRef<number>(0);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);

  // Initialize DialogueStateMachine
  useEffect(() => {
    const sm = new DialogueStateMachine({
      echoGuardMs: 250,
      onStateChange: (newState) => {
        setDialogueState(newState);
      },
    });
    stateMachineRef.current = sm;

    return () => {
      sm.dispose();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Scroll to bottom on new messages
  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns, dialogueState]);

  // Handle TTS with Acoustic Interlock
  const speakAIText = useCallback((text: string, onComplete?: () => void) => {
    let completed = false;
    const finish = () => {
      if (completed) return;
      completed = true;
      stateMachineRef.current?.transition({ type: 'TTS_COMPLETE' });
      onComplete?.();
    };

    if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text || !text.trim()) {
      finish();
      return;
    }

    // Acoustic Interlock: stop any active recognition before playing TTS
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 0.95;
    utterance.pitch = 1.0;

    // Safety timeout to prevent UI deadlock if synthesis hangs without firing onend/onerror
    const safetyMs = Math.max(4000, text.length * 120);
    const safetyTimer = setTimeout(() => {
      finish();
    }, safetyMs);

    utterance.onend = () => {
      clearTimeout(safetyTimer);
      finish();
    };

    utterance.onerror = () => {
      clearTimeout(safetyTimer);
      finish();
    };

    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      clearTimeout(safetyTimer);
      finish();
    }
  }, []);

  // Dispatch turn to server API
  const sendTurnToServer = useCallback(
    async (userText: string, durationMs?: number, explicitHistory?: TurnMessage[]) => {
      const isInitialTurn = !userText;
      if (!isInitialTurn) {
        stateMachineRef.current?.transition({ type: 'USER_SPEECH_STOP' });
      }

      const historyBase = explicitHistory ?? turns;
      const currentTurns = [...historyBase];
      if (userText) {
        const userTurn: TurnMessage = {
          id: `turn-user-${Date.now()}`,
          speaker: 'user',
          text: userText,
          timestamp: Date.now(),
          pacingWpm: durationMs ? Math.round((userText.split(/\s+/).length / durationMs) * 60000) : undefined,
        };
        currentTurns.push(userTurn);
        setTurns(currentTurns);
      }

      try {
        const res = await fetch('/api/coach/partner', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            role,
            topic,
            userSpeechText: userText,
            conversationHistory: currentTurns.map((t) => ({ speaker: t.speaker, text: t.text })),
            speechDurationMs: durationMs,
          }),
        });

        const data = await res.json();
        if (data.success) {
          // Attach coaching feedback to the last user turn if present
          if (userText && data.coaching_feedback) {
            setTurns((prev) => {
              const updated = [...prev];
              for (let i = updated.length - 1; i >= 0; i--) {
                if (updated[i].speaker === 'user') {
                  updated[i] = { ...updated[i], feedback: data.coaching_feedback };
                  break;
                }
              }
              return updated;
            });
          }

          // Add AI turn
          const aiTurn: TurnMessage = {
            id: `turn-ai-${Date.now()}`,
            speaker: 'ai',
            text: data.ai_speech_text,
            timestamp: Date.now(),
            stage: data.stage,
          };
          setTurns((prev) => [...prev, aiTurn]);

          if (isInitialTurn) {
            // Cleanly sequence initial turn: AI_THINKING -> AI_SPEAKING (via LLM_RESPONSE_READY)
            // Do NOT dispatch USER_SPEECH_STOP or EVALUATION_COMPLETE while in AI_THINKING
            stateMachineRef.current?.transition({
              type: 'LLM_RESPONSE_READY',
              text: data.ai_speech_text,
            });
          } else {
            stateMachineRef.current?.transition({
              type: 'EVALUATION_COMPLETE',
              isFinal: data.is_final_turn,
            });
          }

          // Play AI speech via TTS
          speakAIText(data.ai_speech_text);
        } else {
          stateMachineRef.current?.transition({ type: 'RESET' });
        }
      } catch (err) {
        console.error('Failed to dispatch partner turn:', err);
        stateMachineRef.current?.transition({ type: 'RESET' });
      }
    },
    [role, topic, turns, speakAIText]
  );

  // Start Dialogue Session
  const handleStartSession = useCallback(() => {
    setTurns([]);
    stateMachineRef.current?.transition({ type: 'START_SESSION', topic });
    sendTurnToServer('', undefined, []);
  }, [topic, sendTurnToServer]);

  // Handle Speech Recognition toggle
  const toggleSpeechRecognition = useCallback(() => {
    if (isRecording) {
      // Stop recording
      setIsRecording(false);
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
      return;
    }

    // Acoustic interlock check: cannot record if AI is speaking or thinking
    if (stateMachineRef.current?.isMuted()) {
      return;
    }

    if (typeof window === 'undefined') return;
    const win = window as unknown as Record<string, new () => BrowserSpeechRecognitionInstance>;
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      alert('Speech Recognition is not supported in this browser. You can type your answers below.');
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.continuous = false;
      rec.interimResults = true;
      rec.lang = 'en-US';

      recordingStartRef.current = Date.now();
      setIsRecording(true);
      setRecordingDurationMs(0);

      recordingTimerRef.current = setInterval(() => {
        setRecordingDurationMs(Date.now() - recordingStartRef.current);
      }, 100);

      let finalTranscript = '';

      rec.onresult = (event: SpeechRecognitionEvent) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; ++i) {
          if (event.results[i].isFinal) {
            finalTranscript += event.results[i][0].transcript;
          } else {
            interim += event.results[i][0].transcript;
          }
        }
        setInputText(finalTranscript || interim);
      };

      rec.onerror = (event: { error: string }) => {
        console.warn('Speech recognition error in partner mode:', event.error);
        setIsRecording(false);
        if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      };

      rec.onend = () => {
        setIsRecording(false);
        if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
        const duration = Date.now() - recordingStartRef.current;
        if (finalTranscript.trim().length > 0) {
          sendTurnToServer(finalTranscript.trim(), duration);
          setInputText('');
        }
      };

      recognitionRef.current = rec;
      rec.start();
    } catch (err) {
      console.error('Failed to start speech recognition:', err);
      setIsRecording(false);
    }
  }, [isRecording, sendTurnToServer]);

  // Handle typed text submission
  const handleTextSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim()) return;
    sendTurnToServer(inputText.trim(), 4000);
    setInputText('');
  };

  const handleReset = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    stateMachineRef.current?.transition({ type: 'RESET' });
    setTurns([]);
    setIsRecording(false);
  };

  return (
    <div className="w-full max-w-4xl mx-auto rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 shadow-sm overflow-hidden flex flex-col h-[750px]">
      {/* Header & Role Selection */}
      <div className="p-4 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
            <MessageSquare className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
              Interactive Conversational Partner
              <span className="text-xs font-normal px-2 py-0.5 rounded-full bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400">
                {dialogueState}
              </span>
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Multi-turn examiner simulation with turn-by-turn coaching
            </p>
          </div>
        </div>

        {/* Role Selector Tabs */}
        <div className="flex items-center gap-1 bg-zinc-200 dark:bg-zinc-800 p-1 rounded-lg">
          <button
            type="button"
            disabled={dialogueState !== 'IDLE' && dialogueState !== 'SESSION_SUMMARY'}
            onClick={() => setRole('ielts_examiner')}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 ${
              role === 'ielts_examiner'
                ? 'bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 shadow-xs'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            IELTS Examiner
          </button>
          <button
            type="button"
            disabled={dialogueState !== 'IDLE' && dialogueState !== 'SESSION_SUMMARY'}
            onClick={() => setRole('job_interviewer')}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 ${
              role === 'job_interviewer'
                ? 'bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 shadow-xs'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            <Briefcase className="w-3.5 h-3.5" />
            Job Interviewer
          </button>
          <button
            type="button"
            disabled={dialogueState !== 'IDLE' && dialogueState !== 'SESSION_SUMMARY'}
            onClick={() => setRole('conversational_partner')}
            className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 ${
              role === 'conversational_partner'
                ? 'bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 shadow-xs'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Casual Partner
          </button>
        </div>
      </div>

      {/* Topic selection bar when IDLE */}
      {dialogueState === 'IDLE' && (
        <div className="p-4 border-b border-zinc-200 dark:border-zinc-800 bg-emerald-500/5 flex flex-col sm:flex-row items-center gap-3">
          <div className="flex-1 w-full">
            <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
              Discussion Topic or Scenario:
            </label>
            <input
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. My career aspirations, Technology impact, Travel..."
              className="w-full px-3 py-1.5 text-sm rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100"
            />
          </div>
          <button
            type="button"
            onClick={handleStartSession}
            className="w-full sm:w-auto px-5 py-2 mt-4 sm:mt-0 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-sm flex items-center justify-center gap-2 transition-colors shrink-0 shadow-xs"
          >
            <Sparkles className="w-4 h-4" />
            Start Session
          </button>
        </div>
      )}

      {/* Main Dialogue Scroll Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {turns.length === 0 && dialogueState === 'IDLE' && (
          <div className="h-full flex flex-col items-center justify-center text-center p-6 text-zinc-400">
            <MessageSquare className="w-12 h-12 stroke-[1.5] mb-3 opacity-40 text-emerald-500" />
            <h3 className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
              Ready to Practice Dialogue
            </h3>
            <p className="text-xs text-zinc-500 max-w-sm mt-1">
              Select a persona above, choose your topic, and click &ldquo;Start Session&rdquo; to begin a structured oral dialogue with real-time feedback.
            </p>
          </div>
        )}

        {turns.map((turn) => (
          <div
            key={turn.id}
            className={`flex flex-col ${turn.speaker === 'user' ? 'items-end' : 'items-start'}`}
          >
            {/* Bubble */}
            <div
              className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed shadow-xs ${
                turn.speaker === 'user'
                  ? 'bg-emerald-600 text-white rounded-br-xs'
                  : 'bg-zinc-100 dark:bg-zinc-800/80 text-zinc-900 dark:text-zinc-100 rounded-bl-xs border border-zinc-200 dark:border-zinc-700/50'
              }`}
            >
              <div className="flex items-center justify-between gap-4 mb-1 text-[11px] opacity-75">
                <span className="font-semibold uppercase tracking-wider">
                  {turn.speaker === 'user' ? 'You' : ROLE_CONFIGS[role].title}
                </span>
                <div className="flex items-center gap-2">
                  {turn.pacingWpm && (
                    <span className="bg-emerald-700/60 text-white px-1.5 py-0.5 rounded text-[10px]">
                      {turn.pacingWpm} WPM
                    </span>
                  )}
                  {turn.speaker === 'ai' && (
                    <button
                      type="button"
                      onClick={() => speakAIText(turn.text)}
                      title="Replay Audio"
                      aria-label="Replay audio"
                      className="hover:opacity-100 cursor-pointer"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <p>{turn.text}</p>
            </div>

            {/* Coaching Feedback Card under User Turn */}
            {turn.feedback && (
              <div className="w-full max-w-[85%] mt-2 p-3 rounded-lg border text-xs bg-zinc-50 dark:bg-zinc-900/60 border-zinc-200 dark:border-zinc-800">
                <div className="flex items-center justify-between mb-1.5">
                  <div className="flex items-center gap-1.5">
                    {turn.feedback.has_error ? (
                      <AlertCircle className="w-3.5 h-3.5 text-amber-500" />
                    ) : (
                      <CheckCircle className="w-3.5 h-3.5 text-emerald-500" />
                    )}
                    <span className="font-semibold text-zinc-900 dark:text-zinc-200">
                      {turn.feedback.has_error ? `Correction (${turn.feedback.category})` : 'Natural Delivery'}
                    </span>
                  </div>
                  {onAddSRSCard && turn.feedback.has_error && (
                    <button
                      type="button"
                      onClick={() => turn.feedback && onAddSRSCard(turn.feedback)}
                      className="text-[11px] text-emerald-600 dark:text-emerald-400 hover:underline flex items-center gap-1"
                    >
                      + Save to SRS Drill
                    </button>
                  )}
                </div>

                {turn.feedback.has_error ? (
                  <div className="space-y-1 text-zinc-600 dark:text-zinc-400">
                    <p>
                      <span className="font-medium text-zinc-500">Suggested:</span>{' '}
                      <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                        {turn.feedback.corrected}
                      </span>
                    </p>
                    {turn.feedback.reason && (
                      <p className="text-zinc-500 italic">{turn.feedback.reason}</p>
                    )}
                    {turn.feedback.better_native_alternative && (
                      <p className="text-[11px] text-zinc-500">
                        <span className="font-medium">Native nuance:</span> {turn.feedback.better_native_alternative}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="text-zinc-500">Grammar and phrasing were accurate and natural.</p>
                )}
              </div>
            )}
          </div>
        ))}

        {/* State Indicators */}
        {dialogueState === 'AI_THINKING' && (
          <div className="flex items-center gap-2 text-xs text-zinc-400 animate-pulse py-2">
            <Sparkles className="w-4 h-4 text-emerald-500" />
            <span>AI Partner is formulating response...</span>
          </div>
        )}

        {dialogueState === 'AI_SPEAKING' && (
          <div className="flex items-center gap-2 text-xs text-emerald-500 py-1">
            <Volume2 className="w-4 h-4 animate-bounce" />
            <span>AI Speaking (Microphone muted for acoustic safety)</span>
          </div>
        )}

        <div ref={chatBottomRef} />
      </div>

      {/* Bottom Control Bar */}
      {dialogueState !== 'IDLE' && (
        <div className="p-3 border-t border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 flex flex-col gap-2">
          {/* Echo guard or speaking alert */}
          {isMuted && (
            <div className="text-[11px] text-zinc-400 text-center flex items-center justify-center gap-1">
              <span className="inline-block w-2 h-2 rounded-full bg-amber-400 animate-ping mr-1" />
              Acoustic interlock active — microphone is paused during playback.
            </div>
          )}

          <div className="flex items-center gap-2">
            {/* Mic Toggle Button */}
            <button
              type="button"
              disabled={isMuted}
              onClick={toggleSpeechRecognition}
              className={`p-2.5 rounded-lg font-medium text-sm transition-colors flex items-center gap-2 ${
                isRecording
                  ? 'bg-rose-600 text-white animate-pulse'
                  : isMuted
                  ? 'bg-zinc-200 dark:bg-zinc-800 text-zinc-400 cursor-not-allowed'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white'
              }`}
              title={isRecording ? 'Stop Recording' : 'Start Speaking'}
            >
              {isRecording ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
              {isRecording ? `${(recordingDurationMs / 1000).toFixed(1)}s` : 'Speak'}
            </button>

            {/* Typed Text Input Fallback */}
            <form onSubmit={handleTextSubmit} className="flex-1 flex items-center gap-2">
              <input
                type="text"
                disabled={dialogueState === 'AI_THINKING' || dialogueState === 'AI_SPEAKING'}
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder={
                  isRecording
                    ? 'Listening to speech...'
                    : 'Speak or type your conversational turn...'
                }
                className="flex-1 px-3 py-2 text-sm rounded-md border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-900 dark:text-zinc-100 disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!inputText.trim() || isMuted}
                className="p-2 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:opacity-90 disabled:opacity-40 transition-opacity"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>

            {/* Reset / End Session */}
            <button
              type="button"
              onClick={handleReset}
              title="Reset Conversation"
              className="p-2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
