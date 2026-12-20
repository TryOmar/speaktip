import { NextResponse } from 'next/server';

export async function GET() {
  const envGroqKey = process.env.GROQ_API_KEY || '';
  const maskedKey = envGroqKey
    ? `${envGroqKey.slice(0, 7)}...${envGroqKey.slice(-4)}`
    : '';

  const ollamaBaseUrl = process.env.OLLAMA_BASE_URL || 'http://localhost:11434';
  let hasOllama = false;
  try {
    const res = await fetch(`${ollamaBaseUrl}/api/tags`, {
      signal: AbortSignal.timeout(1000),
    });
    hasOllama = res.ok;
  } catch {
    hasOllama = false;
  }

  return NextResponse.json({
    hasGroqKey: Boolean(envGroqKey),
    maskedKey,
    hasOllama,
    activeBackend: process.env.ACTIVE_BACKEND || 'groq',
    defaultModel: 'qwen/qwen3.8-27b',
    ollamaBaseUrl,
  });
}
