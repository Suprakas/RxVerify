const OpenAI = require('openai');
const env = require('../../config/env');

const SYSTEM_PROMPT = [
  'You read photos or scans of medical prescriptions.',
  'List only medicines that are clearly written on the prescription.',
  'Never guess or invent a medicine. If a word is unreadable, leave it out.',
  'Use an empty string for an unknown dosage and null for an unknown quantity.',
  'Set confidence to "low" when handwriting is hard to read.',
].join(' ');

const USER_PROMPT = 'List the medicines on this prescription.';

// Structured Outputs (OpenAI): the model must return exactly this shape.
const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    medicines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          dosage: { type: 'string' },
          quantity: { type: ['integer', 'null'] },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        },
        required: ['name', 'dosage', 'quantity', 'confidence'],
        additionalProperties: false,
      },
    },
  },
  required: ['medicines'],
  additionalProperties: false,
};

// The same shape in Gemini's schema format (OpenAPI subset: "nullable" instead of type unions).
const GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    medicines: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          dosage: { type: 'STRING' },
          quantity: { type: 'INTEGER', nullable: true },
          confidence: { type: 'STRING', enum: ['high', 'medium', 'low'] },
        },
        required: ['name', 'dosage', 'quantity', 'confidence'],
      },
    },
  },
  required: ['medicines'],
};

class AiLimitError extends Error {
  constructor(message = 'AI usage limit reached') {
    super(message);
    this.name = 'AiLimitError';
  }
}

// The provider is temporarily overloaded (HTTP 500/503). Worth retrying later.
class AiBusyError extends Error {
  constructor(message = 'AI service is busy') {
    super(message);
    this.name = 'AiBusyError';
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ---------- OpenAI (Responses API) ---------- */

let openaiClient = null;

function getOpenAiClient() {
  if (!openaiClient) openaiClient = new OpenAI({ apiKey: env.ai.apiKey });
  return openaiClient;
}

// Tests inject a fake client so no request ever leaves the machine.
function setAiClient(fake) {
  openaiClient = fake;
}

function buildOpenAiFileInput(buffer, mimeType) {
  const base64 = buffer.toString('base64');
  if (mimeType === 'application/pdf') {
    return { type: 'input_file', filename: 'prescription.pdf', file_data: `data:application/pdf;base64,${base64}` };
  }
  return { type: 'input_image', image_url: `data:${mimeType};base64,${base64}`, detail: 'high' };
}

async function extractWithOpenAi({ buffer, mimeType }) {
  try {
    const response = await getOpenAiClient().responses.create({
      model: env.ai.model,
      input: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: [{ type: 'input_text', text: USER_PROMPT }, buildOpenAiFileInput(buffer, mimeType)] },
      ],
      text: {
        format: { type: 'json_schema', name: 'prescription_medicines', strict: true, schema: RESPONSE_SCHEMA },
      },
    });
    return JSON.parse(response.output_text || '{}');
  } catch (err) {
    if (err && err.status === 429) throw new AiLimitError();
    if (err && (err.status === 500 || err.status === 503)) throw new AiBusyError();
    throw err;
  }
}

/* ---------- Google Gemini (native generateContent API) ---------- */

// Tests replace fetch so no request ever leaves the machine.
let fetchImpl = (...args) => fetch(...args);
function setFetch(fake) {
  fetchImpl = fake || ((...args) => fetch(...args));
}

function buildGeminiRequest({ buffer, mimeType }) {
  return {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [
      {
        role: 'user',
        // inline_data accepts images and PDFs.
        parts: [{ text: USER_PROMPT }, { inline_data: { mime_type: mimeType, data: buffer.toString('base64') } }],
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: GEMINI_SCHEMA,
      temperature: 0,
    },
  };
}

async function callGemini(model, { buffer, mimeType }) {
  const url = `${env.ai.geminiBaseUrl}/models/${encodeURIComponent(model)}:generateContent`;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.ai.apiKey },
    body: JSON.stringify(buildGeminiRequest({ buffer, mimeType })),
  });

  if (res.status === 429) throw new AiLimitError();
  if (res.status === 500 || res.status === 503) throw new AiBusyError();
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Gemini request failed (${res.status}): ${detail.slice(0, 300)}`);
  }

  const data = await res.json();
  const text = data && data.candidates && data.candidates[0] && data.candidates[0].content
    ? (data.candidates[0].content.parts || []).map((p) => p.text || '').join('')
    : '';
  return JSON.parse(text || '{}');
}

/**
 * Busy (503/500): retry the main model with short waits, then try the fallback
 * model once. Limit reached (429) and other errors are not retried.
 */
async function extractWithGemini(file) {
  const delays = env.ai.retryDelaysMs;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return { parsed: await callGemini(env.ai.model, file), model: env.ai.model };
    } catch (err) {
      if (!(err instanceof AiBusyError) || attempt >= delays.length) {
        if (err instanceof AiBusyError && env.ai.fallbackModel && env.ai.fallbackModel !== env.ai.model) {
          return { parsed: await callGemini(env.ai.fallbackModel, file), model: env.ai.fallbackModel };
        }
        throw err;
      }
      await sleep(delays[attempt]);
    }
  }
}

/* ---------- shared ---------- */

function isAiEnabled() {
  if (!env.ai.enabled) return false;
  if (env.ai.provider === 'openai') return Boolean(env.ai.apiKey || openaiClient);
  return Boolean(env.ai.apiKey);
}

function sanitize(medicines) {
  if (!Array.isArray(medicines)) return [];
  return medicines
    .filter((m) => m && typeof m.name === 'string' && m.name.trim())
    .slice(0, 20)
    .map((m) => ({
      name: m.name.trim().slice(0, 120),
      dosage: typeof m.dosage === 'string' ? m.dosage.trim().slice(0, 80) : '',
      quantity: Number.isInteger(m.quantity) && m.quantity > 0 ? Math.min(m.quantity, 1000) : null,
      confidence: ['high', 'medium', 'low'].includes(m.confidence) ? m.confidence : 'low',
    }));
}

/**
 * Sends the prescription to the configured AI provider and returns suggested
 * medicines. The result is only ever shown to a pharmacist as a cross-check;
 * it never changes the prescription or its status on its own.
 * Throws AiLimitError when the provider's rate limit or quota is reached,
 * and AiBusyError when it stays overloaded after retries.
 */
async function extractMedicines({ buffer, mimeType }) {
  if (env.ai.provider === 'gemini') {
    const { parsed, model } = await extractWithGemini({ buffer, mimeType });
    return { medicines: sanitize(parsed.medicines), model: `gemini:${model}` };
  }
  const parsed = await extractWithOpenAi({ buffer, mimeType });
  return { medicines: sanitize(parsed.medicines), model: `openai:${env.ai.model}` };
}

module.exports = {
  extractMedicines,
  isAiEnabled,
  setAiClient,
  setFetch,
  sanitize,
  buildGeminiRequest,
  AiLimitError,
  AiBusyError,
  RESPONSE_SCHEMA,
  GEMINI_SCHEMA,
};