import type { AIConversationRequest, AIResponse, AICompanionMode } from '../../src/services/ai/types';

const ALLOWED_MODES: ReadonlySet<AICompanionMode> = new Set(['Teacher', 'Companion', 'Coach']);

// Simple mock response builder (matches frontend TutorEngine.buildMockResponse style)
const buildMockResponse = (userInput: string, mode: AICompanionMode): AIResponse => {
  const intent =
    /explain|what is|why does|how does|describe/.test(userInput.toLowerCase())
      ? 'explain'
      : /solve|calculate|answer|equation|problem/.test(userInput.toLowerCase())
        ? 'solve'
        : 'explain';

  const modeIntro =
    mode === 'Teacher'
      ? 'I’ll keep this structured and clear.'
      : mode === 'Coach'
        ? 'Here’s a practical next step we can act on.'
        : 'Let’s keep this conversational and encouraging.';

  const text = [
    modeIntro,
    'For the current lesson, focusing on the core idea is important before adding detail.',
    'A good response structure is: explain the concept, give one example, then check understanding with a quick prompt.',
    'I can simplify this, give a hint, or turn it into a short practice exercise.',
  ].join(' ');

  return {
    text,
    language: 'en-US',
    educationalIntent: intent,
    suggestedAvatarState: 'speaking',
    suggestedAction: 'Continue with a follow-up prompt',
    provider: 'mock',
    mock: true,
  };
};

// POST handler for /api/ai/chat
export const POST = async (req: Request) => {
  if (!req.headers.get('content-type')?.includes('application/json')) {
    return new Response(
      JSON.stringify({ ok: false, error: 'JSON content type required.' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return new Response(
      JSON.stringify({ ok: false, error: 'Invalid JSON request body.' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const payload = body as Partial<AIConversationRequest>;

  if (
    !payload ||
    typeof payload.userInput !== 'string' ||
    payload.userInput.trim().length === 0
  ) {
    return new Response(
      JSON.stringify({ ok: false, error: 'userInput is required.' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const mode: AICompanionMode =
    payload.mode && ALLOWED_MODES.has(payload.mode) ? payload.mode : 'Companion';

  // This serverless handler currently returns a mock response even when a provider
  // key is configured; report mock mode truthfully until live provider calls are wired in.
  const response = buildMockResponse(payload.userInput, mode);

  return new Response(
    JSON.stringify({ ok: true, response }),
    { headers: { 'Content-Type': 'application/json' } }
  );
};

// Health check handler
export const GET = async (req: Request) => {
  const url = new URL(req.url);

  if (url.pathname === '/api/ai/health') {
    const keyAvailable = Boolean(
      process.env.AI_PROVIDER_API_KEY || process.env.OPENROUTER_API_KEY
    );
    return new Response(
      JSON.stringify({
        ok: true,
        provider: keyAvailable ? 'configured' : 'mock',
        mock: true,
        liveVerified: false,
      }),
      { headers: { 'Content-Type': 'application/json' } }
    );
  }

  return new Response(
    JSON.stringify({ ok: false, error: 'Not found.' }),
    { status: 404, headers: { 'Content-Type': 'application/json' } }
  );
};
