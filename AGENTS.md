# PurpleWave contributor instructions

## Workflow
- Never commit directly to `main`.
- Make changes on a dedicated feature or chore branch and open a pull request targeting `main`.
- Keep pull requests focused and explain the reason for each change.
- Do not merge pull requests or trigger production deployments. Wait for explicit approval from the repository owner.

## Safety boundaries
- Do not change production Supabase schema, RLS policies, functions/RPCs, Auth settings, or production data without explicit approval.
- Do not change Vercel project settings, environment variables, domains, production deployments, GitHub secrets, Pages settings, or repository security settings without explicit approval.
- Never print, commit, or expose API keys, tokens, passwords, service-role keys, or other secrets.
- Treat Supabase RLS and RPC authorization as security boundaries; do not weaken or bypass them.
- Do not add unofficial audio extraction, DRM circumvention, or methods that bypass provider terms or playback restrictions.

## Engineering expectations
- Inspect the existing implementation before editing and preserve working behavior.
- Keep the app compatible with the existing React + Vite setup unless a change is approved.
- Run `npm ci` and `npm run build` when practical; run available tests and report any missing test/lint scripts.
- Clearly report files changed, commands run, results, risks, and any manual verification still needed.
- Do not claim that a check passed unless it was actually run.
