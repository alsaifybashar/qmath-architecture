import { sessionAccessToken } from '@qmath/authz';
import { sessionClient } from '../account/session';

/**
 * The `qm:uid` of the session, for the server to hand to a page that keeps sets on the device. The token is not verified here:
 * the ID only tells this browser whose set it holds, and never decides on access. Undefined when signed out or unreadable.
 */
export async function studentId(): Promise<string | undefined> {
  try {
    const token = await sessionAccessToken(await sessionClient());
    const claims = JSON.parse(Buffer.from(token?.split('.')[1] ?? '', 'base64url').toString()) as Record<string, unknown>;
    return typeof claims['qm:uid'] === 'string' ? claims['qm:uid'] : undefined;
  } catch {
    return undefined;
  }
}
