import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseCommand } from '@/lib/chat-command';
import { dayRange, localDay, slugify } from '@/lib/format';

test('only a message that is a clock command clocks someone in or out', () => {
  for (const t of ['clock in', 'Start', ' start my shift ', 'pasok', 'Clock in!'])
    assert.equal(parseCommand(t), 'start', t);
  for (const t of ['clock out', 'end shift', 'done', 'uwi', 'tapos'])
    assert.equal(parseCommand(t), 'end', t);
  for (const t of [
    "The printer won't start",
    'The repair is not done',
    'at the end of the hall',
    '',
  ]) {
    assert.equal(parseCommand(t), null, t);
  }
  assert.equal(parseCommand('report: door will not start closing'), 'ticket');
  assert.equal(parseCommand('show my tickets'), 'tickets');
});

test('a date range covers whole local days, and an empty input is no range', () => {
  const range = dayRange('2026-01-05', '2026-01-05')!;
  assert.equal(Date.parse(range.to) - Date.parse(range.from), 24 * 60 * 60 * 1000 - 1);
  assert.equal(new Date(range.from).getHours(), 0);
  assert.equal(dayRange('', '2026-01-05'), null);
});

test('the local day is not the UTC day', () => {
  assert.equal(localDay(new Date(2026, 0, 5, 0, 30)), '2026-01-05');
  assert.equal(localDay(new Date(2026, 0, 5, 23, 30)), '2026-01-05');
});

test('slugs keep only what a URL needs', () => {
  assert.equal(slugify('  Acme Corp, Inc. '), 'acme-corp-inc');
  assert.equal(slugify('東京'), '');
});
