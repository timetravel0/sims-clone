# Mulis

A little house life: a browser-based isometric life simulation built with Three.js and vanilla ES modules.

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

**Who can open it.** Only Daniele: the site stays behind Cloudflare Access, on
`mulis.hiddenbytes.dev` and nowhere else — `workers.dev` and preview URLs are
closed in `wrangler.jsonc`, so no address bypasses Access. Access comes first,
the deploy second.

### Steps, in order

0. **Rename the repository** to `mulis`: GitHub → Settings → Repository name. The old
   address keeps redirecting. Do it before connecting Cloudflare.

1. **Access first.** Dashboard → **Zero Trust → Access controls → Applications →
   Create new application → Self-hosted and private → Add public hostname**.
   Hostname: `mulis.hiddenbytes.dev`, path empty.
   Policy: action **Allow**, include **Emails** → your address only. Save.

   *If the dashboard refuses the hostname because the Worker does not exist yet*, do
   not deploy as is: remove the `routes` entry from `wrangler.jsonc`, push, do steps
   2–3 (the Worker then has no address at all), protect it from the Worker's
   **Access** tab → **Protect this Worker behind Access** → **All traffic**, then
   restore `routes` and push again.
2. **Create the Worker.** [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) →
   **Create application** → connect GitHub → `timetravel0/mulis`:

   | Field | Value |
   |---|---|
   | Project name | `mulis` (must equal `name` in `wrangler.jsonc`) |
   | Production branch | `master` |
   | Build command | `npm run build` |
   | Deploy command | `npx wrangler deploy` |
   | Builds for other branches | off |

3. **Deploy.** The deploy attaches the custom domain declared in `wrangler.jsonc`;
   DNS and certificate are created by Cloudflare. If the build fails on the
   domain, check for a pre-existing `mulis` DNS record in the `hiddenbytes.dev`
   zone and delete it, then redeploy.
4. **Check that it is closed.** In a private window open
   `https://mulis.hiddenbytes.dev/` and `/version.json`: both must land on
   the Access sign-in page. If the game appears, remove the custom domain in the
   Worker's **Domains** tab and go back to step 1.
5. **Check what is live.** Sign in and open `/version.json`: `version` must be `0.3.2`,
   `build` the commit you expect, both equal to the badge in the game's top-right
   corner. A merge is not a deploy; only this proves it.

Sources: [Access for Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/),
[custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/).

Never write `[skip ci]` in a commit message: Workers Builds obeys it and silently
skips the deploy.

### Trying the published shape locally

```bash
npm run build
npx wrangler dev --port 8788
node scripts/verify-dist.mjs     # badge, saves, no foreign requests, no CSP error
```

`admin.html` and `dashboard.html` are development tools and are not in the build.
