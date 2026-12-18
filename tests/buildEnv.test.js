import test from 'node:test';
import assert from 'node:assert/strict';
import { assertPreviewNotProduction, commitDefines } from '../scripts/buildEnv.js';

const PROD = 'https://lilwdyxusazhmdijhxzc.supabase.co';
const TEST = 'https://txoezowtmrhrltnkzpsw.supabase.co';

test('a preview build pointed at production is refused', () => {
  assert.throws(() => assertPreviewNotProduction({ VERCEL_ENV: 'preview', VITE_SUPABASE_URL: PROD }, 'production'), /refused/);
});

test('test previews, production and local builds are allowed', () => {
  assertPreviewNotProduction({ VERCEL_ENV: 'preview', VITE_SUPABASE_URL: TEST }, 'production');
  assertPreviewNotProduction({ VERCEL_ENV: 'production', VITE_SUPABASE_URL: PROD }, 'production');
  assertPreviewNotProduction({ VITE_SUPABASE_URL: PROD }, 'production');
});

test('the commit is stamped only on Vercel builds', () => {
  assert.deepEqual(commitDefines({}), {});
  assert.equal(commitDefines({ VERCEL_GIT_COMMIT_SHA: 'abc1234' })['import.meta.env.VITE_GIT_COMMIT_SHA'], '"abc1234"');
});
