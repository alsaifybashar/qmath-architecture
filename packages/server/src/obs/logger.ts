import { redact, scrubString } from './redact.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogSink {
  (level: LogLevel, line: string): void;
}

export interface LoggerOptions {
  /** Service name, for example `web` or `admin`. */
  service: string;
  /** Owning module, when the logger belongs to one. */
  module?: string | undefined;
  sink?: LogSink | undefined;
  now?: (() => Date) | undefined;
}

export type LogFields = Record<string, unknown>;

export interface Logger {
  debug: (msg: string, fields?: LogFields) => void;
  info: (msg: string, fields?: LogFields) => void;
  warn: (msg: string, fields?: LogFields) => void;
  error: (msg: string, fields?: LogFields) => void;
  child: (bindings: LogFields) => Logger;
}

const RESERVED = ['ts', 'level', 'msg', 'service'];

/** stdout for debug and info, stderr for warn and error: Vercel keeps both as JSON log lines. */
export const defaultSink: LogSink = (level, line) => {
  const stream = level === 'warn' || level === 'error' ? process.stderr : process.stdout;
  if (typeof stream?.write === 'function') stream.write(`${line}\n`);
  // eslint-disable-next-line no-console -- the edge runtime has no process streams
  else console[level === 'debug' ? 'log' : level](line);
};

/**
 * One JSON object per line (README §13). Every field passes through `redact`, so `email`, `name`, `prompt`, `answer`
 * and `Authorization` never reach the log. Pass IDs and codes; an `Error` is reduced to its name.
 */
export function createLogger(options: LoggerOptions, bindings: LogFields = {}): Logger {
  const sink = options.sink ?? defaultSink;
  const now = options.now ?? (() => new Date());

  const reserved = new Set(options.module === undefined ? RESERVED : [...RESERVED, 'module']);

  const emit = (level: LogLevel, msg: string, fields: LogFields = {}): void => {
    const safe = Object.fromEntries(
      Object.entries(redact({ ...bindings, ...fields }) as LogFields).filter(([key]) => !reserved.has(key)),
    );
    const record: LogFields = {
      ts: now().toISOString(),
      level,
      msg: scrubString(msg),
      service: options.service,
      ...(options.module === undefined ? {} : { module: options.module }),
      ...safe,
    };
    sink(level, JSON.stringify(record));
  };

  return {
    debug: (msg, fields) => emit('debug', msg, fields),
    info: (msg, fields) => emit('info', msg, fields),
    warn: (msg, fields) => emit('warn', msg, fields),
    error: (msg, fields) => emit('error', msg, fields),
    child: (extra) => createLogger(options, { ...bindings, ...extra }),
  };
}
