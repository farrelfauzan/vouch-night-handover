/** One log entry as the model sees it. Everything in it is untrusted guest or staff text. */
export class SourceEntryDto {
  id: string;
  kind: 'event' | 'prose';
  text: string;
  /** Hotel-local time of an event, or the night a prose excerpt belongs to. */
  logged: string;
  type: string | null;
  room: string | null;
  guest: string | null;
  status: string | null;
}
