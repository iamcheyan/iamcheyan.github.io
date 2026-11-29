import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const placeholder = 'https://staff.example.invalid';

export async function buildAdmin(outDir, staffOrigin) {
  if (staffOrigin !== undefined && (!/^https:\/\/[a-z0-9.-]+(?::[0-9]+)?$/.test(staffOrigin) ||
      new URL(staffOrigin).origin !== staffOrigin || staffOrigin === placeholder)) {
    throw new Error('STAFF_ORIGIN must be the canonical HTTPS origin, with no trailing slash.');
  }
  // Require a new output directory so a live build cannot contain old fixtures.
  await mkdir(outDir);
  const index = await readFile(new URL('index.html', import.meta.url), 'utf8');
  await writeFile(join(outDir, 'index.html'), index.replace(placeholder, staffOrigin ?? placeholder));
  for (const name of ['admin.js', 'admin.css', 'cds-tokens.css', 'editor-views.js']) {
    await copyFile(new URL(name, import.meta.url), join(outDir, name));
  }
  if (staffOrigin) {
    await copyFile(new URL('_headers', import.meta.url), join(outDir, '_headers'));
  } else {
    await mkdir(join(outDir, 'preview'));
    for (const name of ['content_jp.json', 'content_zh.json']) {
      await copyFile(new URL(`../data/${name}`, import.meta.url), join(outDir, 'preview', name));
    }
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length !== 3) throw new Error('Usage: [STAFF_ORIGIN=https://staff.example.org] node staff-admin/build.mjs NEW_OUTPUT_DIR');
  await buildAdmin(resolve(process.argv[2]), process.env.STAFF_ORIGIN);
}
