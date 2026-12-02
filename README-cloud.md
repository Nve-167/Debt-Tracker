# Debt Tracker: private cloud sync setup

This branch is an **optional** Supabase backend for the existing GitHub Pages website. It preserves the current screens and calculations; production main is unchanged until this PR is merged.

## One-time setup

1. Export JSON on the browser currently holding your **latest** debt records. Keep a separate backup.
2. Create a Supabase project at https://supabase.com/dashboard.
3. Open **SQL Editor** and run `supabase/schema.sql` from this branch.
4. Under **Authentication → Providers → Email**, ensure Email/Password is active and disable public self-signup. Under **Authentication → Users**, create your sole user account manually.
5. In `cloud-config.js`, set your project URL and **publishable** browser key (`sb_publishable_...`). These two are public configuration values. **Never** commit a service-role/secret key, database password, access token, personal debt JSON or your login password.
6. Test this branch on a **separate preview** rather than deploying directly to the existing live website. Sign in on the browser holding the latest data and confirm the one-time migration prompt.
7. Verify total loans, payment history, balances, quick/manual/bulk edits, loan add/delete, plan settings, and the JSON Export/Import process. Then check the same data on another device under the same login.
8. Only merge into `main` when the above is successful; the existing GitHub Pages URL will then use cloud mode.

## Behaviour

- Existing `DB` methods still handle calculations. `cloud.js` stores the combined loans, payments and plan settings as one authenticated snapshot per user.
- RLS limits data to the authenticated account. The browser never uses a secret key.
- Saves are queued, debounced and version-checked to reject a stale device rather than overwrite newer data without warning. The floating status indicator shows pending and error states.
- If cloud loading fails, the page is blocked from editing. Do not interpret an old browser cache as the authoritative cloud copy.
- Cloud changes can refresh an idle open page through Realtime or window focus. If both devices edit at once, export any unsynced local data and reconcile manually.
- JSON Export is retained as a backup. Import/Reset can update cloud data, so use those controls carefully.
- With blank `cloud-config.js`, legacy local-only mode still works.

## Limits

- This is personal **single-user** sync, not real-time collaborative merging.
- Keep the original JSON backup until all devices display correct totals.
- Network outages may leave unsynced local changes; do not clear browser data while sync indicates pending/error.
- Review this PR and run the SQL manually before merging. It has not been tested against your personal Supabase instance.
