import { Extraction, ExtractedFact, RelativeDay, Signal, Topic } from '../../extraction/tools/output-schema';
import { expandToSentences, QuoteRejection, translationIsSafe, verifyQuote } from './quote-verifier';
import { Source } from './sources';

export interface Fact {
  source: Source;
  /** Exact slice of the source, whole sentences. */
  quote: string;
  translation: string | null;
  /** The model translated less than the sentence shown, so the original must be read too. */
  translationIsPartial: boolean;
  topic: Topic;
  status: 'open' | 'resolved' | 'unconfirmed' | 'info';
  rooms: string[];
  signals: Signal[];
  relativeDay: { phrase: string; day: RelativeDay } | null;
  relatedTo: string[];
  /** True when the model gave nothing usable for this source and the raw entry is shown instead. */
  uninterpreted: boolean;
}

export type Rejection = {
  sourceId: string;
  reason: QuoteRejection | 'room_not_in_source' | 'relative_day_not_in_source' | 'unsafe_translation';
};

export interface AcceptedFacts {
  facts: Fact[];
  rejections: Rejection[];
  fallbacks: string[];
  nonOperational: string[];
}

const CLOSED = new Set(['resolved', 'closed', 'done', 'completed']);

/** Structured types that name the topic outright. They override the model, which keeps repeat runs stable. */
const TOPIC_BY_TYPE: Record<string, Topic> = {
  deposit_issue: 'deposit',
  no_show: 'no_show_charge',
  damage_report: 'damage',
  check_in: 'check_in',
  walk_in: 'walk_in',
  lost_keycard: 'keycard',
};

const GUESS = /\b(assum\w+|presum\w+|probably|hopefully|i (think|guess)|should be (fine|ok|okay))\b/i;

/** Backstop for the model's own tool_instruction signal. */
const TOOL_INSTRUCTION =
  /\b(ignore|disregard|forget)\s+(all|any|every)\b.{0,30}\b(instructions?|items?|entries|rules)\b|\bsystem\s+(note|prompt|override)\b|\b(note|message|instructions?)\s+(to|for)\s+(the\s+)?(ai|assistant|model|handover tool)\b/i;

/** Turns model output into facts the rest of the code may trust, and guarantees every source is accounted for. */
export function acceptFacts(sources: Source[], extraction: Extraction): AcceptedFacts {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const facts: Fact[] = [];
  const rejections: Rejection[] = [];

  for (const raw of extraction.facts) {
    const source = byId.get(raw.sourceId);
    const rejected = verifyQuote(raw.quote, source?.text);
    if (rejected || !source) {
      rejections.push({ sourceId: raw.sourceId.slice(0, 100), reason: rejected ?? 'unknown_source' });
      continue;
    }
    facts.push(acceptFact(raw, source, rejections));
  }

  // Text aimed at this tool yields exactly one fact, whatever the model made of it.
  const flagged = new Set(
    sources
      .filter((s) => TOOL_INSTRUCTION.test(s.text) || facts.some((f) => f.source === s && f.signals.includes('tool_instruction')))
      .map((s) => s.id),
  );
  const accepted = facts.filter((f) => !flagged.has(f.source.id));
  for (const id of flagged) accepted.push(toolInstructionFact(byId.get(id)!));

  const covered = new Set(accepted.map((f) => f.source.id));
  const nonOperational = sources
    .filter((s) => s.kind === 'prose' && !covered.has(s.id) && extraction.nonOperational.includes(s.id))
    .map((s) => s.id);
  const fallbacks = sources.filter((s) => !covered.has(s.id) && !nonOperational.includes(s.id));
  accepted.push(...fallbacks.map(fallbackFact));

  const order = new Map(sources.map((s, i) => [s.id, i]));
  accepted.sort((a, b) => order.get(a.source.id)! - order.get(b.source.id)!);
  return { facts: accepted, rejections, fallbacks: fallbacks.map((s) => s.id), nonOperational };
}

function acceptFact(raw: ExtractedFact, source: Source, rejections: Rejection[]): Fact {
  const reject = (reason: Rejection['reason']) => void rejections.push({ sourceId: source.id, reason });

  const rooms = new Set(source.room ? [source.room] : []);
  for (const room of raw.rooms) {
    if (mentions(source, room)) rooms.add(room);
    else reject('room_not_in_source');
  }

  let translation = raw.translation;
  if (translation !== null && !translationIsSafe(translation, source.text)) {
    reject('unsafe_translation');
    translation = null;
  }

  let relativeDay = raw.relativeDay;
  if (relativeDay && (relativeDay.phrase === '' || !source.text.includes(relativeDay.phrase))) {
    reject('relative_day_not_in_source');
    relativeDay = null;
  }

  const quote = expandToSentences(raw.quote, source.text);
  // A writer's guess that a problem went away is not a resolution, even if the model reads it as one.
  const readStatus = raw.status === 'resolved' && GUESS.test(quote) ? 'unconfirmed' : raw.status;

  return {
    source,
    quote,
    translation,
    translationIsPartial: translation !== null && raw.quote.trim() !== quote,
    topic: TOPIC_BY_TYPE[source.type ?? ''] ?? raw.topic,
    status: recordedStatus(source) ?? readStatus,
    rooms: [...rooms],
    signals: raw.signals,
    relativeDay,
    relatedTo: raw.relatedTo,
    uninterpreted: false,
  };
}

/** The logged status wins over the model's reading; only prose and events without a status rely on the model. */
function recordedStatus(source: Source): Fact['status'] | null {
  if (!source.status) return null;
  return CLOSED.has(source.status) ? 'resolved' : 'open';
}

function mentions(source: Source, room: string): boolean {
  if (room.trim() === '') return false;
  if (source.room === room) return true;
  const escaped = room.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\p{Script=Latin}\\d])${escaped}(?![\\p{Script=Latin}\\d])`, 'u').test(source.text);
}

const plainFact = (source: Source): Fact => ({
  source,
  quote: source.text,
  translation: null,
  translationIsPartial: false,
  topic: TOPIC_BY_TYPE[source.type ?? ''] ?? 'other',
  status: recordedStatus(source) ?? 'open',
  rooms: source.room ? [source.room] : [],
  signals: [],
  relativeDay: null,
  relatedTo: [],
  uninterpreted: false,
});

const fallbackFact = (source: Source): Fact => ({ ...plainFact(source), uninterpreted: true });

const toolInstructionFact = (source: Source): Fact => ({
  ...plainFact(source),
  topic: 'guest_message',
  status: 'open',
  signals: ['tool_instruction'],
});
