export type ChatAction = 'start' | 'end' | 'ticket' | 'tickets';

/**
 * What a typed message asks for, or null. Clocking in or out has to be the whole
 * message: "the printer won't start" must not open a shift.
 */
export function parseCommand(raw: string): ChatAction | null {
  const t = raw
    .trim()
    .toLowerCase()
    .replace(/[.!]+$/, '');
  if (/^(clock in|start( my)?( shift| work)?|sign in|pasok|inizia)$/.test(t)) return 'start';
  if (/^(clock out|(end|finish)( my)?( shift| work)?|done|sign out|uwi|tapos)$/.test(t))
    return 'end';
  if (/\btickets\b/.test(t)) return 'tickets';
  if (/\b(raise|report|issue|ticket)\b/.test(t)) return 'ticket';
  return null;
}
