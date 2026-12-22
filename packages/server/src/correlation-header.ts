/** Its own module so the runtime-neutral obs entry can use it without pulling Node-only modules in through http.ts. */
export const CORRELATION_HEADER = 'x-correlation-id';
