// Pre-upload checks for the Chrome Web Store: manifest shape, referenced files, script syntax.
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
const dir = process.argv[2] || 'extension';
const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
const errors = [];
const need = (ok, msg) => {
  if (!ok) errors.push(msg);
};
need(m.manifest_version === 3, 'manifest_version must be 3');
need(/^\d+(\.\d+){0,3}$/.test(m.version), 'version must be 1-4 dot-separated integers');
need(m.name && m.name.length <= 75, 'name is required, at most 75 characters');
need(
  m.description && m.description.length <= 132,
  `description must be at most 132 characters (${(m.description || '').length})`,
);
for (const k of ['sidebar_action', 'browser_specific_settings'])
  need(!(k in m), `Firefox-only key "${k}" present`);
need(!m.host_permissions, 'host_permissions present (the extension should rely on activeTab)');
need(
  m.background && m.background.service_worker && !m.background.scripts,
  'background must be a service_worker only',
);
const files = [
  m.background.service_worker,
  m.side_panel && m.side_panel.default_path,
  ...Object.values(m.icons || {}),
  ...Object.values((m.action && m.action.default_icon) || {}),
].filter(Boolean);
for (const f of files) need(existsSync(join(dir, f)), `missing file: ${f}`);
need(m.icons && m.icons['128'], 'a 128x128 icon is required');
for (const page of readdirSync(dir).filter((f) => f.endsWith('.html'))) {
  for (const [, ref] of readFileSync(join(dir, page), 'utf8').matchAll(
    /(?:src|href)="(?!https?:|mailto:|#)([^"]+)"/g,
  )) {
    need(existsSync(join(dir, ref)), `${page} refers to a missing file: ${ref}`);
  }
}
for (const f of ['build/extract.js', 'vendor/kokoro/worker.js'])
  need(existsSync(join(dir, f)), `missing file: ${f} (run npm run build)`);
const js = [];
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(m?js)$/.test(f)) js.push(p);
  }
};
walk(dir);
for (const f of js) {
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
  } catch (e) {
    errors.push(`syntax error in ${f}`);
  }
}
if (errors.length) {
  console.error(errors.map((e) => '✗ ' + e).join('\n'));
  process.exit(1);
}
console.log(
  `✓ ${m.name} ${m.version}: manifest ok, ${files.length} referenced files present, ${js.length} scripts parse`,
);
