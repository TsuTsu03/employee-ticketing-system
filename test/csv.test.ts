import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readAll, toCsv } from '@/lib/csv';

const line = (value: unknown) =>
  toCsv(['v'], [{ v: value }])
    .split('\n')
    .slice(1)
    .join('\n');

test('cells that a spreadsheet would run are made plain text', () => {
  for (const attack of [
    '=1+1',
    '+1',
    '-1',
    '@SUM(A1)',
    '\t=1+1',
    '\r=1+1',
    '  =1+1',
    '\n=1',
    '＝1+1',
  ]) {
    assert.equal(line(attack), `"'${attack}"`);
  }
  assert.equal(line('=HYPERLINK("http://x","y")'), `"'=HYPERLINK(""http://x"",""y"")"`);
});

test('ordinary cells are quoted and otherwise unchanged', () => {
  assert.equal(line('Printer, "2nd" floor'), '"Printer, ""2nd"" floor"');
  assert.equal(line('a = b'), '"a = b"');
  assert.equal(line(null), '""');
  assert.equal(line({ lat: -1 }), '"{""lat"":-1}"');
});

test('an export reads past the row limit of the API', async () => {
  const table = Array.from({ length: 2500 }, (_, i) => i);
  const cap = 700; // the API may return fewer rows than were asked for
  const rows = await readAll(async (from, to) => ({
    data: table.slice(from, Math.min(to + 1, from + cap)),
    error: null,
  }));
  assert.deepEqual(rows, table);
  await assert.rejects(
    readAll(async () => ({ data: null, error: new Error('down') })),
    /down/
  );
});
