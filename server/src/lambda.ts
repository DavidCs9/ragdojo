// Lambda entry point: one function serves every HTTP route and the scheduled
// close, so the clients' polling keeps a single warm instance per room.
import { initPhysics } from '../../src/core/sim';
import { createApp, type HttpRequest } from './app';
import { DynamoStore } from './dynamo';
import { EventBridgeScheduler } from './eventbridge';
import type { CloseEvent } from './scheduler';

const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;

// Start loading the physics engine during the cold start, before the first request.
const ready = initPhysics();

const app = createApp({
  store: new DynamoStore(env.TABLE_NAME ?? ''),
  scheduler: new EventBridgeScheduler(env.SCHEDULE_GROUP ?? '', env.SCHEDULER_ROLE_ARN ?? ''),
  now: () => Date.now(),
  ready,
  log: (msg, data) => console.log(JSON.stringify({ msg, ...(data as object) })),
});

interface Context { invokedFunctionArn: string }

export async function handler(event: HttpRequest | CloseEvent, context: Context) {
  if ('ragdojoClose' in event) return app.scheduledClose(event, context.invokedFunctionArn);
  return app.http(event, context.invokedFunctionArn);
}
