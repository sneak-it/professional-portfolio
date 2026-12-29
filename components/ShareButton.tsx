'use client';

import { useState } from 'react';
import { Share2, Check } from 'lucide-react';

export default function ShareButton({ title }: { title: string }) {
  const [status, setStatus] = useState<'copied' | 'failed'>();

  const handleShare = async () => {
    const url = window.location.href;
    const share = (
      navigator as {
        share?: (data: { title: string; url: string }) => Promise<void>;
      }
    ).share;
    if (share) {
      try {
        await share.call(navigator, { title, url });
        return;
      } catch (error) {
        // A dismissed sheet is the visitor's answer; other failures fall back.
        if (error instanceof DOMException && error.name === 'AbortError')
          return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setStatus('copied');
    } catch {
      // No clipboard outside a secure context, or permission denied.
      setStatus('failed');
    }
    setTimeout(() => {
      setStatus(undefined);
    }, 2000);
  };

  return (
    <div className="flex items-center gap-2">
      <span aria-live="polite" className="sr-only">
        {status === 'copied' && 'Link copied to clipboard'}
        {status === 'failed' && 'Could not copy the link'}
      </span>
      {status && (
        <span className="text-sm text-gray-500" aria-hidden="true">
          {status === 'copied' ? 'Copied' : 'Could not copy'}
        </span>
      )}
      <button
        type="button"
        onClick={handleShare}
        aria-label="Share this post"
        className="w-10 h-10 rounded-full bg-gray-100 dark:bg-white/10 flex items-center justify-center hover:bg-accent-text hover:text-white dark:hover:text-gray-950 transition-colors"
      >
        {status === 'copied' ? <Check size={18} /> : <Share2 size={18} />}
      </button>
    </div>
  );
}
