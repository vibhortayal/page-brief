/* Print the models your keys can call. Keys: see bench/key.js (GEMINI_API_KEY, OLLAMA_API_KEY). */
'use strict';
const path = require('path');
const G = require('../lib/gemini.js');
const O = require('../lib/ollama.js');
const K = require('./key.js');
const root = path.join(__dirname, '..');
const gem = K.readKey(root), oll = K.readOllamaKey(root);
if (!gem && !oll) { console.error('No keys. Put GEMINI_API_KEY=... and/or OLLAMA_API_KEY=... in the .env file in the project folder'); process.exit(2); }
(async () => {
  if (gem) { console.log('# Gemini (use the id as is)'); (await G.listModels({ apiKey: gem })).forEach((m) => console.log(m.id.padEnd(44) + m.label)); }
  if (oll) { console.log('# Ollama (use ollama:<id>)'); (await O.listModels({ apiKey: oll })).forEach((m) => console.log(m.id)); }
})().catch((e) => { console.error(e.message); process.exit(1); });
