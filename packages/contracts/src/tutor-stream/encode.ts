import { dataSchemas, streamFrame, TutorStreamProtocolError, type StreamFrame } from './schemas.js';

export const PING_FRAME = ': ping\n\n';

/** Serialises one frame to its SSE text. The frame is validated first, so a producer cannot emit an off-contract frame. */
export function encodeFrame(frame: StreamFrame): string {
  const parsed = streamFrame.safeParse(frame);
  if (!parsed.success) {
    throw new TutorStreamProtocolError(`invalid ${String((frame as { event?: unknown }).event)} frame: ${parsed.error.message}`);
  }
  const valid = parsed.data;
  if (valid.event === 'ping') return PING_FRAME;
  // JSON.stringify never emits a raw CR or LF, so `data` is always a single line.
  return `event: ${valid.event}\ndata: ${JSON.stringify(dataSchemas[valid.event].parse(valid.data))}\n\n`;
}

export function encodeFrames(frames: readonly StreamFrame[]): string {
  return frames.map(encodeFrame).join('');
}

const encoder = new TextEncoder();

export function encodeFrameBytes(frame: StreamFrame): Uint8Array {
  return encoder.encode(encodeFrame(frame));
}
