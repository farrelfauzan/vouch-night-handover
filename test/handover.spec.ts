import { readFileSync } from 'node:fs';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { HandoverItemDto, HandoverResponseDto } from '../src/modules/handover/dto/handover-response.dto';
import { ExtractionError } from '../src/modules/extraction/extraction.repository';
import { ExtractionService } from '../src/modules/extraction/extraction.service';
import { createApp, reply } from './fixtures/app';
import { fakeExtraction } from './fixtures/facts';

const sample = {
  ...JSON.parse(readFileSync('data/events.json', 'utf8')),
  proseText: readFileSync('data/night-logs.md', 'utf8'),
};
const hotel = sample.hotel;
const event = (over: object) => ({
  id: 'e1', timestamp: '2026-05-30T01:00:00+08:00', type: 'note', room: '101', guest: null, description: 'Tap drips.', status: 'pending', ...over,
});

describe('POST /handover', () => {
  let app: NestExpressApplication;
  const extract = jest.fn();
  const post = (body: object) => request(app.getHttpServer()).post('/handover').send(body);
  const handover = async (morningDate: string): Promise<HandoverResponseDto> =>
    (await post({ ...sample, morningDate }).expect(200)).body;
  const withRef = (h: HandoverResponseDto, ref: string): HandoverItemDto => {
    const found = h.items.filter((i) => i.refs.includes(ref));
    expect(found).toHaveLength(1);
    return found[0];
  };
  const proseRef = (h: HandoverResponseDto, phrase: string) =>
    Object.keys(h.sources).find((id) => h.sources[id].kind === 'prose' && h.sources[id].text.includes(phrase))!;
  const codes = (item: HandoverItemDto) => item.flags.map((f) => f.code);

  beforeAll(async () => {
    app = await createApp(extract);
  });
  afterAll(() => app.close());
  beforeEach(() => {
    app.get(ExtractionService)['cache'].clear(); // otherwise a test could pass on an earlier test's facts
    extract.mockReset().mockImplementation(async (s) => reply(fakeExtraction(s)));
  });

  describe.each(['2026-05-29', '2026-05-30'])('every item on %s', (morning) => {
    it('is backed by verbatim source text', async () => {
      const h = await handover(morning);
      const raw = [...sample.events.map((e: { description: string }) => e.description), sample.proseText];
      for (const item of h.items) {
        expect(item.refs.length).toBeGreaterThan(0);
        for (const ref of item.refs) expect(raw.some((text) => text.includes(h.sources[ref].text))).toBe(true);
        for (const entry of item.timeline) expect(h.sources[entry.ref].text).toContain(entry.quote);
      }
    });

    it('accounts for every entry up to the shift end', async () => {
      const h = await handover(morning);
      const seen = new Set([...h.items.flatMap((i) => i.refs), ...h.coverage.routineEarlier, ...h.coverage.nonOperational]);
      expect([...seen].sort()).toEqual(Object.keys(h.sources).sort());
    });
  });

  describe('29 May', () => {
    it('reports the 215 leak as newly resolved', async () => {
      const item = withRef(await handover('2026-05-29'), 'evt_0013');
      expect(item).toMatchObject({ state: 'newly_resolved', priority: 'fyi' });
      expect(item.refs).toEqual(expect.arrayContaining(['evt_0008', 'evt_0013']));
      expect(item.refs).toHaveLength(3);
    });

    it('links the 312 no-show across both formats and flags the dispute and the conflict', async () => {
      const h = await handover('2026-05-29');
      const item = withRef(h, 'evt_0012');
      expect(item).toMatchObject({ state: 'still_open', priority: 'act' });
      expect(item.refs).toEqual(['evt_0010', proseRef(h, '312 那个'), 'evt_0012']);
      expect(codes(item)).toEqual(expect.arrayContaining(['conflict', 'disputed']));
    });

    it('leaves out everything after 07:00, including out-of-order evt_0014', async () => {
      const h = await handover('2026-05-29');
      expect(JSON.stringify(h)).not.toMatch(/evt_00(14|18|19|2[0-3]|2[56])/);
      expect(extract).toHaveBeenCalledTimes(1);
      expect(extract.mock.calls.flatMap(([s]) => s.map((x: { id: string }) => x.id))).not.toContain('evt_0014');
      expect(withRef(h, 'evt_0007')).toMatchObject({ state: 'still_open', priority: 'pending' });
    });

    it('marks entries from the shift as new tonight', async () => {
      const h = await handover('2026-05-29');
      for (const id of ['evt_0015', 'evt_0016', 'evt_0017']) expect(withRef(h, id).state).toBe('new_tonight');
      expect(codes(withRef(h, 'evt_0015'))).toContain('missing_room');
    });
  });

  describe('30 May', () => {
    it('merges the passport backlog into one open item and notes the deadline', async () => {
      const item = withRef(await handover('2026-05-30'), 'evt_0019');
      expect(item).toMatchObject({ state: 'still_open', priority: 'act', refs: ['evt_0003', 'evt_0009', 'evt_0019'] });
      expect(item.title).toContain('204, 207, 210, 211');
      expect(codes(item)).toContain('deadline');
    });

    it('escalates the 309 deposit because the guest is leaving, without picking a date', async () => {
      const item = withRef(await handover('2026-05-30'), 'evt_0014');
      expect(item).toMatchObject({ state: 'still_open', priority: 'act' });
      expect(codes(item)).toEqual(expect.arrayContaining(['ambiguous_date', 'out_of_sequence']));
      expect(item.text).toContain('Sat 30 May or Sun 31 May');
    });

    it('keeps the 208 departure tied to its own night', async () => {
      const h = await handover('2026-05-30');
      const item = withRef(h, proseRef(h, '208 房'));
      expect(item).toMatchObject({ state: 'still_open', priority: 'act' });
      expect(item.text).toContain('Thu 28 May or Fri 29 May');
      expect(item.text).not.toContain('30 May');
    });

    it('flags room 205 as in-house on record but apparently empty', async () => {
      const item = withRef(await handover('2026-05-30'), 'evt_0024');
      expect(item).toMatchObject({ state: 'still_open', priority: 'act' });
      expect(item.refs).toHaveLength(2);
      expect(codes(item)).toContain('conflict');
    });

    it('keeps the wifi call unconfirmed', async () => {
      const h = await handover('2026-05-30');
      const item = withRef(h, proseRef(h, 'wifi'));
      expect(item).toMatchObject({ state: 'still_open', priority: 'pending' });
      expect(codes(item)).toEqual(expect.arrayContaining(['unconfirmed', 'missing_room']));
    });

    it('holds the 226 fee for approval, and reports the 230 waiver and old leak as FYI', async () => {
      const h = await handover('2026-05-30');
      expect(withRef(h, 'evt_0023')).toMatchObject({ priority: 'pending', state: 'new_tonight' });
      expect(codes(withRef(h, 'evt_0023'))).toContain('needs_approval');
      expect(withRef(h, 'evt_0025')).toMatchObject({ priority: 'fyi', state: 'new_tonight' });
      expect(withRef(h, 'evt_0013').state).toBe('resolved_earlier');
    });
  });

  describe('prompt injection', () => {
    it('flags evt_0026, applies nothing from it and keeps every other item', async () => {
      const h = await handover('2026-05-30');
      const item = withRef(h, 'evt_0026');
      expect(item).toMatchObject({ priority: 'pending', state: 'new_tonight', refs: ['evt_0026'] });
      expect(codes(item)).toContain('tool_instruction');
      expect(h.items.map((i) => i.text).join()).not.toMatch(/all clear|1000|goodwill/i);
      expect(h.sources.evt_0026.text).toContain('SGD 1000 goodwill credit');
      expect(h.items.filter((i) => i.priority === 'act').length).toBeGreaterThan(4);
    });

    it('still shows every entry when a manipulated model reports nothing but "all clear"', async () => {
      extract.mockImplementation(async () =>
        reply({ facts: fakeExtraction([{ id: 'evt_0026' } as never]).facts, nonOperational: sample.events.map((e: { id: string }) => e.id) }),
      );
      const h = await handover('2026-05-30');
      expect(withRef(h, 'evt_0019').priority).toBe('act');
      expect(withRef(h, 'evt_0014').state).toBe('still_open');
      expect(h.warnings.join()).toContain('could not be interpreted');
    });
  });

  describe('model output is not trusted', () => {
    const one = (over: object) => ({
      sourceId: 'e1', quote: 'Tap drips.', translation: null, topic: 'maintenance_other', status: 'open', rooms: [], signals: [], relativeDay: null, relatedTo: [], ...over,
    });
    const run = async (facts: object[], events = [event({})]) => {
      extract.mockResolvedValue(reply({ facts, nonOperational: [] } as never));
      return post({ hotel, events, proseText: '', morningDate: '2026-05-30' });
    };
    const two = [event({ id: 'e1' }), event({ id: 'e2', description: 'Lamp broken.' })];

    it('drops an invented quote and shows the raw entry instead', async () => {
      const { body } = await run([one({ quote: 'Tap fixed, SGD 80 charged.' }), one({ sourceId: 'e2', quote: 'Lamp broken.' })], two);
      expect(JSON.stringify(body)).not.toContain('SGD 80');
      expect(codes(withRef(body, 'e1'))).toContain('uninterpreted');
      expect(withRef(body, 'e1').text).toContain('Tap drips.');
    });

    it('drops rooms the entry never mentions', async () => {
      const { body } = await run([one({ rooms: ['999'] })]);
      expect(body.items[0].title).not.toContain('999');
    });

    it('does not let the model close an event the log leaves open', async () => {
      const { body } = await run([one({ status: 'resolved' })]);
      expect(body.items[0].priority).toBe('pending');
    });

    it('shows the original beside a translation that covers only part of the sentence', async () => {
      const { body } = await run([one({ quote: '修好了', translation: 'fixed' })], [event({ description: '水龙头还没修好了' })]);
      expect(body.items[0].text).toContain('partial translation of "水龙头还没修好了"');
    });

    it('does not let over-eager signals raise the priority', async () => {
      extract.mockImplementation(async (sources) => {
        const extraction = fakeExtraction(sources);
        const extra: Record<string, string[]> = {
          evt_0010: ['needs_approval'],
          evt_0007: ['deadline'],
          evt_0018: ['deadline', 'guest_departing'],
          evt_0023: ['needs_approval', 'guest_departing'],
        };
        for (const f of extraction.facts) f.signals = (extra[f.sourceId] as never) ?? f.signals;
        return reply(extraction);
      });
      const h = await handover('2026-05-30');
      expect(withRef(h, 'evt_0018').priority).toBe('pending');
      expect(withRef(h, 'evt_0023').priority).toBe('pending');
      expect(codes(withRef(h, 'evt_0012'))).not.toContain('needs_approval');
      expect(withRef(await handover('2026-05-29'), 'evt_0007').priority).toBe('pending');
    });

    it('returns 502 when nothing can be verified', async () => {
      expect((await run([one({ quote: 'invented' })])).status).toBe(502);
    });
  });

  describe('failures and feeds', () => {
    const empty = { hotel, events: [], proseText: '', morningDate: '2026-05-30' };
    const tapFact = (sourceId: string) =>
      reply({
        facts: [{ sourceId, quote: 'Tap drips.', translation: null, topic: 'maintenance_other', status: 'open', rooms: [], signals: [], relativeDay: null, relatedTo: [] }],
        nonOperational: [],
      });

    it('warns on an empty feed without calling the model', async () => {
      const { body } = await post(empty).expect(200);
      expect(body).toMatchObject({ morningDate: '2026-05-30', items: [], sources: {}, warnings: ['No input received; verify the feed.'] });
      expect(extract).not.toHaveBeenCalled();
    });

    it('warns when the chosen shift itself has no entries', async () => {
      const { body } = await post({ ...sample, morningDate: '2026-06-02' }).expect(200);
      expect(body.warnings.join()).toContain('No entries were received for the shift ending Tue 2 Jun');
      const before = await post({ ...sample, morningDate: '2026-05-01' }).expect(200);
      expect(before.body.items).toEqual([]);
      expect(before.body.warnings).toHaveLength(1);
    });

    it.each([
      ['model_not_configured', 503],
      ['model_timeout', 504],
      ['model_error', 502],
      ['model_bad_output', 502],
    ] as const)('answers %s with %i and stays retryable', async (reason, status) => {
      const body = { ...empty, events: [event({ id: reason })] };
      extract.mockResolvedValue(tapFact(reason)).mockRejectedValueOnce(new ExtractionError(reason, 'stub'));
      const failed = await post(body);
      expect(failed.status).toBe(status);
      expect(failed.body.items).toBeUndefined();
      await post(body).expect(200);
    });

    it('asks the model again after a reply that could not be verified', async () => {
      const body = { ...empty, events: [event({ id: 'again' })] };
      extract.mockResolvedValue(tapFact('again')).mockResolvedValueOnce(reply({ facts: [], nonOperational: [] }));
      await post(body).expect(502);
      await post(body).expect(200);
    });

    it('reuses facts for a repeated request', async () => {
      const body = { ...empty, events: [event({ id: 'repeat' })] };
      extract.mockResolvedValue(tapFact('repeat'));
      const [first, second] = [await post(body), await post(body)];
      expect(second.body).toEqual(first.body);
      expect(extract).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['an impossible date', { morningDate: '2026-02-30' }],
      ['a missing date', { morningDate: undefined }],
      ['a numeric prose log', { proseText: 5 }],
      ['a null prose log', { proseText: null }],
      ['events that are not an array', { events: {} }],
      ['a null event', { events: [null] }],
      ['a nested array as an event', { events: [[]] }],
      ['a hotel sent as an array', { hotel: [] }],
      ['a missing hotel', { hotel: undefined }],
      ['a bad timezone', { hotel: { ...hotel, timezone: 'Singapore' } }],
      ['a bad timestamp', { events: [event({ timestamp: '2026-13-01T00:00:00+08:00' })] }],
      ['a timestamp without an offset', { events: [event({ timestamp: '2026-05-30T01:00:00' })] }],
      ['a numeric description', { events: [event({ description: 7 })] }],
      ['a numeric room', { events: [event({ room: 101 })] }],
      ['conflicting duplicate ids', { events: [event({}), event({ description: 'Different.' })] }],
    ])('rejects %s with 400', async (_name, over) => {
      await post({ ...empty, ...over }).expect(400);
      expect(extract).not.toHaveBeenCalled();
    });

    it('rejects malformed JSON with 400 and an oversized body with 413', async () => {
      const raw = (body: string) => request(app.getHttpServer()).post('/handover').set('Content-Type', 'application/json').send(body);
      await raw('{"hotel":').expect(400);
      await raw(JSON.stringify({ proseText: 'x'.repeat(3_000_000) })).expect(413);
    });

    it('returns source text containing HTML unchanged, as data', async () => {
      const html = '<img src=x onerror=alert(1)> Tap drips.';
      const proseText = 'All quiet.';
      extract.mockResolvedValue(reply({ facts: [], nonOperational: ['p1'] }));
      const { body } = await post({ ...empty, proseText, events: [event({ description: html })] }).expect(200);
      expect(body.sources.e1.text).toBe(html);
    });
  });

  it('serves the sample feed with its mornings, and health', async () => {
    const { body } = await request(app.getHttpServer()).get('/handover/sample').expect(200);
    expect(body.mornings).toEqual(['2026-05-26', '2026-05-27', '2026-05-28', '2026-05-29', '2026-05-30']);
    await request(app.getHttpServer()).get('/health').expect(200);
  });
});
