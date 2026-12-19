import { ConflictException, CreateScheduleCommand, SchedulerClient } from '@aws-sdk/client-scheduler';
import type { CloseEvent, CloseRequest, CloseScheduler } from './scheduler';

/** One-time EventBridge Scheduler schedule per turn, deleted after it fires. */
export class EventBridgeScheduler implements CloseScheduler {
  constructor(private group: string, private roleArn: string, private client = new SchedulerClient({})) {}

  async schedule(req: CloseRequest): Promise<void> {
    if (!req.targetArn) return;
    const at = new Date(Math.ceil(req.at / 1000) * 1000).toISOString().slice(0, 19); // UTC, whole seconds
    const input: CloseEvent = { ragdojoClose: { code: req.code, game: req.game, n: req.n } };
    try {
      await this.client.send(new CreateScheduleCommand({
        Name: `${req.code}-${req.created.toString(36)}-${req.game}-${req.n}`,
        GroupName: this.group,
        ScheduleExpression: `at(${at})`,
        ScheduleExpressionTimezone: 'UTC',
        FlexibleTimeWindow: { Mode: 'OFF' },
        ActionAfterCompletion: 'DELETE',
        Target: {
          Arn: req.targetArn,
          RoleArn: this.roleArn,
          Input: JSON.stringify(input),
          RetryPolicy: { MaximumRetryAttempts: 3, MaximumEventAgeInSeconds: 120 },
        },
      }));
    } catch (e) {
      if (!(e instanceof ConflictException)) throw e; // already scheduled by a retried request
    }
  }
}
