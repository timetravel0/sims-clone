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

**Live, and currently open.** Mulis v0.3.2 (build `9c07e10`, 1 Jan 2027) is
served at https://mulis.hiddenbytes.dev. Checked without signing in on
2 Jan 2027, the game and `/version.json` answered directly: **no Cloudflare
Access gate is in front of it yet**, although the intention recorded here and
in `wrangler.jsonc` is a private site for the owner only. Closing it (step 1
below) or accepting it as public is the owner's decision; until then this
README must not claim it is private. The repository is still named
`sims-clone`; the rename to `mulis` has not happened.

The Worker serves the files in `dist/` and nothing else: no server code, no
secrets, no database. Saves stay in each visitor's browser.
`workers.dev` and preview URLs are closed in `wrangler.jsonc`, so
`mulis.hiddenbytes.dev` is the only address.

**Cost.** Cloudflare serves static assets free and without a request limit, on the
Free plan too ([billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)).
Free-plan ceilings are 20,000 files and 25 MiB per file; the build has 12 files,
the largest 0.7 MB. No paid feature is used.

### Residual steps to make it private, in order

1. **Access.** Dashboard → **Zero Trust → Access controls → Applications →
   Create new application → Self-hosted and private → Add public hostname**.
   Hostname: `mulis.hiddenbytes.dev`, path empty.
   Policy: action **Allow**, include **Emails** → the owner's address only. Save.
2. **Check that it is closed.** In a private window open
   `https://mulis.hiddenbytes.dev/` and `/version.json`: both must land on
   the Access sign-in page. If the game appears, Access is not applied yet.
3. **Check what is live.** Sign in and open `/version.json`: `version` and
   `build` must equal the badge in the game's top-right corner and the commit
   you expect. A merge is not a deploy; only this proves it.
4. **Rename the repository** to `mulis` (GitHub → Settings → Repository
   name) and update the Workers Builds connection to match. Planned, not done.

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
