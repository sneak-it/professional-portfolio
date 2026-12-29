/**
 * True for a path written plain, as Markdown encodes it, or fully encoded. The
 * optimizer caches by raw `url`, so any other spelling would be a fresh encode.
 */
export function isCanonicalSrc(src: string): boolean {
  try {
    const plain = decodeURIComponent(new URL(src, 'http://n').pathname);
    if (/\/\/|\/$/.test(plain)) return false;
    const encoded = plain.split('/').map(encodeURIComponent).join('/');
    return src === plain || src === encodeURI(plain) || src === encoded;
  } catch {
    return false;
  }
}
