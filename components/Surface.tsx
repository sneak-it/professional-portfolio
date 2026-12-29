import type { ReactNode } from 'react';

/**
 * Frosted-glass reading panel that keeps body text legible over the animated
 * background. The visual is the `.surface` utility (app/globals.css); this adds
 * the standard inner padding and forwards `className` / `as`.
 */
const PADDING = {
  md: 'p-6 sm:p-8 md:p-10',
  lg: 'p-6 sm:p-8 md:p-12',
} as const;

const TAGS = ['div', 'article', 'section'] as const;
type Tag = (typeof TAGS)[number];

export default function Surface({
  padding = 'md',
  as = 'div',
  className = '',
  children,
}: {
  padding?: keyof typeof PADDING;
  as?: Tag;
  className?: string;
  children: ReactNode;
}) {
  // Post bodies can pass any text, and React throws on a bad tag name.
  const Tag = TAGS.includes(as) ? as : 'div';
  return (
    <Tag className={`surface ${PADDING[padding]} ${className}`}>{children}</Tag>
  );
}
