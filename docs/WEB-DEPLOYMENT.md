# Web deployment

Repository: `https://github.com/tux1cm/MiniShareMega`

Expected Pages URL after deployment:
`https://tux1cm.github.io/MiniShareMega/`

## Three separate services

1. GitHub Pages serves the HTML/JS UI.
2. A public HTTPS host runs the Rust backend.
3. Rust uses the new Neon database for Chat/catalog; browsers transfer file
   content directly to/from MEGA, never through Rust or Neon.

The Windows backend on `localhost:8789` is not a public host. A Pages website
must not be advertised as usable across devices while it points to that address.

## Pages workflow

In repository Settings:

1. Pages → Build and deployment → Source: **GitHub Actions**.
2. Actions → Variables → add `MINISHARE_BACKEND_URL` containing the public
   HTTPS Rust URL only. This is not a secret and must not contain credentials.
3. Run **Deploy Web to GitHub Pages**, or push a Web change to `main`.

Until the URL variable exists, deployment is skipped. No fake localhost default.
The workflow installs pinned dependencies, builds the bundled MEGA library,
runs Web tests, and uploads only an explicit public asset allowlist.
Setup/probe pages, databases, local launchers and credentials are not published.

## Rust host requirements (not deployed yet)

- Dockerfile or a compatible Rust host with HTTPS.
- New Neon URL in host secrets, not repository variables or frontend code.
- Exact allowed origin: `https://tux1cm.github.io` (no repository path).
- `MINISHARE_MASTER_KEY` must match the key already protecting this Neon vault.
  **Do not generate a different key for an existing vault:** it would not decrypt.
  A secure, user-operated transfer/bootstrap procedure is required before launch;
  never paste the key or database URL into chat.
- Persistent configuration of secrets across restarts; server listens on the
  host-assigned port (configuration may be required).
- No public first-time setup, no file proxy route, no paid plan without consent.

GitHub Pages deployment alone does not move the local backend or make Neon's
connection string safe to expose in a browser.
