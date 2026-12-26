# Sims Clone

Browser-based isometric life simulation built with Three.js and vanilla ES modules.

- [Technical Reference](docs/TECHNICAL.md) · [Functional Guide](docs/FUNCTIONAL.md)
- [Look, light and performance decisions](docs/architecture/adr-0011-materials-light-cutaway.md)

## Quick start

Node 20.19 or later (22 recommended).

```bash
npm ci
npm run dev        # http://127.0.0.1:1420
npm run check      # lint, types, unit tests, build
npm run test:e2e   # real browser; PW_CHROMIUM=/path/to/chrome uses an installed one
```

`?quality=low|medium|high` overrides the measured picture quality; so does
Settings in the game.

## Publishing on Cloudflare Workers

The repository is ready; nothing has been published. The Worker serves the files
in `dist/` and nothing else: no server code, no secrets, no database. Saves stay in
each visitor's browser.

**Cost.** Cloudflare serves static assets free and without a request limit, on the
Free plan too ([billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)).
Free-plan ceilings are 20,000 files and 25 MiB per file; the build has 12 files,
the largest 0.7 MB. No paid feature is used.

### Before you start: two decisions

1. **Public or private?**
2. **Which name?** "The Sims" is a registered trademark of Electronic Arts. As a
   private page the present name harms nobody; on a public one it is a real risk.
   Choose a neutral name first (proposals in
   [the report](docs/reports/2026-12-realism-cloudflare.md)). Until then every page
   is sent with `X-Robots-Tag: noindex`.

### Steps, in order

1. [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) →
   **Create application** → connect GitHub → `timetravel0/sims-clone`.
2. Settings of the build:

   | Field | Value |
   |---|---|
   | Project name | `sims-clone` (must equal `name` in `wrangler.jsonc`) |
   | Production branch | `master` |
   | Build command | `npm run build` |
   | Deploy command | `npx wrangler deploy` |
   | Builds for other branches | off |

3. **Deploy.** This is safe: `workers_dev` and `preview_urls` are `false`, so the
   first deploy has no address and nobody can open it.
4. **If private, protect the address before it exists**: Zero Trust → Access →
   Applications → add a self-hosted application for `sims.hiddenbytes.dev` (or the
   host you prefer) with a policy that allows only your e-mail.
5. **Give it an address**: the Worker → **Settings → Domains & Routes → Add →
   Custom domain** → `sims.hiddenbytes.dev`.
   Prefer a `workers.dev` address? Set `"workers_dev": true` in `wrangler.jsonc` and
   push; **Enable Cloudflare Access** is in the same Domains & Routes page. With this
   route the address may be public for the moment between the two, so for a
   private site use the custom domain.
6. **Check what is live**: open `/version.json`. `version` and `build` must be the
   ones of the commit you expect, and equal to the badge in the game's top-right
   corner. A merge is not a deploy; only this proves it.

Never write `[skip ci]` in a commit message: Workers Builds obeys it and silently
skips the deploy.

### Trying the published shape locally

```bash
npm run build
npx wrangler dev --port 8788
node scripts/verify-dist.mjs     # badge, saves, no foreign requests, no CSP error
```

`admin.html` and `dashboard.html` are development tools and are not in the build.
