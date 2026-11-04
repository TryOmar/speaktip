import { NextRequest, NextResponse } from 'next/server';

export async function GET() {
  const envGroqKey = process.env.GROQ_API_KEY || '';
  const maskedKey = envGroqKey
    ? `${envGroqKey.slice(0, 7)}...${envGroqKey.slice(-4)}`
    : '';

  return NextResponse.json({
    hasGroqKey: Boolean(envGroqKey),
    maskedKey,
    apiKey: envGroqKey,
    activeBackend: process.env.ACTIVE_BACKEND || 'groq',
    defaultModel: 'qwen/qwen3.8-27b',
    ollamaBaseUrl: process.env.OLLAMA_BASE_URL || 'http://localhost:11434',
  });
}
