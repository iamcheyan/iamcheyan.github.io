# Personal site content desk

This static editor manages the existing Japanese and Simplified Chinese JSON. In live mode it reads the selected file directly from public GitHub Raw on `main`, without credentials, and computes its Git blob SHA-1 from the exact bytes. **Save** sends that revision and the edited JSON to the same-origin Cloudflare Access-protected Worker, which commits only the selected locale directly to `main`. Legacy HTML is edited as text. There are no browser tokens, runtime dependencies, or image uploads. Unsaved drafts stay in the tab, are independent per locale, and are not persisted across page reloads.

On conflict, **Load latest for comparison** bypasses the browser cache and reads GitHub Raw again. Copy any edits you want to keep, replace the draft with the latest version, then reapply the edits. GitHub Raw's CDN can still lag; if it keeps returning the same revision, wait and check again. GitHub rejects a stale blob SHA rather than silently overwriting the file.

## Workspace layout

The sidebar, grouped content library, search and document editor reuse the KKAB staff Content Studio layout and stylesheet rules from `apps/reservations-admin/styles.css` at revision `1ccc206`. The personal-site workspace only uses its existing content documents and editor API. Returning to the library or switching languages keeps each language’s unsaved changes in the tab.

Projects and publications use thumbnail lists and separate record editors. Credits and gallery images stay independent; media is grouped by year. Single-page settings use labeled rows, with HTML kept as editable source where the public renderer expects it. Inline previews load only existing site images from `iamcheyan.com/static/`.

The address follows the language, open section, category, search and open record. For example, `/?lang=zh-cn&section=books&item=1` opens the first book in the Simplified Chinese list. Record links use positions in the published JSON, which has no record IDs, so reordering or removing entries can change what an old record link opens. Reloading or sharing a link restores the view, not the draft. Browser Back and Forward restore earlier views without discarding drafts in the same tab; typing in search updates the current history entry instead of adding one per character.

## Visibility

The list and record editor both offer a Show on website switch. Saving applies it to the selected language only. With the switch off, the item remains editable in the studio but no longer appears on the public homepage. Hiding a year hides its events without changing their individual switches. Gallery images follow the matching credit (via the image’s alternative text or, if no title matches, a shared destination). If several credits match, one visible credit is enough. Each image can also be hidden independently.

This is not a privacy control: the source JSON, Git history and image URLs are still public. The public homepage waits for current JSON before displaying these sections so stale HTML cannot show previously hidden entries.

## Local preview and checks

From the repository root with Node 22+:

```sh
work=$(mktemp -d)
node staff-admin/build.mjs "$work/site"
python3 -m http.server 8000 --bind 127.0.0.1 --directory "$work/site"
```

Open <http://127.0.0.1:8000/>. The preview build copies the two source files verbatim; **Save preview** updates the in-tab baseline only. Refresh to restore the source. The build takes a new output directory.

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s staff-admin -p 'test_build.py'
cd personal-cms-worker
npm ci
npx playwright install chromium webkit
npm test
PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright" npm run test:browser
npm run build  # Wrangler dry-run only
```

For rollout configuration and the API contract, see [personal-cms-worker/README.md](../personal-cms-worker/README.md). A live save is a public commit, not a private draft or preview. The public homepage reads the matching JSON from GitHub Raw after its cache refreshes. A save only changes `data/`, so it does not trigger the static fallback build, which runs on non-data changes to `main` or on manual dispatch from `main`.
