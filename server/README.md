# Ragdojo: servidor online

Serverless backend for Online mode: rooms with a short code, hidden moves, drafts, a 12 s turn enforced by the server, reconnection, rematch and emotes. Every turn is resolved on the server with the same simulation core as the client (`src/core`, bundled into the Lambda).

## Architecture

| Resource | Why |
| --- | --- |
| HTTP API (API Gateway v2) | Cheapest and fastest API Gateway flavour; CORS for one origin; stage throttling (50 req/s, burst 100) caps abuse cost. |
| One Lambda (`<stack>-rooms`, Node.js 24, arm64, 1024 MB, esbuild) | Serves every route and the scheduled close. One function means the two phones' polling keeps the same instance warm, so the second commit rarely hits a cold start. The bundle (~3.5 MB, mostly the inlined Rapier WebAssembly) loads in about 0.1 s; physics starts loading during the cold start. |
| DynamoDB table (on-demand, TTL `ttl`) | One item per room: `code`, `v` (version), `ttl`, `data` (room as JSON). Every write is a `PutItem` conditional on `v`, so exactly one writer wins each change, including the turn close. Rooms expire 2 h after their last write. |
| EventBridge Scheduler (group `<stack>-closes`, role `SchedulerRole`) | One one-time schedule per turn at `deadline + 1 s`, with `ActionAfterCompletion: DELETE`. It is only a backstop: any request after the deadline already claims the close. It matters when nobody is polling (for example both phones locked), so abandonment still progresses. |

The server holds no state between requests. Every request reads the room, closes the turn first if it is overdue, applies its change, and writes with `v = old v`; on conflict it reads again and retries (up to 6 times). Two concurrent closers both compute the resolution, only one write succeeds, and the other one re-reads and finds the turn already closed.

IAM: the function may only `GetItem`/`PutItem` on the table, `CreateSchedule` in its own schedule group and pass the scheduler role (only to `scheduler.amazonaws.com`). The scheduler role may only invoke this function and trusts the scheduler service only for this account.

## Protocol

Base URL: the `ApiUrl` stack output, for example `https://abc123.execute-api.us-east-1.amazonaws.com/prod`.

All bodies are JSON. Every request except create and join carries `Authorization: Bearer <token>`. The token is returned once by create or join; the server stores only its SHA-256. Keep it in `localStorage` under the room code to reconnect from the same device.

Errors: `{ "error": "<code>" }` with status 400 `invalid_move` `invalid_json` `invalid_emote`, 401 `missing_token`, 403 `invalid_token`, 404 `room_not_found`, 409 `room_full` `waiting_rival` `turn_closed` `already_committed` `match_over` `match_not_over`, 413, 429 `too_many_emotes`, 503 `busy`. After a 409, do a GET and follow the state.

| Method and path | Body | Response |
| --- | --- | --- |
| `POST /rooms` | none | 201 `{ code, token, seat: 0, side: 0, state }` |
| `POST /rooms/{code}/join` | none | 200 `{ code, token, seat: 1, side, state }`; 409 `room_full` if someone already joined |
| `GET /rooms/{code}?since=<n>` | none | 200 `state` (poll; also claims an overdue close) |
| `PUT /rooms/{code}/draft` | `{ turn, move, since? }` | 200 `state` |
| `POST /rooms/{code}/commit` | `{ turn, move, since? }` | 200 `state`; if this commit completes the turn, `state.turns` already holds the reveal |
| `POST /rooms/{code}/emote` | `{ id, since? }` | 200 `state`; `id` in `aplauso`, `burla`, `otra`, `bien`, `uy`, `gg`; at most one every 0.8 s |
| `POST /rooms/{code}/rematch` | none | 200 `state`; the new match starts when both asked |

`move` is the core `Move`: `{ "joints": [9 × "c"|"e"|"h"|"r"], "grips": [bool, bool] }` in `JOINTS` order. `turn` is `state.turn.n`, the index of the turn being planned; a draft or commit for another turn gets 409 `turn_closed`. A repeated identical commit is accepted (safe to retry).

`state` (the same for every route, seen by one player):

```jsonc
{
  "code": "K7QX2", "v": 12, "now": 1766123456789,   // server clock (ms): use it to correct the local clock
  "game": 0,                 // 0, then +1 per rematch; reset `since` to 0 when it changes
  "seat": 0, "side": 0,      // seat 0 created the room; side = (seat + game) % 2, 0 = Rojo
  "phase": "planning",       // "lobby" (waiting for the rival) | "planning" | "over"
  "rulesVersion": "rd-0.1.0",
  "rivalJoined": true,
  "turn": {                  // null outside "planning"
    "n": 3, "round": 1, "roundTurn": 4,
    "planStart": 1766123450000,  // open the controls at this time (after the reveal of the previous turn)
    "deadline": 1766123462000,   // the 12 s end, show the clock against this
    "closeAt": 1766123463000,    // deadline + 1 s tolerance; commits are accepted until here
    "you": { "draft": null, "commit": null },   // your own hidden move (restore it after reconnecting)
    "rival": { "committed": true }              // never the rival's draft or move
  },
  "idle": [0, 1],            // by side: consecutive turns without draft or commit (3 = abandonment)
  "since": 3,
  "turns": [                 // resolved turns with index >= since, in order
    { "n": 3, "round": 1, "turn": 4,
      "moves": [Move, Move],  // by side, revealed
      "hash": "a1b2c3d4e5f60718",  // match.history[n].hash after the turn
      "events": [GameEvent],
      "auto": [false, true] } // by side: true if taken at the close (last draft, or previous modes)
  ],
  "match": MatchState,       // present when `since` is missing or differs from turn.n: full resync
  "result": null,            // { winner: 0|1|null, reason: "partida"|"abandono", abandoned: [sides] }
  "rematch": { "you": false, "rival": false },
  "emotes": [{ "seq": 4, "side": 1, "seat": 1, "id": "aplauso", "at": 1766123455000 }]  // last 8
}
```

Turn timing (constants in `src/config.ts`): the first turn of a match opens 2 s after the join or rematch; after each turn the next opens 3 s later (reveal 1 s + physics 1 s + transition 1 s), plus 5 s if a round ended. Planning is 12 s. The close is claimed by the first request after `closeAt`, or by the scheduled event.

At the close, each side plays its commit, else its last draft, else its current modes (`currentMove`, the previous turn's modes). A side that neither drafted nor committed adds one idle turn; three in a row ends the match by abandonment (that turn is not played). If both reach three at once, nobody wins.

### Polling cadence

| Situation | Poll every |
| --- | --- |
| Lobby (waiting for the rival to join) | 1.5 s |
| Planning, not committed yet | 1 s (rival committed flag, emotes) |
| Committed, waiting for the rival or the close | 0.4 s |
| Past `closeAt` with no new turn yet | 0.4 s (your poll claims the close) |
| Reveal and animation | none until `planStart - 0.5 s` |
| Match over | 2 s (rematch, emotes) |
| Tab hidden | stop; on `visibilitychange` poll at once without `since` |

The second committer gets the reveal in its own commit response; the first sees it on its next 0.4 s poll, so both have the moves well under 1 s after the second commit while the function is warm. Always send `since` = number of turns you hold, so the response carries only new turns and no `match`.

## What the web client must do

1. **Create or join.** Create: `POST /rooms`, show `code` (and a link such as `?sala=K7QX2`). Join: `POST /rooms/{code}/join`. Store `{ code, token }` in `localStorage`. On load, if a stored token exists for the room, GET it to reconnect, and restore `turn.you.draft` or `turn.you.commit` into the controls.
2. **Clock.** Keep `offset = state.now - Date.now()` (smoothed) and show `deadline - (Date.now() + offset)`. Do not let the controls end the turn themselves; the server decides.
3. **Drafts.** On every user change to joints or grips, send `PUT draft` with `{ turn: n, move }`, debounced about 300 ms, and once more immediately before the clock reaches zero. Do not send drafts the user did not cause: drafts count as interaction for the abandonment rule.
4. **Commit.** `POST commit` with `{ turn: n, move, since }`. Then poll at 0.4 s.
5. **Reveal.** When `turns` brings turn `n`: play the intention arrows from `moves`, run `resolveTurn(localMatch, moves, { record: true })` for the animation, and compare `localMatch.history.at(-1).hash` with `turns[i].hash`. If they differ, or if the response has `match`, adopt `state.match` as the local state (the server is authoritative). Show `events` from the local run, which are the same when hashes match.
6. **Sides.** Use `state.side` for which fighter the player controls and for the camera; it swaps on each rematch. `moves` and `idle` are by side, not by seat.
7. **End.** `phase: "over"`: show `result` (`reason: "abandono"` lists who abandoned). Rematch button: `POST rematch`; when `game` changes, reset the local match from `state.match` and `since` to 0.
8. **Emotes.** `POST emote` with `{ id }`; show rival emotes with `seq` greater than the last one shown. The Spanish text for each id lives in the client.
9. **Errors.** On 409, GET and follow the state. On 404 `room_not_found`, the room expired or the code is wrong. On 403, forget the stored token. On network errors, retry with backoff; the clock keeps running on the server.

The client needs the API base URL at build time, for example `VITE_ONLINE_API=<ApiUrl>`.

## Development

```sh
cd server
npm ci          # server dependencies (AWS SDK v3 clients, esbuild, vitest)
npm test        # Vitest: rooms through the HTTP handler with the in-memory store
npm run typecheck
```

The root dependencies must be installed too (`npm ci` at the repo root): the server imports `../../src/core` and `@dimforge/rapier2d-deterministic-compat` from there.

## Deploy

Needs the AWS SAM CLI and an AWS account. Deploying needs explicit approval from the project owner.

```sh
cd server
sam validate --lint
npm run build              # = sam build, with this folder's esbuild on PATH
sam deploy --guided        # stack name e.g. ragdojo-online; set AllowedOrigin to the client's origin
```

`CodeUri` is the repo root, so the build bundles `server/src/lambda.ts` together with `src/core` and Rapier; the AWS SDK is left out because the Lambda runtime provides it. Parameters: `StageName` (default `prod`) and `AllowedOrigin` (default `http://localhost:5173`; one origin, or `*`).

## Cost

Nothing runs while nobody plays: Lambda, HTTP API, DynamoDB on-demand and Scheduler are all pay per request, and rooms delete themselves by TTL. Rough cost of one 3-minute match with the polling above: about 1,000 HTTP requests ($1 per million), about 1,000 Lambda invocations of 5 to 20 ms at 1 GB arm64, about 1,000 strongly consistent reads and 100 writes of about 15 KB each on DynamoDB, and about 20 schedules. That is well under one cent per match, mostly HTTP API requests and DynamoDB writes; the free tiers cover light use. CloudWatch logs are kept 14 days.

## Open points

- EventBridge Scheduler is precise to about the second in practice but documents no hard bound; polling remains the main way turns close, the schedule only covers the case where nobody is connected.
- No limit on rooms created per client beyond the API throttling. If abuse appears, add AWS WAF or a per-IP limit.
- The room item stores the whole match as JSON (about 15 KB); compressing it would cut DynamoDB write units by about 4 times if the cost ever matters.
