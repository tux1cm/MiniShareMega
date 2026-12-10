# Web deployment

Repository: `https://github.com/tux1cm/MiniShareMega`

| Item | Value |
|---|---|
| Pages URL | `https://tux1cm.github.io/MiniShareMega/` |
| CORS origin | `https://tux1cm.github.io` (no repository path) |
| Neon Functions API | `https://br-cool-cloud-bihcb3r4-miniapi.compute.c-5.ap-southeast-1.aws.neon.tech` |
| Neon project | `MiniShareMega` / `small-math-48773101`, branch `production` |
| Repository variable | `MINISHARE_BACKEND_URL` (public routing only) |

## Three separate services

1. GitHub Pages serves the static HTML/JS UI.
2. Neon Functions runs the JS/TS backend API on Node 24.
3. The function uses the existing MiniShareMega Neon database for Chat/catalog.
   File content travels directly between the browser and MEGA; it never passes
   through Neon Functions, Neon PostgreSQL, a proxy route or a public MEGA link.

No Render, VPS, Worker or public Rust host is used. The Windows backend on
`localhost:8789` is only a compatibility/test service.

## Pages workflow

1. Pages → Build and deployment → Source: **GitHub Actions** (already enabled).
2. Actions variable `MINISHARE_BACKEND_URL` contains only the public HTTPS
   Functions URL above. It contains no credentials.
3. Run **Deploy Web to GitHub Pages**, or push a Web change to `main`.
4. `web/build-pages.mjs` rewrites `config.js`, applies the static CSP and uploads
   only an explicit allowlist. Setup/probe pages, local launchers, databases and
   credentials are not published.

## Neon Functions deployment

- Target only the existing **MiniShareMega** project/branch. Never deploy to either
  old Neon/Google project.
- `neon.ts` declares only the `miniapi` function. No buckets, storage proxy or
  additional paid service.
- `MINISHARE_MASTER_KEY` matches the 32-byte key already protecting this vault.
  **Never generate a replacement key for existing data.**
- `scripts/load-neon-environment.ps1` reads the key and DPAPI connection into
  process memory only. It must not print them or write a plaintext `.env`.
- `deploy-neon-functions.ps1` verifies the target project name, redacts secrets
  from CLI output and deploys with explicit project/branch and `--no-env-pull`.
- Public first-time setup remains disabled. Existing MiniShare password, vault,
  device tokens and catalog work because schema and crypto are unchanged.
- No file proxy route and no paid plan or automatic subscription.

## Acceptance checks

```powershell
# Read-only database/vault compatibility
powershell.exe -NoProfile -File .\start-neon-functions.ps1 -VerifyOnly

# Cloud HTTP, database equivalence, exact CORS, no proxy and token revocation
powershell.exe -NoProfile -File .\start-neon-functions.ps1 -VerifyApi `
  -VerifyUrl https://br-cool-cloud-bihcb3r4-miniapi.compute.c-5.ap-southeast-1.aws.neon.tech
```

The checks issue one temporary credential and revoke it. They do not print file
names, Chat bodies, grants, keys or connection strings.
