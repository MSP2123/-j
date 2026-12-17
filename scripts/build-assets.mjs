// Embeds everything in /public into src/assets.generated.js so the Worker is a single self-contained bundle.
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
const out = {};
(function walk(dir, prefix) {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p, prefix + f + '/');
    else out['/' + prefix + f] = { type: types[extname(f)] || 'application/octet-stream', body: readFileSync(p, 'utf8') };
  }
})('public', '');
writeFileSync('src/assets.generated.js', 'export default ' + JSON.stringify(out) + ';\n');
console.log('embedded', Object.keys(out).join(', '));
