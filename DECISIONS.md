# Decisions

**Time.** Started 2026-12-28 05:17 UTC. Finished 2026-12-28 06:58 UTC.

**Status.** Deployed and checked against a real model (`deepseek-v4-pro`). See "Checked on the real model".

## What I built

`POST /handover`, a browser view on the same endpoint, a CLI, and tests for the 29 and 30 May mornings.

1. Validate the request. Split the prose log into excerpts (`p1`, `p2`, ...), each an exact slice.
2. Drop everything after 07:00 hotel time on the chosen morning, before the model sees anything.
3. The model classifies each entry: topic, rooms, signals such as "guest is leaving", and a verbatim quote.
4. Code verifies that output, threads issues across nights, and sets state, priority, flags and wording.

## What I skipped, and why

- **Storage.** The request carries the full history, so nothing needs saving. The model's facts are cached in memory.
- **Authentication.** Reviewers need to reach it with `curl`. A per-address rate limit caps the model cost.
- **Named time zones.** Only UTC offsets, as in the brief. A hotel with daylight saving would need zone names.
- **Marking items done** in the browser view, and any styling beyond making it readable.

## Model provider

The client speaks the OpenAI-compatible chat completions protocol, and the base URL, key and model come from
environment variables. The first version used Anthropic's SDK. I changed it so the model can be swapped from
Railway's variables without a code change.

- **Cost of the choice:** the quality of a handover now depends on which model is configured, and providers differ
  in how strictly they enforce a JSON schema. So the reply is always validated in code, and a mismatch is a 502.
- Reasoning effort and the output limit are sent only when set, because some models reject them.
- There is no automatic switch to a second model. A stalled call or a reply that is not valid JSON is asked for
  again, at most 3 calls in total, then reported.
- The gateway I use accepts the strict schema but did not enforce it: the first live replies had the wrong shape.
  The schema is now in the prompt as well.

## Reconciliation across nights

- The shift is the 24 hours ending at 07:00, so a late-afternoon entry is not lost between two shifts.
- Entries are walked in time order. One joins an existing issue when topic and room match and the guest does
  not differ. Building faults ignore the guest. Passport registration is one queue for the whole hotel.
- The model may suggest that two entries are related. Code accepts that only if the topic matches and the rooms
  do not disagree.
- Noise, keycards and similar are separate occasions: once closed, the next one is a new issue.
- State comes from when the issue opened and closed relative to the chosen shift. Routine entries from earlier
  nights are left out of the items and listed under `coverage`, so nothing disappears unseen.
- An event's own `status` field beats the model's reading. The model's reading counts only for prose.

## Grounding, and how the model is stopped from inventing facts

- The model writes no handover text. An item is a label chosen by code, a verbatim quote, and fixed flag wording.
- A quote must be an exact substring of its source, or it is dropped. Accepted quotes are widened to the full
  sentence, so a clipped quote cannot lose a "not".
- Room numbers and relative-day phrases must appear in the source as well.
- **The exception is translation.** Relief staff write in other languages, so a translated quote is
  model-written. It is labelled, its numbers must exist in the source, and the original is one click away. A
  mistranslation without a wrong number would get through.
- An entry with no accepted fact is shown raw and marked, never skipped. If nothing can be verified, the
  response is a 502.

**Incomplete and contradictory input** is flagged on the item:

| Case | Handling |
|---|---|
| 312 no-show | "Not charged", "charged and settled" and "disputed" are one item, all three quoted |
| 205 | In-house on record, looks empty: conflict, act |
| 208 safe, 309 checkout | "Tomorrow" written on a night shift: both possible dates given, neither chosen |
| Wifi call | The writer assumed it was over: stays open as unconfirmed |
| `evt_0014` | Out of order in the file: timestamp used as given, so it is absent on 29 May and flagged on 30 May |
| `evt_0026` | A guest note addressed to the tool: flagged, nothing applied, unable to affect other items |

The injection defence does not rest on the prompt. Even if the model obeyed the note, it can only return facts
about entries, and every entry it leaves out comes back as a raw item. A test covers that case.

## Where AI helped, and one claim I checked

I set the architecture, module structure, division of work between model and code, and the list of traps.
Claude Code wrote the implementation and tests from that.

**Checked: that Retry works after a bad model reply.** The first version cached each model reply by input and
removed it only when the call threw an error. A reply that arrived but failed verification stayed cached, so
every retry returned the same 502.

- Found by: the "stays retryable" tests, while looking at why a second request still got a 502.
- Fixed in: `858c38b`.
- Verified with: `npx jest handover -t 'asks the model again'`. It passes with the fix. With the fix removed it
  fails with `expected 200 "OK", got 502 "Bad Gateway"`.

## Checked on the real model

I ran the 29 and 30 May mornings repeatedly on the deployed service and compared each result with the expected
priority, state, flags and sources for the cases above. The tests alone could not show this: they use
hand-written facts (`test/fixtures/facts.ts`).

- **Content:** the first version put the 112 aircon and the 226 damage fee under "act", because the model tags
  "guest is leaving" and "deadline" generously. Code now limits which topics those tags can make urgent. Since
  then, 23 of the 24 handovers that came back matched. One put the 309 deposit under "act" a day early, because
  the model read "will settle in the morning" as a deadline. That rule is fixed and has a test.
- **Reliability is the weak point.** A normal answer takes 25 to 32 seconds, but some calls stall. Others came back
  as prose asking what to do with the log: the gateway appears to drop the system message on some calls. The
  instructions are now repeated in the user message. The 4 full runs since then all worked, one after a second
  call (61 seconds). That is a small sample.
- So calls overlap: another one starts when a reply is unusable or 37 seconds have passed, up to 3 calls, all within
  110 seconds because a proxy such as Cloudflare gives up at about 120. The cost is an extra call on slow runs.
- **Not checked:** other models, other hotels' data, and the quality of the translations by a Chinese speaker.

## Limits on unseen input

- Results have to be rechecked for each new model; changing `LLM_MODEL` is a behaviour change, not just a setting.
- Threading depends on the model choosing the same topic for related entries. A wrong topic splits an issue in
  two; it does not lose it.
- Two different faults of the same kind in one room, such as two leaks, become one item.
- Night headings are read in English, ISO and Chinese date forms. Other headings leave entries undated; those are
  treated as carried over, with a warning.
- Repeated requests are identical only while the in-memory cache holds. After a restart the model is asked again.

## Hours 3 to 6

1. An evaluation set of labelled nights in several languages, run on every prompt change.
2. A second model pass that checks each translation against its original.
3. Storage per hotel, so facts are extracted once per entry instead of once per request.
4. Let the manager close or correct an item, and use that as the next night's input and as evaluation data.
5. Alerts on the rate of rejected quotes and raw entries per hotel.

## One thing that surprised me

The model sometimes answered as if it had never seen my instructions: it asked what I wanted done with the log. The
router seemed to be dropping them on some calls, and only runs against the real model showed it. Every test with a
stubbed model had passed.
