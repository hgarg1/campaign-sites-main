/**
 * The name of the cookie that carries a web session. Kept in a module of its own,
 * with no Node or database imports, so the edge middleware can use it too.
 *
 * Writing the cookie (sign-in, sign-out, password change) uses this name. Reading
 * it is done in one place only: lib/request-session. The session-reader test
 * fails if anything else reads it.
 */
export const SESSION_COOKIE = 'campaignsites_session';
