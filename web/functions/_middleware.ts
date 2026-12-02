/**
 * The owner gate, in front of everything this origin serves - and, behind it, the data that is not
 * ours to hand to everyone.
 *
 * The ACW build is open to everyone: `GATE_MODE` is `open` in wrangler.jsonc, so `createGate`
 * (tsunagi-m3's canonical copy in `_owner-gate/`, checked byte for byte by `npm run gate:verify`)
 * lets every browser through and puts an owner on the request only when m3 confirms one who holds
 * `owner_preview`. The API answers 401 without an owner. Take the setting away and the gate is
 * closed again: a page load without a session goes to m3 and back, and nothing else is let through.
 * Change the gate there, not here.
 *
 * `publicPaths` is for the closed gate: what a browser fetches WITHOUT cookies, the manifest and the
 * icons it and the document head name. Installing a PWA reads those anonymously, and a 401 there
 * reads to Chrome as "this app has no icon". They are the preview's own (-dev-) names, because
 * scripts/brand-preview.mjs moves every reference to that set - the production icons are never
 * requested here - and scripts/verify-export.mjs fails a branded build that names an icon missing
 * from this list.
 *
 * wrangler runs from web/ (scripts/deploy.mjs), so these functions are web/functions/.
 */
import { createGate, type GateContext } from './_owner-gate/gate';
import { ownerOf, unauthorized } from './_owner-gate/owner';

const gate = createGate({
  clientId: 'm35080-preview',
  canonicalHost: 'e46-m35080-migration-preview.pages.dev',
  name: 'E46 M35080 /// MIGRATION — ACW',
  publicPaths: [
    '/manifest.webmanifest',
    '/icons/migration-dev-192.png',
    '/icons/migration-dev-512.png',
    '/icons/migration-dev-maskable-192.png',
    '/icons/migration-dev-maskable-512.png',
    '/icons/migration-dev-256.png',
    '/icons/migration-dev-32.png',
  ],
});

/**
 * Served to a signed-in owner only, whether the gate is open or closed (operator, 2026-12-02;
 * THIRD-PARTY-NOTICES.md 3.3): the reference data made from BMW's files. The route says the same
 * itself (functions/api/ref/[name].ts); this is the list of what is not ours, in one place, and it
 * holds for any spelling of the address. public/ has nothing of the kind - icons, the manifest and
 * the host's own configuration - and test/previewNotice.test.ts fails when something is added to it.
 */
const OWNER_ONLY = ['/api/ref/'];

const ownerOnly = (context: GateContext): Response | Promise<Response> => {
  const { pathname } = new URL(context.request.url);
  // Decoded, and case folded: whatever answers behind this may be more forgiving than a prefix test.
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    // Not a path anything here has.
  }
  path = path.replace(/\/{2,}/g, '/').toLowerCase();
  if (OWNER_ONLY.some((prefix) => path.startsWith(prefix)) && !ownerOf(context.data)) return unauthorized();
  return context.next();
};

// Pages hands the middleware its full EventContext; these read four members of it and say so in
// their own type.
export const onRequest = [(context: GateContext) => gate(context), ownerOnly];
