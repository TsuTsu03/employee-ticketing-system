// Lets "node --test" load the app's own files: resolves the "@/" alias and swaps
// the four imports that need a running Next.js or Supabase for local stand-ins.
import { registerHooks } from 'node:module';

const STAND_INS = {
  'server-only': 'data:text/javascript,',
  'next/headers':
    'data:text/javascript,export const cookies = async () => ({ getAll: () => [], set() {} })',
  '@supabase/ssr': new URL('./supabase.ts', import.meta.url).href,
  '@supabase/supabase-js': new URL('./supabase.ts', import.meta.url).href,
};

registerHooks({
  resolve(specifier, context, next) {
    if (STAND_INS[specifier]) return { url: STAND_INS[specifier], shortCircuit: true };
    if (specifier.startsWith('@/')) {
      return next(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
    }
    return next(specifier, context);
  },
});
