'use client';

import { useEffect, useRef, useState } from 'react';
import { useMotionEnabled } from '@/hooks/use-motion-enabled';
import { PULSE_EVENT, type PulseDetail } from '@/lib/terrain-pulse';
import styles from './page.module.css';

const TYPE_MS = 55; // per character
const DELETE_MS = 30; // per character
const HOLD_MS = 3500; // a complete word stays readable
const BEAT_MS = 250; // empty pause between words

// Zero layout width, so the word (not word plus cursor) is what gets centered.
function Cursor() {
  return (
    <span className="relative inline-block h-[0.9em] w-0 align-[-0.1em]">
      <span
        className={`${styles.cursor} absolute top-0 left-[0.08em] h-full w-[0.06em] min-w-[3px] bg-accent`}
      />
    </span>
  );
}

// Non-empty tuple: the initial state and the wordIndex fallback both index [0].
export default function Typewriter({
  words,
}: {
  words: [string, ...string[]];
}) {
  const { tier } = useMotionEnabled();
  const [wordIndex, setWordIndex] = useState(0);
  const [text, setText] = useState(words[0]);
  const [deleting, setDeleting] = useState(false);
  const typedRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    // Reduced motion: the JS half of the gating page.module.css handles.
    if (tier === 'none') return;

    // Always in range (% words.length); the fallback is for the compiler.
    const word = words[wordIndex] ?? words[0];
    let timer: ReturnType<typeof setTimeout>;

    if (!deleting) {
      if (text.length < word.length) {
        timer = setTimeout(() => {
          setText(word.slice(0, text.length + 1));
        }, TYPE_MS);
      } else {
        const r = typedRef.current?.getBoundingClientRect();
        if (r) {
          window.dispatchEvent(
            new CustomEvent<PulseDetail>(PULSE_EVENT, {
              detail: { x: r.left + r.width / 2, y: r.top + r.height / 2 },
            }),
          );
        }
        timer = setTimeout(() => {
          setDeleting(true);
        }, HOLD_MS);
      }
    } else if (text.length > 0) {
      timer = setTimeout(() => {
        setText(word.slice(0, text.length - 1));
      }, DELETE_MS);
    } else {
      timer = setTimeout(() => {
        setDeleting(false);
        setWordIndex((i) => (i + 1) % words.length);
      }, BEAT_MS);
    }

    return () => {
      clearTimeout(timer);
    };
  }, [text, deleting, wordIndex, tier, words]);

  // Every word sits invisibly in one grid cell, sizing the box (and gradient)
  // to the widest word. The current word is centered as a whole, and its typed
  // letters overlay it from the left, so each appears in its final spot.
  const word = words[wordIndex] ?? words[0];
  return (
    <span className="grid justify-items-center bg-gradient-to-r from-accent-from-text via-accent-via-text to-accent-to-text bg-clip-text text-transparent">
      {words.map((w, i) => (
        <span key={i} className="invisible col-start-1 row-start-1">
          {w}
        </span>
      ))}
      <span
        ref={typedRef}
        className="col-start-1 row-start-1 inline-grid text-left"
      >
        <span className="invisible col-start-1 row-start-1">{word}</span>
        <span className="col-start-1 row-start-1">
          {tier === 'none' ? word : text}
          <Cursor />
        </span>
      </span>
    </span>
  );
}
