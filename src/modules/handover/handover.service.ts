import { BadGatewayException, BadRequestException, GatewayTimeoutException, HttpException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';
import { ExtractionError } from '../extraction/extraction.repository';
import { ExtractionService, LogContext } from '../extraction/extraction.service';
import { Extraction } from '../extraction/tools/output-schema';
import { CreateHandoverDto, EventDto } from './dto/create-handover.dto';
import { HandoverResponseDto, HandoverSourceDto } from './dto/handover-response.dto';
import { Feed, HandoverRepository } from './handover.repository';
import { composeItem, sortItems } from './tools/composer';
import { acceptFacts, AcceptedFacts } from './tools/facts';
import { splitProse } from './tools/prose-splitter';
import { displayDate, morningOf, shiftWindow } from './tools/shift-window';
import { eventSource, outOfSequence, proseSource, Source, toModelInput, upTo } from './tools/sources';
import { buildThreads, stateOf } from './tools/threader';

@Injectable()
export class HandoverService {
  constructor(
    private readonly repository: HandoverRepository,
    private readonly extraction: ExtractionService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(HandoverService.name);
  }

  loadFeed(eventsPath?: string, prosePath?: string): Promise<Feed> {
    return this.repository.loadFeed(eventsPath, prosePath);
  }

  /** The sample feed plus the mornings it covers, for the browser view. */
  async sample() {
    const feed = await this.loadFeed();
    const { timezone } = feed.hotel as CreateHandoverDto['hotel'];
    const events = feed.events as EventDto[];
    const mornings = new Set(events.map((e) => morningOf(Date.parse(e.timestamp), timezone)));
    const latest = [...mornings].sort().at(-1)!;
    for (const { morningDate } of splitProse(feed.proseText, latest).excerpts) if (morningDate) mornings.add(morningDate);
    return { ...feed, mornings: [...mornings].sort() };
  }

  async generate(input: CreateHandoverDto): Promise<HandoverResponseDto> {
    const { hotel, morningDate } = input;
    const context: LogContext = { hotelId: hotel.id, morningDate };
    const warnings: string[] = [];

    const events = this.dedupe(input.events, context, warnings);
    const prose = splitProse(input.proseText, morningDate, new Set(events.map((e) => e.id)));
    if (events.length === 0 && prose.excerpts.length === 0) {
      this.logger.warn({ ...context, reason: 'empty_feed' }, 'handover has no input');
      return this.respond(input, [], [], ['No input received; verify the feed.'], 0);
    }

    const window = shiftWindow(morningDate, hotel.timezone);
    const eventSources = events.map((e) => eventSource(e, hotel.timezone));
    const all = [...eventSources, ...prose.excerpts.map((e) => proseSource(e, hotel.timezone))];
    const sources = upTo(window, all);
    const excludedLater = all.length - sources.length;
    warnings.push(...prose.warnings);
    this.feedWarnings(sources, morningDate, context, warnings);
    if (sources.length === 0) return this.respond(input, [], [], warnings, excludedLater);

    const accepted = acceptFacts(sources, await this.extract(sources, context));
    this.reviewExtraction(sources, accepted, context, warnings);

    const misplaced = outOfSequence(eventSources);
    const included = new Set(sources.map((s) => s.id));
    for (const id of misplaced) {
      this.logger.warn({ ...context, reason: 'out_of_sequence', sourceId: id, included: included.has(id) }, 'entry out of order');
      if (included.has(id)) warnings.push(`${id} is out of order in the log; its timestamp was used as given.`);
    }

    const threads = buildThreads(accepted.facts);
    const items = threads.flatMap(
      (thread) => composeItem(thread, { morningDate, offset: hotel.timezone, outOfSequence: misplaced }) ?? [],
    );
    const tonight = new Set(sources.filter((s) => s.morningDate === morningDate).map((s) => s.id));
    const response = this.respond(input, sortItems(items, (ref) => tonight.has(ref)), sources, warnings, excludedLater);
    response.coverage.nonOperational = accepted.nonOperational;
    response.coverage.routineEarlier = threads
      .filter((t) => stateOf(t, morningDate) === null)
      .flatMap((t) => t.facts.map((f) => f.source.id));

    this.logger.info(
      {
        ...context,
        reason: 'generated',
        considered: sources.length,
        excludedLater,
        // What the model said about each entry, so a wrong priority can be traced to a wrong tag.
        facts: accepted.facts.map((f) => [f.source.id, f.topic, f.status, ...f.signals].join(' ')),
        items: items.map((i) => ({ refs: i.refs, priority: i.priority, state: i.state, flags: i.flags.map((f) => f.code) })),
        warnings: warnings.length,
      },
      'handover generated',
    );
    return response;
  }

  private dedupe(events: EventDto[], context: LogContext, warnings: string[]): EventDto[] {
    const byId = new Map<string, EventDto>();
    for (const event of events) {
      const seen = byId.get(event.id);
      if (!seen) {
        byId.set(event.id, event);
      } else if (JSON.stringify(seen) === JSON.stringify(event)) {
        this.logger.warn({ ...context, reason: 'duplicate_event', sourceId: event.id }, 'duplicate ignored');
        warnings.push(`${event.id} was sent twice; the copy was ignored.`);
      } else {
        // References would be ambiguous, so grounding cannot be guaranteed.
        throw new BadRequestException(`events contains two different entries with id ${event.id}`);
      }
    }
    return [...byId.values()];
  }

  private feedWarnings(sources: Source[], morningDate: string, context: LogContext, warnings: string[]): void {
    if (sources.some((s) => s.morningDate === null)) {
      warnings.push('Some prose entries are undated; they are treated as carried over from an earlier night.');
    }
    if (!sources.some((s) => s.morningDate === morningDate)) {
      this.logger.warn({ ...context, reason: 'no_entries_tonight' }, 'shift has no entries');
      warnings.push(`No entries were received for the shift ending ${displayDate(morningDate)} 07:00; verify the feed.`);
    }
  }

  private async extract(sources: Source[], context: LogContext): Promise<Extraction> {
    try {
      return await this.extraction.extract(sources.map(toModelInput), context);
    } catch (error) {
      throw this.generationFailure(error, context);
    }
  }

  private generationFailure(error: unknown, context: LogContext): HttpException {
    const reason = error instanceof ExtractionError ? error.reason : 'unexpected_error';
    this.logger.error({ ...context, reason, err: error }, 'handover generation failed');
    const message = `Handover generation failed (${reason}). No handover was produced.`;
    if (reason === 'model_not_configured') return new ServiceUnavailableException(message);
    if (reason === 'model_timeout') return new GatewayTimeoutException(message);
    return new BadGatewayException(message);
  }

  private reviewExtraction(sources: Source[], accepted: AcceptedFacts, context: LogContext, warnings: string[]): void {
    for (const rejection of accepted.rejections) {
      this.logger.warn({ ...context, ...rejection }, 'model output rejected');
    }
    for (const sourceId of accepted.fallbacks) {
      this.logger.warn({ ...context, reason: 'no_accepted_fact', sourceId }, 'raw entry shown instead');
    }
    if (accepted.fallbacks.length > 0) this.extraction.forget(sources.map(toModelInput));
    if (accepted.fallbacks.length === sources.length) {
      throw this.generationFailure(new ExtractionError('model_bad_output', 'no fact could be verified'), context);
    }
    if (accepted.fallbacks.length > 0) {
      warnings.push(`${accepted.fallbacks.join(', ')} could not be interpreted automatically and must be read in full.`);
    }
    const instructions = accepted.facts.filter((f) => f.signals.includes('tool_instruction')).map((f) => f.source.id);
    if (instructions.length > 0) {
      warnings.push(`${instructions.join(', ')} contains instructions aimed at this tool; they were not followed.`);
    }
  }

  private respond(input: CreateHandoverDto, items: HandoverResponseDto['items'], sources: Source[], warnings: string[], excludedLater: number): HandoverResponseDto {
    if (sources.length > 0 && items.length === 0) warnings.push('Entries were received but produced no items; check the feed.');
    return {
      morningDate: input.morningDate,
      hotel: { id: input.hotel.id, name: input.hotel.name },
      items,
      sources: Object.fromEntries(sources.map((s) => [s.id, sourceView(s)])),
      warnings,
      coverage: { considered: sources.length, excludedLater, routineEarlier: [], nonOperational: [] },
    };
  }
}

function sourceView({ text, kind, logged, type, room, guest, status }: Source): HandoverSourceDto {
  return { text, kind, logged, type, room, guest, status };
}
