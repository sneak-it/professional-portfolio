'use client';

import { useRef, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';

const COPIED = 'Code copied to clipboard';

/** Copies the code of the block it sits in; rendered by `pre` in MDXComponents. */
export default function CopyButton() {
  const ref = useRef<HTMLButtonElement>(null);
  const [status, setStatus] = useState('');

  const copy = async () => {
    const code = ref.current?.parentElement?.querySelector('code');
    if (!code) return;
    const lines = [...code.querySelectorAll('.line')];
    // A diff's removed lines are the old version, not what the reader wants.
    const text = lines.length
      ? lines
          .filter((line) => !line.classList.contains('remove'))
          .map((line) => line.textContent)
          .join('\n')
      : (code.textContent ?? '');
    if (text) {
      try {
        await navigator.clipboard.writeText(text);
        setStatus(COPIED);
      } catch {
        // No clipboard outside a secure context, or permission denied.
        setStatus('Could not copy the code');
      }
    } else {
      setStatus('Nothing to copy');
    }
    setTimeout(() => {
      setStatus('');
    }, 2000);
  };

  return (
    <>
      <span aria-live="polite" className="sr-only">
        {status}
      </span>
      <button
        ref={ref}
        type="button"
        onClick={copy}
        aria-label="Copy code"
        className={`absolute end-3 top-3 flex size-8 items-center justify-center rounded-lg border border-gray-200 bg-white/90 text-gray-500 backdrop-blur-sm transition-opacity hover:text-gray-900 focus-visible:opacity-100 group-hover/code:opacity-100 dark:border-white/10 dark:bg-white/5 dark:text-gray-400 dark:hover:text-white ${
          // Hidden until hover where there is hover; always shown on touch.
          status ? '' : '[@media(hover:hover)]:opacity-0'
        }`}
      >
        {status === COPIED ? (
          <Check size={16} aria-hidden />
        ) : status ? (
          <X size={16} aria-hidden />
        ) : (
          <Copy size={16} aria-hidden />
        )}
      </button>
    </>
  );
}
