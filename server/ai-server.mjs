import http from 'node:http';

const PORT = Number(process.env.AI_SERVER_PORT || 3001);
const MAX_INPUT_LENGTH = Number(process.env.AI_MAX_INPUT_LENGTH || 2000);
const MAX_OUTPUT_LENGTH = Number(process.env.AI_MAX_OUTPUT_LENGTH || 1200);
const MAX_SYSTEM_PROMPT_LENGTH = 500;
const MAX_TOTAL_MESSAGE_LENGTH = 16000;
const PROVIDER_TIMEOUT_MS = Number(process.env.AI_PROVIDER_TIMEOUT_MS || 15000);
const ALLOWED_MESSAGE_ROLES = ['user', 'assistant', 'system'];
const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL || 'openrouter/free';
const OPENROUTER_SITE_URL = process.env.OPENROUTER_SITE_URL || 'http://localhost:5173';
const OPENROUTER_APP_NAME = process.env.OPENROUTER_APP_NAME || 'Astheria AI Companion';
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
const AI_PROVIDER_API_KEY = process.env.AI_PROVIDER_API_KEY;

const generateSystemPrompt = (mode) => {
  return `You are a helpful educational companion. Keep responses concise, friendly, and educational. Mode: ${mode}.`;
};

const validateRequest = (payload) => {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Request body must be an object.');
  }

  if (typeof payload.userInput !== 'string' || payload.userInput.trim().length === 0) {
    throw new Error('userInput is required.');
  }

  if (payload.userInput.length > MAX_INPUT_LENGTH) {
    throw new Error('userInput exceeds the maximum supported length.');
  }

  if (payload.messages && (!Array.isArray(payload.messages) || payload.messages.length > 12)) {
    throw new Error('messages must be an array with up to 12 entries.');
  }

  if (payload.language && typeof payload.language !== 'string') {
    throw new Error('language must be a string.');
  }

  if (payload.mode && !['Teacher', 'Companion', 'Coach'].includes(payload.mode)) {
    throw new Error('mode is invalid.');
  }
};

const sanitizeText = (value, maxLength) => {
  return String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
};

const inferIntent = (input) => {
  const source = input.toLowerCase();

  if (/explain|what is|why does|how does|describe/.test(source)) return 'explain';
  if (/solve|calculate|answer|equation|problem/.test(source)) return 'solve';
  if (/hint|clue|nudge/.test(source)) return 'hint';
  if (/practice|quiz|exercise|drill/.test(source)) return 'practice';
  if (/summarize|summary|wrap up/.test(source)) return 'summarize';
  if (/review|recap|go over/.test(source)) return 'review';
  if (/translate|translation/.test(source)) return 'translate';
  if (/grammar|sentence|verb|tense|correct/.test(source)) return 'grammar';
  if (/vocabulary|word|phrase|meaning/.test(source)) return 'vocabulary';
  if (/write|essay|paragraph|draft/.test(source)) return 'writing';
  if (/read|passage|reading/.test(source)) return 'reading';
  if (/speak|pronounce|conversation|talk/.test(source)) return 'speaking';
  if (/check|understand|concept/.test(source)) return 'concept-check';
  return 'explain';
};

const chooseAvatarState = (intent) => {
  if (intent === 'practice' || intent === 'quiz') return 'happy';
  if (intent === 'concept-check') return 'confused';
  return 'speaking';
};

const normalizeMessages = (payload) => {
  const mode = payload.mode || 'Companion';
  const systemPrompt = generateSystemPrompt(mode).slice(0, MAX_SYSTEM_PROMPT_LENGTH);
  const history = Array.isArray(payload.messages) ? payload.messages.slice(-10) : [];

  const messages = [{ role: 'system', content: systemPrompt }];

  for (const msg of history) {
    if (!msg || typeof msg !== 'object') {
      throw new Error('Invalid message format.');
    }
    if (!ALLOWED_MESSAGE_ROLES.includes(msg.role)) {
      throw new Error(`Invalid message role: ${msg.role}. Allowed roles: ${ALLOWED_MESSAGE_ROLES.join(', ')}`);
    }
    if (typeof msg.content !== 'string') {
      throw new Error('Message content must be a string.');
    }
    messages.push({ role: msg.role, content: sanitizeText(msg.content, MAX_INPUT_LENGTH) });
  }

  messages.push({ role: 'user', content: sanitizeText(payload.userInput, MAX_INPUT_LENGTH) });

  const totalLength = messages.reduce((sum, msg) => sum + msg.content.length, 0);
  if (totalLength > MAX_TOTAL_MESSAGE_LENGTH) {
    throw new Error(`Total message length (${totalLength}) exceeds maximum (${MAX_TOTAL_MESSAGE_LENGTH}).`);
  }

  return messages;
};

const buildMockResponse = (payload) => {
  const intent = payload.interactionType || inferIntent(payload.userInput);
  const mode = payload.mode || 'Companion';
  const prompt = sanitizeText(payload.userInput, 160);
  const modeLine =
    mode === 'Teacher'
      ? 'I’ll keep this structured and clear.'
      : mode === 'Coach'
        ? 'Here’s a practical next step we can act on.'
        : 'Let’s keep this conversational and encouraging.';

  const text = [
    modeLine,
    `For “${prompt}”, the key is to focus on the underlying idea before diving into details.`,
    'A useful response structure is: explain the concept, give one example, and then check understanding with a quick prompt.',
    'If you want, I can simplify this, give a hint, or turn it into a short practice exercise.',
  ].join(' ');

  return {
    text: sanitizeText(text, MAX_OUTPUT_LENGTH),
    language: payload.language || 'en-US',
    educationalIntent: intent,
    suggestedAvatarState: chooseAvatarState(intent),
    suggestedAction: 'Continue with a follow-up prompt',
    provider: 'mock',
    mock: true,
  };
};

const callChatCompletions = async ({ url, headers, model, providerName, payload }) => {
  const messages = normalizeMessages(payload);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), PROVIDER_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.7,
      }),
      signal: controller.signal,
    });

    if (response.status === 429) {
      const errorText = await response.text();
      throw new Error(`Rate limit exceeded: ${errorText.substring(0, 200)}`);
    }

    if (response.status >= 500) {
      throw new Error('Provider temporarily unavailable. Please try again later.');
    }

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`AI provider error: ${errorText.substring(0, 200)}`);
    }

    const result = await response.json();
    if (!result || typeof result !== 'object') {
      throw new Error('Invalid response from AI provider.');
    }

    const content = result.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || content.trim().length === 0) {
      throw new Error('AI provider returned no usable content.');
    }

    const intent = payload.interactionType || inferIntent(payload.userInput);

    return {
      text: sanitizeText(content, MAX_OUTPUT_LENGTH),
      language: result.language || payload.language || 'en-US',
      educationalIntent: intent,
      suggestedAvatarState: chooseAvatarState(intent),
      suggestedAction: 'Continue with a follow-up prompt',
      provider: providerName,
      mock: false,
      model,
    };
  } finally {
    clearTimeout(timeoutId);
  }
};

const handleOpenAIProvider = async (payload) => {
  const apiKey = AI_PROVIDER_API_KEY;
  if (!apiKey) {
    throw new Error('OpenAI-compatible API key not configured.');
  }

  const baseUrl = process.env.AI_PROVIDER_BASE_URL || 'https://api.openai.com/v1';
  const model = process.env.AI_PROVIDER_MODEL || 'gpt-4o-mini';

  return callChatCompletions({
    url: `${baseUrl.replace(/\/$/, '')}/chat/completions`,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    model,
    providerName: 'openai-compatible',
    payload,
  });
};

const handleOpenRouterProvider = async (payload) => {
  const apiKey = OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new Error('OpenRouter API key not configured.');
  }

  return callChatCompletions({
    url: 'https://openrouter.ai/api/v1/chat/completions',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'HTTP-Referer': OPENROUTER_SITE_URL,
      'X-Title': OPENROUTER_APP_NAME,
    },
    model: OPENROUTER_MODEL,
    providerName: 'openrouter',
    payload,
  });
};

const activeProvider = AI_PROVIDER_API_KEY
  ? 'openai-compatible'
  : OPENROUTER_API_KEY
    ? 'openrouter'
    : 'mock';

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url, `http://${req.headers.host}`);

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');

  if (req.method === 'GET' && requestUrl.pathname === '/api/ai/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        provider: activeProvider,
        mock: activeProvider === 'mock',
        liveVerified: false,
      })
    );
    return;
  }

  if (req.method !== 'POST' || requestUrl.pathname !== '/api/ai/chat') {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Not found.' }));
    return;
  }

  let raw = '';
  req.on('data', (chunk) => {
    raw += chunk;
  });

  req.on('end', async () => {
    try {
      const payload = raw ? JSON.parse(raw) : {};
      validateRequest(payload);

      let response;
      if (activeProvider === 'openai-compatible') {
        try {
          response = await handleOpenAIProvider(payload);
        } catch (error) {
          console.warn(
            '[ai-server] OpenAI-compatible provider failed, falling back to mock provider:',
            error instanceof Error ? error.message : error
          );
          response = buildMockResponse(payload);
        }
      } else if (activeProvider === 'openrouter') {
        try {
          response = await handleOpenRouterProvider(payload);
        } catch (error) {
          console.warn(
            '[ai-server] OpenRouter provider failed, falling back to mock provider:',
            error instanceof Error ? error.message : error
          );
          response = buildMockResponse(payload);
        }
      } else {
        response = buildMockResponse(payload);
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, response }));
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to process AI request.';
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: message }));
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[ai-server] running on http://localhost:${PORT}`);
  console.log('[ai-server] mode:', activeProvider === 'mock' ? 'mock provider' : `${activeProvider} configured`);
});
