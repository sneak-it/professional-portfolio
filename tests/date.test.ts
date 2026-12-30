import assert from 'node:assert/strict';
import test from 'node:test';

// Read when lib/date.ts loads, so it is set before the import.
process.env.TZ = 'America/New_York';
const { formatDate, toFullDate } = await import('../lib/date.ts');

void test('a date prints as written, west of UTC too', () => {
  assert.equal(formatDate('2026-06-20'), 'June 20, 2026');
  assert.equal(formatDate('soon'), 'soon');
});

void test('toFullDate keeps full dates and drops partial ones', () => {
  assert.equal(
    toFullDate('2026-11-17')?.toISOString(),
    '2026-11-17T00:00:00.000Z',
  );
  assert.equal(
    toFullDate('2026-11-17T10:00:00Z')?.toISOString(),
    '2026-11-17T10:00:00.000Z',
  );
  assert.equal(toFullDate('2019'), undefined);
  assert.equal(toFullDate('2026-05'), undefined);
  assert.equal(toFullDate('2026-13-45'), undefined);
  assert.equal(toFullDate(undefined), undefined);
});
