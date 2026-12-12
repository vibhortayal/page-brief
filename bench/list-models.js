/* Print the Gemini models your key can call (text generation, streaming). Key: GEMINI_API_KEY or ~/.config/page-brief/key */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const G = require('../lib/gemini.js');
const f = path.join(os.homedir(), '.config', 'page-brief', 'key');
const apiKey = (process.env.GEMINI_API_KEY || (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '')).trim();
if (!apiKey) { console.error('No key. Set GEMINI_API_KEY or write it to ~/.config/page-brief/key'); process.exit(2); }
G.listModels({ apiKey }).then((ms) => ms.forEach((m) => console.log(m.id.padEnd(40) + m.label))).catch((e) => { console.error(e.message); process.exit(1); });
