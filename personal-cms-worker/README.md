# Personal site CMS Worker

The Worker serves only `/api/admin/content` and `/api/admin/content/document`. It uses GitHub as the source of truth; there is no database, private content store, upload API, or route to publish to `main`.

| Method and route | Contract |
| --- | --- |
| `GET /api/admin/content` | `{documents: [{id, path}, ...]}` for `ja` and `zh-cn`. |
| `GET /api/admin/content/document?id=ja` | `{id, text, revision}`. `text` is UTF-8 JSON as stored, and `revision` is opaque to clients. |
| `PUT /api/admin/content/document?id=ja` | JSON `{text, revision}`. Returns `{id, revision, commit}` or `409` if stale. `zh-cn` is also supported. |

The only write targets are `data/content_jp.json` and `data/content_zh.json` on `iamcheyan/iamcheyan.github.io:feature/personal-site-cms`. Revision checks are locale-scoped: a save to the other locale does not make an unchanged file stale. Each PUT checks the selected file at the current branch tip and issues one `createCommitOnBranch` mutation with that tip as `expectedHeadOid`. It never retries the mutation. Document text is capped at 1 MiB, with exact public fields, duplicate/reserved key rejection at every depth, and checks for URL schemes and legacy markup used by the existing renderer.

## Rollout checklist (not deployed)

1. Choose one dedicated HTTPS staff origin. Host the static build there and route `/api/admin/*` on that same origin to this Worker. Do not host the API on an alternate `workers.dev` hostname or use CORS. API responses must bypass CDN caching; use `Referrer-Policy: origin` for the UI and `Content-Security-Policy: frame-ancestors 'none'` on the static host. Do not override these with a no-referrer policy: normal same-origin GETs may omit `Origin`, so the Worker requires the exact origin in `Referer` in that case. PUT always requires exact `Origin`.
2. Protect the **whole** staff origin, including assets and API, with one Cloudflare Access self-hosted application. Allow only the editor mailbox; no bypass or service-token policy. Configure `STAFF_ORIGIN` (canonical origin, no trailing slash), `ACCESS_ISSUER` (`https://<team>.cloudflareaccess.com`), and `ACCESS_AUD` (this app's audience) in the Worker. The Worker checks the signed RS256 application token from `Cf-Access-Jwt-Assertion`, including `iss`, `aud`, `exp`, `type: app`, and exact editor email. Browser code uses same-origin cookies via Access, not a token in JavaScript.
3. Set the Worker secret `PERSONAL_GITHUB_TOKEN` to a dedicated credential with `Contents: write` for this repository only. Protect `main` with GitHub rules; the Worker always targets the feature branch, but a GitHub credential itself is not branch-scoped. Never put the credential in build files or logs.
4. From the repo root, build only the admin assets: `STAFF_ORIGIN=https://your-staff-host.example node staff-admin/build.mjs /path/to/new-directory`. Use that directory as the staff host's static root. Live builds do not include preview JSON. Before rollout is accepted, smoke-test the actual Access sign-in and check a controlled save lands only on the feature branch. Local tests use signed JWTs with fixture keys plus mocked upstream GitHub responses; no live content mutation was performed.

All changes committed by the CMS are public in Git history, even before promotion. Keep private information out of drafts and content fields. See [staff-admin/README.md](../staff-admin/README.md) for local verification and the separate public build workflow.
