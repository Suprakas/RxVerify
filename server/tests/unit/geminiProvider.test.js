const env = require('../../src/config/env');
const { extractMedicines, setFetch, buildGeminiRequest, AiLimitError, AiBusyError } = require('../../src/services/ai/extractMedicines');
const { PNG_BYTES, PDF_BYTES } = require('../helpers/factory');

const jsonResponse = (status, body) => ({
  status,
  ok: status >= 200 && status < 300,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

describe('Gemini provider', () => {
  const saved = { ...env.ai };
  let calls;

  beforeEach(() => {
    calls = [];
    Object.assign(env.ai, {
      provider: 'gemini',
      apiKey: 'test-key',
      model: 'gemini-test',
      fallbackModel: 'gemini-lite-test',
      geminiBaseUrl: 'https://gemini.example/v1beta',
      retryDelaysMs: [0, 0],
    });
  });
  afterEach(() => {
    Object.assign(env.ai, saved);
    setFetch(null);
  });

  test('sends the file inline with a JSON schema, and the key in a header (not the URL)', () => {
    const body = buildGeminiRequest({ buffer: PDF_BYTES, mimeType: 'application/pdf' });
    const filePart = body.contents[0].parts[1];
    expect(filePart.inline_data.mime_type).toBe('application/pdf');
    expect(Buffer.from(filePart.inline_data.data, 'base64').equals(PDF_BYTES)).toBe(true);
    expect(body.generationConfig.responseMimeType).toBe('application/json');
    expect(body.generationConfig.responseSchema.properties.medicines.type).toBe('ARRAY');
  });

  test('parses and sanitizes the model answer', async () => {
    setFetch(async (url, init) => {
      calls.push({ url, init });
      return jsonResponse(200, {
        candidates: [
          {
            content: {
              parts: [{ text: JSON.stringify({ medicines: [{ name: ' Metformin ', dosage: '500 mg', quantity: 60, confidence: 'high' }] }) }],
            },
          },
        ],
      });
    });
    const result = await extractMedicines({ buffer: PNG_BYTES, mimeType: 'image/png' });
    expect(result.medicines).toEqual([{ name: 'Metformin', dosage: '500 mg', quantity: 60, confidence: 'high' }]);
    expect(result.model).toBe('gemini:gemini-test');
    expect(calls[0].url).toBe('https://gemini.example/v1beta/models/gemini-test:generateContent');
    expect(calls[0].url).not.toContain('test-key');
    expect(calls[0].init.headers['x-goog-api-key']).toBe('test-key');
  });

  test('a 429 (free-tier limit) becomes an AiLimitError', async () => {
    setFetch(async () => jsonResponse(429, { error: { status: 'RESOURCE_EXHAUSTED' } }));
    await expect(extractMedicines({ buffer: PNG_BYTES, mimeType: 'image/png' })).rejects.toBeInstanceOf(AiLimitError);
  });

  test('other errors are reported without crashing', async () => {
    setFetch(async () => jsonResponse(400, { error: { message: 'model not found' } }));
    await expect(extractMedicines({ buffer: PNG_BYTES, mimeType: 'image/png' })).rejects.toThrow(/Gemini request failed \(400\)/);
  });

  const okAnswer = () =>
    jsonResponse(200, { candidates: [{ content: { parts: [{ text: JSON.stringify({ medicines: [{ name: 'Metformin', dosage: '', quantity: 60, confidence: 'high' }] }) }] } }] });

  test('a busy model (503) is retried, then succeeds', async () => {
    let n = 0;
    setFetch(async (url) => {
      calls.push(url);
      n += 1;
      return n < 3 ? jsonResponse(503, { error: { status: 'UNAVAILABLE' } }) : okAnswer();
    });
    const result = await extractMedicines({ buffer: PNG_BYTES, mimeType: 'image/png' });
    expect(result.medicines[0].name).toBe('Metformin');
    expect(calls).toHaveLength(3);
    expect(calls.every((u) => u.includes('/models/gemini-test:'))).toBe(true);
  });

  test('if the main model stays busy, the fallback model is used', async () => {
    setFetch(async (url) => {
      calls.push(url);
      return url.includes('gemini-lite-test') ? okAnswer() : jsonResponse(503, {});
    });
    const result = await extractMedicines({ buffer: PNG_BYTES, mimeType: 'image/png' });
    expect(result.model).toBe('gemini:gemini-lite-test');
    expect(calls).toHaveLength(4); // 3 tries on the main model + 1 on the fallback
  });

  test('if everything stays busy, an AiBusyError is raised', async () => {
    setFetch(async () => jsonResponse(503, {}));
    await expect(extractMedicines({ buffer: PNG_BYTES, mimeType: 'image/png' })).rejects.toBeInstanceOf(AiBusyError);
  });

  test('the limit (429) is not retried', async () => {
    setFetch(async (url) => {
      calls.push(url);
      return jsonResponse(429, {});
    });
    await expect(extractMedicines({ buffer: PNG_BYTES, mimeType: 'image/png' })).rejects.toBeInstanceOf(AiLimitError);
    expect(calls).toHaveLength(1);
  });
});