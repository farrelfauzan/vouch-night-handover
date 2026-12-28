import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Injectable } from '@nestjs/common';

export interface Feed {
  hotel: unknown;
  events: unknown;
  proseText: string;
}

const DATA_DIR = join(process.cwd(), 'data');
export const SAMPLE_EVENTS = join(DATA_DIR, 'events.json');
export const SAMPLE_PROSE = join(DATA_DIR, 'night-logs.md');

/** Where a hotel's raw feed comes from. Files today; a database per hotel would replace this class only. */
@Injectable()
export class HandoverRepository {
  async loadFeed(eventsPath = SAMPLE_EVENTS, prosePath = SAMPLE_PROSE): Promise<Feed> {
    const [events, proseText] = await Promise.all([readFile(eventsPath, 'utf8'), readFile(prosePath, 'utf8')]);
    const parsed = JSON.parse(events) as { hotel?: unknown; events?: unknown };
    return { hotel: parsed.hotel, events: parsed.events, proseText };
  }
}
