export type HandoverPriority = 'act' | 'pending' | 'fyi';
export type HandoverState = 'still_open' | 'newly_resolved' | 'new_tonight' | 'resolved_earlier';

export class HandoverFlagDto {
  code: string;
  message: string;
}

export class TimelineEntryDto {
  ref: string;
  logged: string;
  /** Verbatim. */
  quote: string;
  translation: string | null;
}

export class HandoverItemDto {
  /** Self-contained: title, evidence and flags in one string. */
  text: string;
  priority: HandoverPriority;
  state: HandoverState;
  refs: string[];
  title: string;
  statement: string;
  since: string | null;
  flags: HandoverFlagDto[];
  timeline: TimelineEntryDto[];
}

export class HandoverSourceDto {
  text: string;
  kind: 'event' | 'prose';
  logged: string;
  type: string | null;
  room: string | null;
  guest: string | null;
  status: string | null;
}

export class HandoverCoverageDto {
  /** Entries up to the end of the chosen shift. */
  considered: number;
  /** Entries left out because they are later than the chosen morning. */
  excludedLater: number;
  /** Routine entries from earlier nights, closed when they were logged. */
  routineEarlier: string[];
  /** Greetings and sign-offs in the prose log. */
  nonOperational: string[];
}

export class HandoverResponseDto {
  morningDate: string;
  hotel: { id: string; name: string };
  items: HandoverItemDto[];
  sources: Record<string, HandoverSourceDto>;
  warnings: string[];
  coverage: HandoverCoverageDto;
}
