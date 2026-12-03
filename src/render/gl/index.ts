/**
 * WebGL2 renderer registration. Importing this module registers the WebGL2
 * renderer for tiers med and above; the Canvas 2D renderer stays the
 * fallback (no WebGL2, init failure, context loss).
 */
import { registerRenderer } from '../index';
import { GLRenderer } from './renderer';

registerRenderer({ kind: 'webgl2', minQuality: 'med', create: () => new GLRenderer() });

export { GLRenderer } from './renderer';
export { detectQuality, type DetectResult } from './detect';
