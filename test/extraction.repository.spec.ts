import { createServer, IncomingHttpHeaders, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import { Env, validateEnv } from '../src/config/env.schema';
import { ExtractionRepository } from '../src/modules/extraction/extraction.repository';

const extraction = {
  facts: [
    { sourceId: 'e1', quote: 'Tap drips.', translation: null, topic: 'maintenance_other', status: 'open', rooms: ['101'], signals: [], relativeDay: null, relatedTo: [] },
  ],
  nonOperational: [],
};
const source = { id: 'e1', kind: 'event' as const, text: 'Tap drips.', logged: '', type: null, room: '101', guest: null, status: null };

/** The real SDK client against a local server speaking the chat completions protocol. */
describe('ExtractionRepository', () => {
  let server: Server;
  let respond: (res: ServerResponse) => void;
  let requests: { url: string; headers: IncomingHttpHeaders; body: any }[];

  const warn = jest.fn();

  const json = (status: number, body: unknown) => (res: ServerResponse) =>
    void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  const completion = (content: string | null, finish_reason = 'stop', message = {}) =>
    json(200, { model: 'served-model', choices: [{ index: 0, finish_reason, message: { role: 'assistant', content, ...message } }], usage: { prompt_tokens: 11, completion_tokens: 7 } });
  const repository = (over: Record<string, string> = {}) =>
    new ExtractionRepository(
      new ConfigService<Env, true>(
        validateEnv({
          LLM_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`,
          LLM_API_KEY: 'local-dummy',
          LLM_MODEL: 'vendor/some-model',
          LLM_TIMEOUT_MS: '200',
          ...over,
        }),
      ),
      { setContext: () => undefined, warn } as unknown as PinoLogger,
    );

  // Node's fetch rejects with an error from outside Jest's sandbox, which fails the SDK's `instanceof Error`
  // and hides that it was an abort. Rethrow it as a sandbox error. Plain Node does not need this.
  const nodeFetch = globalThis.fetch;
  beforeAll(() => {
    globalThis.fetch = (...args) =>
      nodeFetch(...args).catch((e) => Promise.reject(Object.assign(new Error(e.message), { name: e.name })));
  });
  afterAll(() => {
    globalThis.fetch = nodeFetch;
  });

  beforeAll((done) => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        requests.push({ url: req.url!, headers: req.headers, body: JSON.parse(body) });
        respond(res);
      });
    }).listen(0, '127.0.0.1', done);
  });
  afterAll((done) => {
    server.closeAllConnections();
    server.close(done);
  });
  beforeEach(() => {
    requests = [];
    warn.mockClear();
  });

  it('sends the configured model, key and strict schema to the configured base URL', async () => {
    respond = completion(JSON.stringify(extraction));
    await expect(repository().extract([source])).resolves.toEqual({ extraction, model: 'served-model', inputTokens: 11, outputTokens: 7 });
    const [{ url, headers, body }] = requests;
    expect(url).toBe('/api/v1/chat/completions');
    expect(headers.authorization).toBe('Bearer local-dummy');
    expect(body.model).toBe('vendor/some-model');
    expect(body.response_format).toMatchObject({ type: 'json_schema', json_schema: { strict: true, schema: { type: 'object', additionalProperties: false } } });
    expect(body.messages[1].content).toContain(body.messages[0].content); // a gateway may drop the system message
    expect(JSON.parse(body.messages[1].content.split('\n').pop())).toEqual([source]);
    expect(body.messages[0].content).toContain('"nonOperational"'); // a gateway may ignore response_format
    expect(Object.keys(body).sort()).toEqual(['messages', 'model', 'response_format']);
  });

  it('supports json_object and the optional settings, and accepts fenced JSON', async () => {
    respond = completion(`\`\`\`json\n${JSON.stringify(extraction)}\n\`\`\``);
    const reply = await repository({ LLM_RESPONSE_FORMAT: 'json_object', LLM_REASONING_EFFORT: 'low', LLM_MAX_TOKENS: '9000' }).extract([source]);
    expect(reply.extraction).toEqual(extraction);
    expect(requests[0].body).toMatchObject({ response_format: { type: 'json_object' }, reasoning_effort: 'low', max_tokens: 9000 });
  });

  it('asks again after an unusable reply, three times at most', async () => {
    respond = (res) => completion(requests.length === 1 ? '{"facts":[{"quote":"Guest Tan' : JSON.stringify(extraction))(res);
    await expect(repository().extract([source])).resolves.toMatchObject({ extraction });
    expect(requests).toHaveLength(2);
    expect(JSON.stringify(warn.mock.calls)).toContain('cut off');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('Tan');

    requests = [];
    respond = completion('sorry');
    await expect(repository().extract([source])).rejects.toMatchObject({ reason: 'model_bad_output' });
    expect(requests).toHaveLength(3);
  });

  it('starts another call when the first one stalls', async () => {
    respond = (res) => (requests.length === 1 ? undefined : completion(JSON.stringify(extraction))(res));
    await expect(repository({ LLM_TIMEOUT_MS: '900' }).extract([source])).resolves.toMatchObject({ extraction });
    expect(requests).toHaveLength(2);
  });

  it('says which field broke the schema without repeating the reply', async () => {
    respond = completion('{"facts":[{"sourceId":"e1","quote":"Guest Tan"}],"nonOperational":[]}');
    const error = await repository().extract([source]).catch((e) => e);
    expect(error.message).toContain('facts.0.topic');
    expect(error.message).not.toContain('Tan');
  });

  it.each([
    ['a rejected key', json(401, { error: { message: 'bad key' } }), 'model_error'],
    ['a 200 that carries an error', json(200, { error: { message: 'upstream down', code: 502 } }), 'model_error'],
    ['no reply in time', () => undefined, 'model_timeout'],
    ['a truncated reply', completion('{"facts":[{"sou', 'length'), 'model_bad_output'],
    ['a filtered reply', completion('', 'content_filter'), 'model_bad_output'],
    ['a refusal', completion(null, 'stop', { refusal: 'No.' }), 'model_bad_output'],
    ['prose instead of JSON', completion('All clear tonight!'), 'model_bad_output'],
    ['JSON that breaks the schema', completion('{"facts":[{"sourceId":"e1"}],"nonOperational":[]}'), 'model_bad_output'],
  ])('reports %s', async (_name, response, reason) => {
    respond = response;
    await expect(repository().extract([source])).rejects.toMatchObject({ reason });
  });

  it('names the missing variables and sends nothing', async () => {
    await expect(repository({ LLM_API_KEY: '', LLM_MODEL: '' }).extract([source])).rejects.toThrow('LLM_API_KEY, LLM_MODEL not set');
    expect(requests).toHaveLength(0);
  });

  it('refuses to start with an invalid base URL', () => {
    expect(() => validateEnv({ LLM_BASE_URL: 'openrouter' })).toThrow('LLM_BASE_URL');
  });
});
