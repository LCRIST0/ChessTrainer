import { getLogger } from '@/log';

export const log = getLogger('storage');

/**
 * Runs a Dexie write and logs its failure before rethrowing. IndexedDB errors
 * (quota, blocked upgrade, private mode) are otherwise only seen as a generic
 * failure further up, without the Dexie error name.
 */
export async function guarded<T>(
  event: string,
  message: string,
  data: Record<string, unknown>,
  fn: () => PromiseLike<T>,
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    log.error(event, message, data, err);
    throw err;
  }
}
