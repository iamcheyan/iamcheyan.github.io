# Personal site content desk

This static editor manages the existing Japanese and Simplified Chinese JSON. It has no browser token, dependencies at runtime, image uploads, or public publish button. Legacy HTML is edited as text. A save commits only the selected locale; the other locale's draft stays in the tab. On conflict, compare the latest document, copy edits you want to keep, load latest, and reapply them. Drafts are not persisted across reloads.

## Local preview and checks

From the repository root with Node 22+:

```sh
work=$(mktemp -d)
node staff-admin/build.mjs "$work/site"
python3 -m http.server 8000 --bind 127.0.0.1 --directory "$work/site"
```

Open <http://127.0.0.1:8000/>. The preview build copies the two source files verbatim; **Save preview** updates the in-tab baseline only. Refresh to restore the source. The build takes a new output directory. `cds-tokens.css` is a self-contained snapshot of the Cheyan Design System tokens.

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s staff-admin -p 'test_build.py'
cd personal-cms-worker
npm ci
npx playwright install chromium webkit
npm test
npm run test:browser
npm run build  # Wrangler dry-run only
```

For rollout configuration and the API contract, see [personal-cms-worker/README.md](../personal-cms-worker/README.md). Saving to the feature branch does not regenerate or publish the public pages. Review changes, run `python3 app.py --build-only`, and promote through normal Git review. Do not manually dispatch the existing Pages workflow against the feature branch; it pushes generated HTML to `main`.
