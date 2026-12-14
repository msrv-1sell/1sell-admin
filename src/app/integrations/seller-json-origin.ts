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
