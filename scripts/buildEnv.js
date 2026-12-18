import { loadEnv } from 'vite'

const PRODUCTION_SUPABASE_REF = 'lilwdyxusazhmdijhxzc'

// Vercel's Supabase variables apply to every environment unless a branch overrides them, so a
// preview would otherwise be built against production. Fail the build instead.
export function assertPreviewNotProduction(env, mode, root = process.cwd()) {
  if (env.VERCEL_ENV !== 'preview') return
  const url = env.VITE_SUPABASE_URL || loadEnv(mode, root).VITE_SUPABASE_URL || ''
  if (url.includes(PRODUCTION_SUPABASE_REF)) {
    throw new Error('Preview build refused: VITE_SUPABASE_URL is the production project. Add Preview variables for this branch that point at Test_purplewave.')
  }
}

// Stamps tester reports with the build's commit. Empty outside Vercel.
export function commitDefines(env) {
  return env.VERCEL_GIT_COMMIT_SHA ? {
    'import.meta.env.VITE_GIT_COMMIT_SHA': JSON.stringify(env.VERCEL_GIT_COMMIT_SHA),
    'import.meta.env.VITE_GIT_COMMIT_REF': JSON.stringify(env.VERCEL_GIT_COMMIT_REF || ''),
  } : {}
}
