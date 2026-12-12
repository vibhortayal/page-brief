// A test copy of the extension in .e2e-build/ that may read the fake article site (activeTab cannot be granted by a test).
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const OUT = path.join(ROOT, '.e2e-build');
const FILES = ['manifest.json', 'background.js', 'sidepanel.html', 'sidepanel.css', 'sidepanel.js'];
function build() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'lib'), { recursive: true });
  FILES.forEach((f) => fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f)));
  fs.readdirSync(path.join(ROOT, 'lib')).forEach((f) => fs.copyFileSync(path.join(ROOT, 'lib', f), path.join(OUT, 'lib', f)));
  const mp = path.join(OUT, 'manifest.json');
  const m = JSON.parse(fs.readFileSync(mp, 'utf8'));
  m.host_permissions.push('https://article.example/*');
  fs.writeFileSync(mp, JSON.stringify(m, null, 2));
  return OUT;
}
module.exports = { build };
