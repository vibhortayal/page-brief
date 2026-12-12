/* Print the Gemini models your key can call (text generation, streaming). Key: see bench/key.js */
'use strict';
const path = require('path');
const G = require('../lib/gemini.js');
const apiKey = require('./key.js').readKey(path.join(__dirname, '..'));
if (!apiKey) { console.error('No key. Put GEMINI_API_KEY=... in the .env file in the project folder'); process.exit(2); }
G.listModels({ apiKey }).then((ms) => ms.forEach((m) => console.log(m.id.padEnd(40) + m.label))).catch((e) => { console.error(e.message); process.exit(1); });
