import { NextResponse, type NextRequest } from 'next/server';
import { isCanonicalSrc, isMissing } from '@/lib/image-src';

// Built per request, so the nonce is fresh on every response.
export async function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === '/_next/image') {
    const src = request.nextUrl.searchParams.get('url') ?? '';
    // Next keeps serving its stored copy after the original is deleted.
    return isCanonicalSrc(src) && !(await isMissing(src))
      ? NextResponse.next()
      : new NextResponse(null, { status: 404 });
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const isDev = process.env.NODE_ENV === 'development';

  const csp = [
    "default-src 'self'",
    // 'strict-dynamic': only scripts loaded by a nonce'd script run, which is
    // how Next pulls its chunks. React evals in dev only.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${
      isDev ? " 'unsafe-eval'" : ''
    }`,
    // Can't be nonced: React's `style` prop emits inline style attributes.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');

  // Request copy is what Next reads to nonce its own scripts; response copy is
  // what the browser enforces.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set('Content-Security-Policy', csp);
  return response;
}

export const config = {
  // `brand` and `media`: image responses, no nonce to inject. Prefetch requests
  // stay matched, so no HTML goes out without the CSP.
  matcher: ['/((?!api|brand|media|_next/static|favicon.ico).*)'],
};
