// Puts the rules into the page: src/page.html + src/engine.js -> web/index.html (one self-contained file).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { engineSource } from './engine.js';
const at = p => new URL('../' + p, import.meta.url);
mkdirSync(at('web/'), { recursive: true });
writeFileSync(at('web/index.html'), readFileSync(at('src/page.html'), 'utf8').replace('/*ENGINE*/', () => engineSource()));
console.log('Built web/index.html');
