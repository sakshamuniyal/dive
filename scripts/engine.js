// The rules and bots, with the learned price table filled in.
import { readFileSync } from 'node:fs';
const at = p => new URL('../' + p, import.meta.url);
export const engineSource = () => readFileSync(at('src/engine.js'), 'utf8').replace('/*TABLES*/null/*END*/', () => readFileSync(at('src/crowd.json'), 'utf8').trim());
export const loadEngine = () => new Function(engineSource() + '\nreturn { RULES, Round, Bot, PLAN };')();
