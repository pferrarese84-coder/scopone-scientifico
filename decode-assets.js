// Ripristina immagini e suoni dai file di testo assets-b64/ (GitHub li accetta cosi).
const fs = require('fs');
const path = require('path');
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.b64')) {
      const target = p.slice('assets-b64/'.length, -4);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, Buffer.from(fs.readFileSync(p, 'utf8'), 'base64'));
    }
  }
}
if (fs.existsSync('assets-b64')) walk('assets-b64');
