import fs from 'fs';
import { isNoFile, mediaFilePath } from '@/lib/image-src';
import { fileVersion, sanitizeCached } from '@/lib/media';

/**
 * The only reader of `media/`. `/_next/image` fetches through here too, so even
 * its passthrough cases (animated, optimize failure) serve stripped bytes.
 */
// Dynamic: media/ is bind-mounted and edited live.
export const dynamic = 'force-dynamic';

// Matches `images.minimumCacheTTL`.
const CACHE_CONTROL =
  'public, max-age=3600, s-maxage=604800, stale-while-revalidate=604800';

// An SVG opened directly is a document on this origin; this keeps it inert.
// `data:` lets it show the images and fonts embedded in the file.
const SANDBOX =
  "default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; sandbox";

/** Never the original bytes: 503 when the disk failed, else 404. */
function refuse(file: string, error: unknown): Response {
  // Quiet, or visitors could fill the log with made-up addresses.
  if (isNoFile(error)) return new Response(null, { status: 404 });
  const { code, message, syscall } = error as NodeJS.ErrnoException;
  // Quoted, so a line break in the address stays on this line.
  console.error(
    `[media] cannot send ${JSON.stringify(file)}: ${code ?? message}`,
  );
  return new Response(null, { status: syscall ? 503 : 404 });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  // Images never need a query string; one would only bypass the CDN cache.
  if (new URL(request.url).search) return new Response(null, { status: 404 });
  const { path } = await params;
  // Next hands the segments over decoded.
  const src = `/media/${path.map(encodeURIComponent).join('/')}`;

  let file: string | null = null;
  let stat: fs.Stats;
  try {
    file = mediaFilePath(src);
    if (file === null) return new Response(null, { status: 404 });
    stat = await fs.promises.stat(/*turbopackIgnore: true*/ file);
  } catch (error) {
    return refuse(file ?? src, error);
  }
  if (!stat.isFile()) return new Response(null, { status: 404 });

  // From the file, not the body: a 304 costs a stat, not a re-encode.
  const etag = `"${fileVersion(stat)}"`;
  if (request.headers.get('if-none-match')?.includes(etag)) {
    return new Response(null, {
      status: 304,
      // A 304 updates the headers a cache stored, so it carries the policy too.
      headers: {
        ETag: etag,
        'Cache-Control': CACHE_CONTROL,
        'Content-Security-Policy': SANDBOX,
      },
    });
  }

  let sanitized;
  try {
    sanitized = await sanitizeCached(file, stat);
  } catch (error) {
    return refuse(file, error);
  }

  return new Response(new Uint8Array(sanitized.body), {
    headers: {
      'Content-Type': sanitized.contentType,
      'Content-Length': String(sanitized.body.byteLength),
      'Content-Disposition': 'inline',
      'Content-Security-Policy': SANDBOX,
      'Cache-Control': CACHE_CONTROL,
      ETag: `"${sanitized.version}"`,
    },
  });
}
