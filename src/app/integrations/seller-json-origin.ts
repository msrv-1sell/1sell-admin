import { CoreError } from '../core';

export function requireSellerJsonOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin || request.headers.get('x-requested-with') !== 'seller-cabinet' ||
      request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') throw new CoreError(403);
  const target = URL.parse(origin);
  if (!target || target.origin !== origin || target.host !== request.headers.get('host') ||
      (target.protocol !== 'https:' && (target.protocol !== 'http:' || process.env.NODE_ENV === 'production'))) {
    throw new CoreError(403);
  }
}

export async function readSellerJson(request: Request) {
  const maximum = 512;
  if (Number(request.headers.get('content-length')) > maximum) throw new CoreError(413);
  const reader = request.body?.getReader();
  if (!reader) throw new CoreError(422);
  try {
    const bytes = new Uint8Array(maximum);
    let length = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length))) as unknown;
      if (length + value.byteLength > maximum) throw new CoreError(413);
      bytes.set(value, length);
      length += value.byteLength;
    }
  } catch (error) {
    if (error instanceof CoreError) throw error;
    throw new CoreError(422);
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
