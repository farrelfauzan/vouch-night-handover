import { Topic } from '../../extraction/tools/output-schema';
import { HandoverState } from '../dto/handover-response.dto';
import { Fact } from './facts';

/** One issue followed across nights. Facts are in time order. */
export interface Thread {
  topic: Topic;
  facts: Fact[];
  open: boolean;
  /** First fact that made this an issue; null for something that never needed handling. */
  openedBy: Fact | null;
  closedBy: Fact | null;
  /** An entry recorded the matter as settled and a later one shows it is not. */
  conflicts: { settledBy: Fact; reopenedBy: Fact }[];
  /** Rooms still affected. */
  rooms: string[];
}

/** One queue for the whole hotel, however many rooms it covers. */
const HOTEL_WIDE = new Set<Topic>(['passport_registration']);
/** About the building, so a change of guest does not start a new issue. */
export const FACILITY = new Set<Topic>(['climate', 'water_leak', 'safe_access', 'network', 'equipment', 'maintenance_other']);
/** Separate occasions: once closed, the next one in the same room is a new issue. */
const EPISODIC = new Set<Topic>([
  'noise', 'service_complaint', 'medical', 'security', 'keycard', 'check_in', 'checkout_request', 'walk_in', 'parcel',
]);
/** Too broad for "same room" to mean "same issue"; these need the model's link as well. */
const VAGUE = new Set<Topic>(['other', 'equipment', 'maintenance_other', 'guest_message']);

const family = (topic: Topic) => (topic === 'billing' ? 'no_show_charge' : topic);
const isToolInstruction = (fact: Fact) => fact.signals.includes('tool_instruction');

export function buildThreads(facts: Fact[]): Thread[] {
  const threads: Thread[] = [];
  for (const fact of facts) {
    // Latest first: a new entry continues the most recent matching issue.
    const match = threads.findLast((thread) => belongs(thread, fact));
    if (match) add(match, fact);
    else threads.push(add({ topic: fact.topic, facts: [], open: false, openedBy: null, closedBy: null, conflicts: [], rooms: [] }, fact));
  }
  return threads;
}

function belongs(thread: Thread, fact: Fact): boolean {
  if (isToolInstruction(fact) || thread.facts.some(isToolInstruction)) return false;

  const sharesRoom = fact.rooms.some((room) => thread.facts.some((f) => f.rooms.includes(room)));
  const guests = thread.facts.flatMap((f) => f.source.guest ?? []);
  const otherGuest = fact.source.guest !== null && guests.length > 0 && !guests.includes(fact.source.guest);

  // A room that looks empty contradicts the check-in that says it is occupied.
  if (fact.topic === 'occupancy_mismatch' && thread.topic === 'check_in') return sharesRoom && !otherGuest;
  if (family(fact.topic) !== family(thread.topic)) return false;
  if (HOTEL_WIDE.has(fact.topic)) return true;
  if (otherGuest && !FACILITY.has(fact.topic)) return false;
  if (EPISODIC.has(fact.topic) && !thread.open) return false;

  // The model may propose a link; it only counts between entries on the same topic whose rooms do not disagree.
  const suggested = thread.facts.some((f) => fact.relatedTo.includes(f.source.id) || f.relatedTo.includes(fact.source.id));
  const roomsDisagree = fact.rooms.length > 0 && thread.facts.some((f) => f.rooms.length > 0) && !sharesRoom;
  return (sharesRoom && !VAGUE.has(fact.topic)) || (suggested && !roomsDisagree);
}

function add(thread: Thread, fact: Fact): Thread {
  if (fact.topic === 'occupancy_mismatch') thread.topic = fact.topic;
  thread.facts.push(fact);

  if (fact.status === 'open' || fact.status === 'unconfirmed') {
    if (!thread.open && thread.closedBy) thread.conflicts.push({ settledBy: thread.closedBy, reopenedBy: fact });
    thread.open = true;
    thread.openedBy ??= fact;
    thread.closedBy = null;
    thread.rooms = [...new Set([...thread.rooms, ...fact.rooms])];
  } else if (fact.status === 'resolved' && thread.open) {
    // Clearing some rooms of a hotel-wide queue does not clear the rest.
    const remaining =
      HOTEL_WIDE.has(thread.topic) && fact.rooms.length > 0 ? thread.rooms.filter((r) => !fact.rooms.includes(r)) : [];
    if (remaining.length > 0) {
      thread.rooms = remaining;
    } else {
      thread.open = false;
      thread.closedBy = fact;
    }
  } else if (!thread.openedBy) {
    thread.rooms = [...new Set([...thread.rooms, ...fact.rooms])];
  }
  return thread;
}

/** Null means a routine entry from an earlier night, which the manager does not need again. */
export function stateOf(thread: Thread, morningDate: string): HandoverState | null {
  const isTonight = (fact: Fact) => fact.source.morningDate === morningDate;
  if (!thread.openedBy) return thread.facts.some(isTonight) ? 'new_tonight' : null;
  if (isTonight(thread.openedBy)) return 'new_tonight';
  if (thread.open) return 'still_open';
  return isTonight(thread.closedBy!) ? 'newly_resolved' : 'resolved_earlier';
}
