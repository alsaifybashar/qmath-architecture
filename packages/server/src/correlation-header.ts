/** Its own module so the runtime-neutral obs entry can use it without pulling node:zlib and node:crypto from http.ts. */
export const CORRELATION_HEADER = 'x-correlation-id';
