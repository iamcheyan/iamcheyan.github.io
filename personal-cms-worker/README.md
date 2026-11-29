# Personal site CMS Worker

The Worker exposes one endpoint: `PUT /api/admin/content/document?id=ja|zh-cn`. The browser reads the public JSON from GitHub Raw, not from the Worker. There is no database, private content store, or upload API.

| Request | Success |
| --- | --- |
| JSON `{text, revision}` where `revision` is `<locale>:<40 lowercase hex characters>` (the Git blob SHA for the file the editor read) | `{id, revision, commit}` with the new locale-bound blob revision and commit SHA |

Each save sends a single GitHub Contents API PUT with the supplied blob `sha`, UTF-8 text encoded as Base64 `content`, and `branch: main`. The only targets are `data/content_jp.json` and `data/content_zh.json` in `iamcheyan/iamcheyan.github.io`. The Worker performs no GitHub read and never retries a write. GitHub checks the file SHA and a `409` is returned as a conflict. An edit to the other locale does not change this file's SHA. Document text is capped at 1 MiB, with exact public fields, duplicate/reserved key rejection at every depth, and checks for URL schemes and legacy markup used by the existing renderer.

## Rollout checklist

For updates to the existing Worker, upload a version with `wrangler versions upload --keep-vars` and deploy that version. This keeps the editor email in Cloudflare rather than Git, and the existing routes and Access policy need no changes.

1. Use one HTTPS staff origin. Host the static admin build there and route `/api/admin/content/document*` on that origin to this Worker. Do not expose the API on `workers.dev` or enable CORS. API responses must bypass CDN caching. On the static host, add `Content-Security-Policy: frame-ancestors 'none'`; if adding a `connect-src` header, allow the same origin and the GitHub Raw `main/data/` directory as in `staff-admin/index.html`.
2. Protect the **whole** staff origin, including assets and API, with one Cloudflare Access self-hosted application. Allow only the editor mailbox via email one-time PIN; no bypass or service-token policy. Configure `STAFF_ORIGIN` (canonical HTTPS origin, no trailing slash), `ACCESS_ISSUER`, `ACCESS_AUD`, and `PERSONAL_EDITOR_EMAIL` in the Worker. The Worker checks exact request `Origin` and the signed RS256 application token from `Cf-Access-Jwt-Assertion`, including issuer, audience, expiration, `type: app`, and exact editor email. The browser uses its Access session for the same-origin save only.
3. Set `PERSONAL_GITHUB_TOKEN` as a Worker secret using a dedicated credential with `Contents: write` for this repository only. Review `main` rules before rollout: this design requires the credential to be allowed to update `main` directly. The Worker restricts paths in code; the credential itself is not path- or branch-scoped. Never put it in build files or logs.
4. Build only the admin assets with `STAFF_ORIGIN=https://your-staff-host.example node staff-admin/build.mjs /path/to/new-directory`. Use that directory as the staff host's static root; live builds contain no preview JSON. Roll out the Worker and admin build together. After authorized deployment, verify Access sign-in, a controlled JSON update on `main`, and its appearance on the public homepage after GitHub Raw's cache refreshes. A JSON-only commit does not run the static fallback build. Local tests use fixture JWT keys and mocked GitHub responses; they do not modify live content.

A live save writes directly to public Git history. Never enter secrets, private messages, or private information. See [the staff admin README](../staff-admin/README.md) for local checks and conflict recovery.
