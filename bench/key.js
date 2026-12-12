/* Find the Gemini key without ever printing it. Order: GEMINI_API_KEY in the environment, then `.env` in the project folder
   (a file with a GEMINI_API_KEY=... line, or a folder holding a file named GEMINI_API_KEY or key), then ~/.config/page-brief/key. */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

function fromEnvFile(text) {
  const m = /^\s*(?:export\s+)?GEMINI_API_KEY\s*=\s*(.*)$/m.exec(text);
  if (!m) return '';
  return m[1].trim().replace(/^(['"])(.*)\1$/, '$2').trim();
}

function readKey(root, home) {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  const env = path.join(root, '.env');
  if (fs.existsSync(env)) {
    if (fs.statSync(env).isDirectory()) {
      for (const name of ['GEMINI_API_KEY', 'key', 'GEMINI_API_KEY.txt', 'key.txt']) {
        const f = path.join(env, name);
        if (fs.existsSync(f) && fs.statSync(f).isFile()) {
          const t = fs.readFileSync(f, 'utf8');
          return (fromEnvFile(t) || t).trim().split(/\r?\n/)[0].trim();
        }
      }
    } else {
      const k = fromEnvFile(fs.readFileSync(env, 'utf8'));
      if (k) return k;
    }
  }
  const f = path.join(home || os.homedir(), '.config', 'page-brief', 'key');
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim() : '';
}

module.exports = { readKey, fromEnvFile };
