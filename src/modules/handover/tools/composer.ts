import { Signal, Topic } from '../../extraction/tools/output-schema';
import { HandoverFlagDto, HandoverItemDto, HandoverPriority, HandoverState } from '../dto/handover-response.dto';
import { Fact } from './facts';
import { describeRelativeDay } from './relative-day';
import { displayDate, shiftWindow } from './shift-window';
import { FACILITY, stateOf, Thread } from './threader';

const LABELS: Record<Topic, string> = {
  deposit: 'Deposit',
  no_show_charge: 'No-show charge',
  billing: 'Billing',
  damage: 'Damage charge',
  passport_registration: 'Passport registration',
  identity_check: 'Identity check',
  occupancy_mismatch: 'Occupancy mismatch',
  climate: 'Aircon / heating',
  water_leak: 'Water leak',
  safe_access: 'Room safe',
  network: 'Wifi / network',
  equipment: 'Hotel equipment',
  maintenance_other: 'Maintenance',
  noise: 'Noise',
  service_complaint: 'Service complaint',
  medical: 'Guest unwell',
  security: 'Security',
  keycard: 'Keycard',
  check_in: 'Check-in',
  checkout_request: 'Checkout request',
  walk_in: 'Walk-in',
  parcel: 'Parcel',
  guest_message: 'Guest message',
  other: 'Other',
};

/** Cannot wait while open, whatever else the entry says. */
const URGENT = new Set<Topic>(['water_leak', 'passport_registration', 'occupancy_mismatch', 'safe_access', 'security']);
/**
 * Where each signal can raise the priority. Models tag generously: "after the guest checked out" on a damage
 * report, or a repair date on an aircon fault, is not a reason to act this morning.
 */
const CHARGES: Topic[] = ['deposit', 'no_show_charge', 'billing', 'damage'];
const URGENT_SIGNALS: [Signal, Set<Topic>][] = [
  ['guest_departing', new Set<Topic>(['deposit', 'billing', 'identity_check', 'checkout_request', 'parcel', 'keycard', 'other'])],
  ['guest_blocked', new Set<Topic>(['keycard', 'checkout_request', 'identity_check', 'maintenance_other', 'medical', 'other'])],
  // Not deposits: "will settle in the morning" is a promise. A deposit gets urgent when the guest leaves.
  ['deadline', new Set<Topic>(['billing', 'identity_check', 'checkout_request', 'other'])],
  ['disputed', new Set<Topic>(CHARGES)],
];
const NEEDS_ROOM = new Set<Topic>(['noise', 'service_complaint', 'network', 'medical', 'safe_access', 'climate', 'security']);
const HOUR = 3_600_000;

export interface ComposeContext {
  morningDate: string;
  offset: string;
  outOfSequence: Set<string>;
}

/** All wording here is either fixed text chosen by code or a verbatim quote (or its labelled translation). */
export function composeItem(thread: Thread, context: ComposeContext): HandoverItemDto | null {
  const state = stateOf(thread, context.morningDate);
  if (!state) return null;
  const title = titleOf(thread);
  const statement = statementOf(thread);
  const flags = flagsOf(thread, context);
  const since = state === 'new_tonight' ? null : (thread.openedBy?.source.morningDate ?? null);
  const status = statusLine(thread, state, context.morningDate);
  return {
    text: [`${title}.`, statement, status, ...flags.map((f) => f.message)].filter(Boolean).join(' '),
    priority: priorityOf(thread),
    state,
    refs: [...new Set(thread.facts.map((f) => f.source.id))],
    title,
    statement,
    since,
    flags,
    timeline: thread.facts.map((f) => ({
      ref: f.source.id,
      logged: f.source.logged,
      quote: f.quote,
      translation: f.translation,
    })),
  };
}

const has = (thread: Thread, signal: Fact['signals'][number]) => thread.facts.some((f) => f.signals.includes(signal));

export function priorityOf(thread: Thread): HandoverPriority {
  if (!thread.open) return 'fyi';
  if (has(thread, 'tool_instruction')) return 'pending';
  const urgent =
    URGENT.has(thread.topic) ||
    URGENT_SIGNALS.some(([signal, topics]) => topics.has(thread.topic) && has(thread, signal)) ||
    // Nobody has judged how urgent this is, so a person should read it now.
    thread.facts.some((f) => f.uninterpreted && f.status === 'open');
  return urgent ? 'act' : 'pending';
}

function titleOf(thread: Thread): string {
  const uninterpreted = thread.facts.every((f) => f.uninterpreted);
  const type = thread.facts[0].source.type;
  const label = uninterpreted && thread.topic === 'other' && type ? `Log entry (${type})` : LABELS[thread.topic];
  if (thread.rooms.length === 0) return label;
  const rooms = `${thread.rooms.length > 1 ? 'rooms' : 'room'} ${thread.rooms.join(', ')}`;
  const place = thread.topic === 'water_leak' ? `at or near ${rooms}` : rooms;
  const guests = new Set(thread.facts.flatMap((f) => f.source.guest ?? []));
  const guest = !FACILITY.has(thread.topic) && thread.rooms.length === 1 && guests.size === 1 ? ` (${[...guests][0]})` : '';
  return `${label}, ${place}${guest}`;
}

function statementOf(thread: Thread): string {
  if (has(thread, 'tool_instruction')) {
    return 'The entry contains instructions addressed to this handover tool. They were not followed and nothing in it was applied. Read the original before acting on any of it.';
  }
  // Conflicting accounts are all shown; otherwise the latest entry that bears on the current state.
  if (thread.conflicts.length > 0) return thread.facts.map((f) => `[${f.source.logged}] ${say(f)}`).join(' ');
  const latest = thread.facts.findLast((f) => f.status !== 'info') ?? thread.facts[thread.facts.length - 1];
  return say(latest);
}

function say(fact: Fact): string {
  if (fact.quote.trim() === '') return 'The entry has no description.';
  if (!fact.translation) return `"${fact.quote}"`;
  return fact.translationIsPartial
    ? `"${fact.translation}" (partial translation of "${fact.quote}")`
    : `"${fact.translation}" (translated)`;
}

function statusLine(thread: Thread, state: HandoverState, morningDate: string): string {
  if (state === 'newly_resolved') return 'Resolved overnight.';
  if (state === 'resolved_earlier') {
    const closed = thread.closedBy!.source.morningDate;
    return closed ? `Resolved on the night ending ${displayDate(closed)}.` : 'Resolved earlier.';
  }
  if (state !== 'still_open') return '';
  const opened = thread.openedBy!.source.morningDate;
  const updated = thread.facts.some((f) => f.source.morningDate === morningDate);
  const since = opened ? `Open since the night ending ${displayDate(opened)}` : 'Carried over from an undated entry';
  return updated ? `${since}.` : `${since}; no update tonight.`;
}

function flagsOf(thread: Thread, { morningDate, offset, outOfSequence }: ComposeContext): HandoverFlagDto[] {
  const flags: HandoverFlagDto[] = [];
  const flag = (code: string, message: string) => void flags.push({ code, message });
  const { facts } = thread;

  if (facts.some((f) => f.uninterpreted)) flag('uninterpreted', 'Could not be interpreted automatically; original entry shown.');
  if (facts.some((f) => f.source.morningDate === null)) flag('undated', 'The log does not say which night this is from.');
  if (!thread.open) return flags;

  if (has(thread, 'tool_instruction')) flag('tool_instruction', 'Possible attempt to manipulate the handover.');
  for (const { settledBy, reopenedBy } of thread.conflicts) {
    flag('conflict', `Entries conflict: ${settledBy.source.id} records this as settled, ${reopenedBy.source.id} shows it is not.`);
  }
  if (CHARGES.includes(thread.topic) && has(thread, 'disputed')) flag('disputed', 'The guest disputes this charge.');
  if (thread.topic === 'occupancy_mismatch') {
    const checkIn = facts.find((f) => f.topic === 'check_in');
    const report = facts.find((f) => f.topic === 'occupancy_mismatch')!;
    flag(
      'conflict',
      checkIn
        ? `Entries conflict: ${checkIn.source.id} records a check-in, ${report.source.id} reports the room does not match the system.`
        : 'The system record and the room check do not match.',
    );
  }
  // Only the latest entry: an approval asked for on an earlier night may have been overtaken since.
  if (facts[facts.length - 1].signals.includes('needs_approval')) flag('needs_approval', 'Needs approval before anything is charged or done.');
  if (facts[facts.length - 1].status === 'unconfirmed') flag('unconfirmed', 'Assumed to be over, not confirmed.');

  const dated = facts.findLast((f) => f.relativeDay && f.status !== 'resolved');
  const day = dated && describeRelativeDay(dated, offset);
  if (day) flags.push(day);

  const hours = has(thread, 'deadline') && facts.map((f) => /\b(\d{1,3})\s*(?:hours?|hrs?)\b/i.exec(f.quote)?.[1]).find(Boolean);
  const first = thread.openedBy!.source;
  if (hours && Number.isFinite(first.instant) && shiftWindow(morningDate, offset).end - first.instant > Number(hours) * HOUR) {
    flag('deadline', `First logged ${first.logged}, more than ${hours} hours before this handover, so the deadline may have passed.`);
  }
  if (NEEDS_ROOM.has(thread.topic) && thread.rooms.length === 0) {
    const guestKnown = facts.some((f) => f.source.guest);
    flag('missing_room', guestKnown ? 'Room not recorded.' : 'Room and guest not recorded.');
  }
  for (const fact of facts) {
    if (fact.status !== 'resolved' && outOfSequence.has(fact.source.id)) {
      flag('out_of_sequence', `${fact.source.id} is out of order in the log; its timestamp (${fact.source.logged}) was used as given.`);
    }
  }
  return flags;
}

const PRIORITY_ORDER: HandoverPriority[] = ['act', 'pending', 'fyi'];
const STATE_ORDER: HandoverState[] = ['new_tonight', 'still_open', 'newly_resolved', 'resolved_earlier'];

/** Act first; within a priority, issues touched tonight come before older ones. */
export function sortItems(items: HandoverItemDto[], isTonight: (ref: string) => boolean): HandoverItemDto[] {
  const stale = (item: HandoverItemDto) => (item.refs.some(isTonight) ? 0 : 1);
  return [...items].sort(
    (a, b) =>
      PRIORITY_ORDER.indexOf(a.priority) - PRIORITY_ORDER.indexOf(b.priority) ||
      stale(a) - stale(b) ||
      STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state),
  );
}
