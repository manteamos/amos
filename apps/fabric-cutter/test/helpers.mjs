import { readFileSync } from 'node:fs';
import { parseDxf } from '../src/core/dxf.js';
export const sampleText = () => readFileSync(new URL('../samples/trousers.dxf', import.meta.url), 'utf8');
export const sample = () => parseDxf(sampleText()).pieces.map((p, i) => ({ ...p, id: `p${i}` }));
export const dxf = (ents, header = '') => `0\nSECTION\n2\nHEADER\n${header}0\nENDSEC\n0\nSECTION\n2\nENTITIES\n${ents}0\nENDSEC\n0\nEOF\n`;
