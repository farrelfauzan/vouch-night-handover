import { z } from 'zod';

/** What an entry is about. Code threads and prioritises on this, so keep the values few and distinct. */
export const TOPICS = [
  'deposit',
  'no_show_charge',
  'billing',
  'damage',
  'passport_registration',
  'identity_check',
  'occupancy_mismatch',
  'climate',
  'water_leak',
  'safe_access',
  'network',
  'equipment',
  'maintenance_other',
  'noise',
  'service_complaint',
  'medical',
  'security',
  'keycard',
  'check_in',
  'checkout_request',
  'walk_in',
  'parcel',
  'guest_message',
  'other',
] as const;
export type Topic = (typeof TOPICS)[number];

export const SIGNALS = ['guest_departing', 'guest_blocked', 'disputed', 'needs_approval', 'deadline', 'tool_instruction'] as const;
export type Signal = (typeof SIGNALS)[number];

const DAYS = ['today', 'tomorrow', 'sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;
export type RelativeDay = (typeof DAYS)[number];

export const factSchema = z.object({
  sourceId: z.string(),
  quote: z.string().describe('Exact, character-for-character copy of one continuous passage of the entry text'),
  translation: z.string().nullable().describe('Plain English translation of the quote if it is not English, else null'),
  topic: z.enum(TOPICS),
  status: z.enum(['open', 'resolved', 'unconfirmed', 'info']),
  rooms: z.array(z.string()).describe('Room numbers this issue concerns, as written in the entry'),
  signals: z.array(z.enum(SIGNALS)),
  relativeDay: z
    .object({ phrase: z.string().describe('Exact words from the entry'), day: z.enum(DAYS) })
    .nullable()
    .describe('A day named relative to when the entry was written, for a departure or a scheduled action'),
  relatedTo: z.array(z.string()).describe('Ids of other entries about this same underlying issue'),
});

export const extractionSchema = z.object({
  facts: z.array(factSchema),
  nonOperational: z.array(z.string()).describe('Ids of entries that are only greetings, sign-offs or lead-ins'),
});

export type ExtractedFact = z.infer<typeof factSchema>;
export type Extraction = z.infer<typeof extractionSchema>;

/** The same schema for the API request, without the dialect marker some providers reject. */
export function extractionJsonSchema(): Record<string, unknown> {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(extractionSchema, { target: 'draft-7' });
  return schema;
}

export type ParsedExtraction = { extraction: Extraction } | { problem: string };

/**
 * Validates a reply. The problem names fields and error codes only, never values, so it is safe to log.
 * Some models wrap JSON in a code fence.
 */
export function parseExtraction(content: string): ParsedExtraction {
  const json = content.trim().replace(/^```(?:json)?\s*\n([\s\S]*)\n```$/, '$1');
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    const shape = `${json.startsWith('{') ? 'starts' : 'does not start'} as an object, ${json.endsWith('}') ? 'closed' : 'cut off'}`;
    return { problem: `not JSON (${content.length} characters, ${shape})` };
  }
  const result = extractionSchema.safeParse(value);
  if (result.success) return { extraction: result.data };
  const issues = result.error.issues.map((i) => `${i.path.join('.') || '(root)'} ${i.code}`);
  return { problem: `${issues.length} schema problems: ${issues.slice(0, 8).join(', ')}` };
}
