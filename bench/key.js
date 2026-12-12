/* Find API keys without ever printing them. For each name, in order: the environment variable, then `.env` in the project folder
   (a file with a NAME=... line, or a folder holding a file called NAME or key), then a file in ~/.config/page-brief/. */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

function fromEnvFile(text, name) {
  const m = new RegExp('^\\s*(?:export\\s+)?' + (name || 'GEMINI_API_KEY') + '\\s*=\\s*(.*)$', 'm').exec(text);
  if (!m) return '';
  return m[1].trim().replace(/^(['"])(.*)\1$/, '$2').trim();
}

function readSecret(root, name, configFile, home) {
  if (process.env[name]) return process.env[name].trim();
  const env = path.join(root, '.env');
  if (fs.existsSync(env)) {
    if (fs.statSync(env).isDirectory()) {
      for (const n of [name, 'key', name + '.txt', 'key.txt']) {
        const f = path.join(env, n);
        if (fs.existsSync(f) && fs.statSync(f).isFile()) {
          const t = fs.readFileSync(f, 'utf8');
          return (fromEnvFile(t, name) || t).trim().split(/\r?\n/)[0].trim();
        }
      }
    } else {
      const k = fromEnvFile(fs.readFileSync(env, 'utf8'), name);
      if (k) return k;
    }
  }
  const f = path.join(home || os.homedir(), '.config', 'page-brief', configFile);
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim() : '';
}

const readKey = (root, home) => readSecret(root, 'GEMINI_API_KEY', 'key', home);
const readOllamaKey = (root, home) => readSecret(root, 'OLLAMA_API_KEY', 'ollama-key', home);

module.exports = { readKey, readOllamaKey, readSecret, fromEnvFile };
