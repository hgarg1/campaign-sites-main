import 'server-only';
import { createHash } from 'node:crypto';

/**
 * PUSH-3/PUSH-8: the key a live socket's session goes by, for `control:session-ended:<key>`. Its
 * own module, light enough for sign-out paths to import without the ticket machinery.
 */

/** The web session's key: a hash of its token, so a sign-out can name it without the token itself. */
export const webSessionKey = (token: string) => createHash('sha256').update(token).digest('hex').slice(0, 32);
/** An app session's key: its device. */
export const deviceSessionKey = (deviceId: string) => `d-${deviceId}`;
