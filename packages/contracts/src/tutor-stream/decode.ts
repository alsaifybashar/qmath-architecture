import {
  dataSchemas,
  decoderDataSchemas,
  isTerminalFrame,
  TutorStreamProtocolError,
  type DataEventName,
  type StreamFrame,
} from './schemas.js';

interface RawEvent {
  event: string;
  data: string;
}

/**
 * Incremental SSE decoder for the tutor stream. Feed it text or bytes in any chunking; it returns the
 * frames completed so far. It follows the WHATWG SSE line rules (LF, CR and CRLF, multi-line `data`,
 * comments) and then enforces the api.md §5 contract: schema-valid payloads, `meta` first and only once,
 * nothing after `done` or `error`. Event names it does not know are skipped for forward compatibility.
 */
export class TutorStreamDecoder {
  private readonly textDecoder = new TextDecoder('utf-8', { fatal: true });
  private buffer = '';
  private started = false;
  private eventName = '';
  private dataLines: string[] = [];
  private sawMeta = false;
  private terminal: 'done' | 'error' | null = null;

  /** `done` or `error` once the stream has ended normally; `null` while it is still open. */
  get terminated(): 'done' | 'error' | null {
    return this.terminal;
  }

  push(chunk: string | Uint8Array): StreamFrame[] {
    let text: string;
    try {
      text = typeof chunk === 'string' ? chunk : this.textDecoder.decode(chunk, { stream: true });
    } catch {
      throw new TutorStreamProtocolError('stream is not valid UTF-8');
    }
    this.buffer += text;
    if (!this.started && this.buffer.length > 0) {
      this.started = true;
      if (this.buffer.startsWith('﻿')) this.buffer = this.buffer.slice(1);
    }
    return this.drain(false);
  }

  /** Call when the transport closes. Throws if the stream ended without `done` or `error`. */
  end(): StreamFrame[] {
    try {
      this.buffer += this.textDecoder.decode();
    } catch {
      throw new TutorStreamProtocolError('stream is not valid UTF-8');
    }
    // An unterminated final event is discarded per the SSE spec, so only complete lines are processed.
    const frames = this.drain(true);
    if (this.terminal === null) {
      throw new TutorStreamProtocolError('stream ended without a done or error frame');
    }
    return frames;
  }

  private drain(flush: boolean): StreamFrame[] {
    const frames: StreamFrame[] = [];
    for (;;) {
      const match = /\r\n|\n|\r/.exec(this.buffer);
      if (!match) break;
      // A trailing CR may be the first half of a CRLF split across chunks.
      if (match[0] === '\r' && match.index === this.buffer.length - 1 && !flush) break;
      const line = this.buffer.slice(0, match.index);
      this.buffer = this.buffer.slice(match.index + match[0].length);
      const frame = this.processLine(line);
      if (frame) frames.push(frame);
    }
    return frames;
  }

  private processLine(line: string): StreamFrame | null {
    if (line === '') return this.dispatch();
    if (line.startsWith(':')) {
      this.assertOpen('comment');
      return { event: 'ping' };
    }
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') this.eventName = value;
    else if (field === 'data') this.dataLines.push(value);
    return null;
  }

  private dispatch(): StreamFrame | null {
    const raw: RawEvent = { event: this.eventName || 'message', data: this.dataLines.join('\n') };
    const hadData = this.dataLines.length > 0;
    this.eventName = '';
    this.dataLines = [];
    if (!hadData) return null;
    if (!(raw.event in dataSchemas)) return null;
    return this.validate(raw.event as DataEventName, raw.data);
  }

  private validate(event: DataEventName, data: string): StreamFrame {
    this.assertOpen(event);
    let json: unknown;
    try {
      json = JSON.parse(data);
    } catch {
      throw new TutorStreamProtocolError(`${event} frame data is not valid JSON`);
    }
    const parsed = decoderDataSchemas[event].safeParse(json);
    if (!parsed.success) {
      throw new TutorStreamProtocolError(`invalid ${event} frame: ${parsed.error.message}`);
    }
    if (event === 'meta') {
      if (this.sawMeta) throw new TutorStreamProtocolError('duplicate meta frame');
      this.sawMeta = true;
    } else if ((event === 'delta' || event === 'done') && !this.sawMeta) {
      throw new TutorStreamProtocolError(`${event} frame before meta`);
    }
    const frame = { event, data: parsed.data } as StreamFrame;
    if (isTerminalFrame(frame)) this.terminal = frame.event;
    return frame;
  }

  private assertOpen(what: string): void {
    if (this.terminal !== null) {
      throw new TutorStreamProtocolError(`${what} received after ${this.terminal}`);
    }
  }
}

export function decodeFrames(input: string | Uint8Array): StreamFrame[] {
  const decoder = new TutorStreamDecoder();
  return [...decoder.push(input), ...decoder.end()];
}

/** Decodes a `fetch` body or any async iterable of chunks. Throws if the stream ends early. */
export async function* decodeStream(
  source: ReadableStream<Uint8Array> | AsyncIterable<string | Uint8Array>,
): AsyncGenerator<StreamFrame, void, undefined> {
  const decoder = new TutorStreamDecoder();
  const iterable: AsyncIterable<string | Uint8Array> =
    'getReader' in source ? readableToIterable(source) : source;
  for await (const chunk of iterable) {
    yield* decoder.push(chunk);
  }
  yield* decoder.end();
}

async function* readableToIterable(stream: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array, void, undefined> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    reader.releaseLock();
  }
}
