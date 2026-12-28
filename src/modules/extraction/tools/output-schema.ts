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
