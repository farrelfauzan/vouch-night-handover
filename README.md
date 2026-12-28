# Night-shift handover

Turns a hotel's night events and free-text log into a morning handover: what to act on, what is pending,
what is for information. Every item links to the original entry.

**Live:** browser view at https://handover.farrel-space.online, API at
`POST https://handover.farrel-space.online/handover`

- Task: [docs/BRIEF.md](docs/BRIEF.md)
- Design, trade-offs and limits: [DECISIONS.md](DECISIONS.md)
- Rules for people and agents working here: [CLAUDE.md](CLAUDE.md)

## Run it

Needs Node 22 and a key for any OpenAI-compatible API, such as OpenRouter.

```bash
npm ci
cp .env.example .env      # set LLM_API_KEY and LLM_MODEL
npm run dev               # http://localhost:3000
```

```bash
npm test                                      # no key needed, the model is stubbed
npm run build && npm run cli -- handover --morning 2026-05-30
```

## Configuration

| Variable | Required | Meaning |
|---|---|---|
| `LLM_BASE_URL` | yes | Root of an OpenAI-compatible API, e.g. `https://openrouter.ai/api/v1` |
| `LLM_API_KEY` | yes | Key for that API |
| `LLM_MODEL` | yes | Model name exactly as that provider spells it |
| `LLM_RESPONSE_FORMAT` | | `json_schema` (default). Use `json_object` for a model without structured outputs |
| `LLM_REASONING_EFFORT` | | `low`, `medium` or `high`. Sent only when set |
| `LLM_MAX_TOKENS` | | Output limit. Sent only when set |
| `LLM_TIMEOUT_MS` | | For one handover, default 110000. Up to 3 calls: the next one starts when a reply is unusable or a third of this time is gone |
| `RATE_LIMIT_PER_MINUTE` | | Per address, default 20 |
| `LOG_LEVEL`, `PORT` | | Default `info` and 3000 |

Without the three required variables the app still starts, and `POST /handover` answers 503. On Railway, set them
under the service's **Variables**; saving them redeploys the service.

## API

`POST /handover` with `hotel`, `events`, `proseText`, `morningDate`. From a clone of this repo, with `jq`:

```bash
BASE=https://handover.farrel-space.online   # or http://localhost:3000
jq -n --slurpfile e data/events.json --rawfile p data/night-logs.md \
  '{hotel: $e[0].hotel, events: $e[0].events, proseText: $p, morningDate: "2026-05-30"}' |
curl -sS "$BASE/handover" -H 'Content-Type: application/json' -d @- | jq '.items[] | {priority, state, text, refs}'
```

| Status | Meaning |
|---|---|
| 200 | Handover, or an empty one with a warning when the feed is empty |
| 400 / 413 | Malformed JSON, bad date, timestamp or field type / body over 2 MB |
| 429 | More than `RATE_LIMIT_PER_MINUTE` requests from one address |
| 502 / 503 / 504 | Model failed or its output could not be verified / `LLM_*` variables missing / model timed out |

`GET /handover/sample` returns the sample feed the browser view uses. `GET /health` says whether the model is configured.

## Debugging a bad handover

Logs are JSON lines. Filter by `hotelId` and `morningDate`, then read `reason`:

| `reason` | Meaning |
|---|---|
| `quote_not_in_source`, `room_not_in_source`, `unsafe_translation`, ... | Model output rejected, with the `sourceId` |
| `no_accepted_fact` | Nothing usable for this entry, so it was shown raw |
| `out_of_sequence`, `no_entries_tonight`, `empty_feed`, `duplicate_event` | A problem in the feed |
| `model_timeout`, `model_error`, `model_bad_output`, `model_not_configured` | No handover was produced |
| `generated` | Summary: refs, priority, state and flags of every item |
