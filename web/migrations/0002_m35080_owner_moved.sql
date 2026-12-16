-- The operator's rows, under the account id the gate now gives them.
--
-- Every row here was filed under the account the owner gate resolved when it was sent (0001).
-- Since 2026-11-27 m3 no longer answers that itself: identity moved to M's platform
-- (tsunagi-m-platform), and m3 passes the gate's question through to it. When m3's people were
-- carried there, the operator's m3 account (ac5c6c31-…) was joined onto the account the operator
-- already had on the platform (`migrate:m3 --same`, the platform's docs/design.md §8): its sessions
-- and rights now belong to 50e199f8-…, and ac5c6c31-… exists nowhere any more. So the gate has put
-- 50e199f8-… on every request since, and every query in web/functions/api carries `owner = ?`: a
-- row filed under the old id is in no list, its GET is a 404, and sending it again is a 409.
--
-- Measured on the store, 2026-12-16 (read only): m35080_diagnostics 1 under ac5c6c31-…,
-- m35080_sessions none; no row under 50e199f8-… or any other owner. Both primary keys are `id` and
-- no constraint names `owner`, so nothing here can collide.
--
-- Only this tool's tables. The database is shared with E46M3 /// MONITORING, whose own rows are
-- moved by its migration (0006_monitoring_owner_moved.sql), not from here. The file name carries
-- `m35080_` for the same reason as 0001: one `d1_migrations` table for both repositories.
--
-- Before applying remotely (the operator's decision — it writes to the store):
--   npx wrangler d1 export tsunagi-m-preview-runs --remote --output <outside git>
-- note the time-travel point, and count by owner before and after (the totals must match):
--   SELECT owner, count(*) FROM m35080_diagnostics GROUP BY owner;   -- and m35080_sessions
-- then `npx wrangler d1 migrations apply tsunagi-m-preview-runs --remote` from web/.
-- Pinned by test/ownerMoved.test.ts.

UPDATE m35080_sessions    SET owner = '50e199f8-22c8-4201-b3d8-ea2b15d0d715' WHERE owner = 'ac5c6c31-5137-4fd7-9b5d-ceb17f98027c';
UPDATE m35080_diagnostics SET owner = '50e199f8-22c8-4201-b3d8-ea2b15d0d715' WHERE owner = 'ac5c6c31-5137-4fd7-9b5d-ceb17f98027c';
