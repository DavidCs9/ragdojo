/** Payload the scheduled event delivers to the Lambda. */
export interface CloseEvent { ragdojoClose: { code: string; game: number; n: number } }

export interface CloseRequest { code: string; created: number; game: number; n: number; at: number; targetArn?: string }

/** Backstop that closes a turn when nobody writes after the deadline. */
export interface CloseScheduler {
  schedule(req: CloseRequest): Promise<void>;
}

/** Records requests (tests, local runs). */
export class MemoryScheduler implements CloseScheduler {
  readonly requests: CloseRequest[] = [];
  async schedule(req: CloseRequest) { this.requests.push(req); }
}
