import { ApiError } from './client';

const RETRY_DELAY_MS = 1_000;
const MAX_ATTEMPTS = 5;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface RetryOptions {
  /** Called before each pause, with the error that caused it. */
  onRetry: (error: ApiError) => void;
  /** False once nobody is waiting for the answer any more. */
  shouldContinue: () => boolean;
}

/**
 * Repeats `send` while the answer is unknown or the server is busy. The first copy may have worked,
 * so every copy must carry the same idempotency key.
 */
export async function sendUntilAnswered<T>(
  send: () => Promise<T>,
  { onRetry, shouldContinue }: RetryOptions,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await send();
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      const canRepeat = error.isOutcomeUnknown || error.code === 'BUSY';
      if (!canRepeat || attempt === MAX_ATTEMPTS || !shouldContinue()) throw error;
      onRetry(error);
      await wait(RETRY_DELAY_MS);
    }
  }
}
