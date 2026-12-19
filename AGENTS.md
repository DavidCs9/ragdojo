# Ragdojo

<!-- Short on purpose: facts an agent cannot infer from the code. The full design is in SPEC.md (Spanish). -->

## What this is

Ragdojo is a turn-based physics fighting game for phone browsers, a "Toribash lite". Each turn both players set 9 joints (contract, extend, hold, relax) and 2 grips, then a deterministic 2D physics simulation (Rapier, WebAssembly) resolves 1 s. The same simulation core runs in the browser (ghost preview, animation, search AI) and on the server (online validation). Player-facing text is Spanish.

## Commands

| Task | Command |
| --- | --- |
| Install | `npm ci` |
| Test | `npm test` |
| Lint / typecheck | `npx tsc` |
| Run locally | `npm run dev` |
| Server (SAM) | `cd server && sam validate --lint && sam build` |

## Layout

- `src/core/` simulation and rules: pure `resolveTurn(match, moves) → { match, events, frames }`. No DOM, no network.
- `src/ai/` agents that pick a move from a match (search AI and personalities).
- `src/client/` web client (Vite): controls, rendering, game modes, replays.
- `server/` AWS SAM template and Lambda handlers for online rooms.
- `scripts/` diagnostics and the AI-vs-AI harness. `test/` Vitest suites.

## Conventions

- Determinism rules in `src/core`: no `Math.sin/cos/atan2/random` and no `Date` inside the simulation; use `src/core/math.ts`. Iterate in fixed order. Everything needed to continue a match lives in the serialized `MatchState`.
- Any change to `src/core/params.ts` or physics behaviour changes balance: bump `RULES_VERSION` and say so in the commit.
- Joint order everywhere: waist, shoulder F/B, elbow F/B, hip F/B, knee F/B (`JOINTS` in `src/core/body.ts`). Rojo is side 0 and faces +x.
- Code and identifiers in English; UI copy, events and commit messages in Spanish.

## Boundaries

- Never commit secrets, AWS account IDs or personal emails. Commit as `DavidCs9 <105255351+DavidCs9@users.noreply.github.com>`.
- Deploying to AWS and anything public-facing needs explicit approval from the user.

## Delegation

Use hub-and-spoke by default: the main agent owns scope, decisions, integration,
and final verification, and delegates focused research or bounded edits to
subagents. Give each worker an objective, context, file boundaries, acceptance
criteria, and a reporting format. Workers do not delegate further. Work directly
only for trivial tasks or when delegation is unavailable.

## Verification

Before claiming work is done, run `npx tsc && npm test` and report the exact
result. If a check cannot run, say so and explain why.
