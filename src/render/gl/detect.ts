/**
 * Quality auto-detection. Combines capability probes (WebGL2, half-float
 * targets, MAX_TEXTURE_SIZE, renderer string), device hints (DPR, cores,
 * memory, mobile UA) and a ~20 ms GPU micro-benchmark into a starting tier.
 * The renderer's run-time governor then fine-tunes resolution, bloom and
 * particle budgets from measured frame times.
 */
import type { Quality } from '../types';

export interface DetectResult {
  quality: Quality;
  webgl2: boolean;
  renderer: string;
  software: boolean;
  maxTexture: number;
  /** Benchmark: ms per 1M fragment-shader pixels (lower is faster), -1 if not run. */
  benchMsPerMpx: number;
  score: number;
}

const CACHE_KEY = 'neon-dash:render-detect-v1';
let cached: DetectResult | null = null;

const BENCH_FS = `#version 300 es
precision highp float;
uniform float u_t;
out vec4 o;
void main() {
  vec2 p = gl_FragCoord.xy * 0.01;
  float a = 0.0;
  for (int i = 0; i < 24; i++) { p = vec2(p.x * p.x - p.y * p.y, 2.0 * p.x * p.y) * 0.5 + vec2(sin(u_t + float(i)), 0.3); a += exp(-dot(p, p)); }
  o = vec4(a * 0.01, 0.0, 0.0, 1.0);
}`;
const BENCH_VS = `#version 300 es
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

function bench(gl: WebGL2RenderingContext): number {
  try {
    const mk = (t: number, s: string) => {
      const sh = gl.createShader(t)!;
      gl.shaderSource(sh, s);
      gl.compileShader(sh);
      return sh;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, mk(gl.VERTEX_SHADER, BENCH_VS));
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, BENCH_FS));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return -1;
    gl.useProgram(p);
    const ut = gl.getUniformLocation(p, 'u_t');
    const px = new Uint8Array(4);
    const W = gl.drawingBufferWidth;
    const H = gl.drawingBufferHeight;
    gl.viewport(0, 0, W, H);
    // warm up (shader compile, driver)
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let passes = 0;
    const t0 = performance.now();
    let t1 = t0;
    while (t1 - t0 < 18 && passes < 64) {
      for (let i = 0; i < 4; i++) {
        gl.uniform1f(ut, passes + i);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      passes += 4;
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      t1 = performance.now();
    }
    const mpx = (W * H * passes) / 1e6;
    return (t1 - t0) / mpx;
  } catch {
    return -1;
  }
}

/** Synchronous; first call costs ~20-40 ms (benchmark), later calls are cached. */
export function detectQuality(): DetectResult {
  if (cached) return cached;
  try {
    const raw = globalThis.localStorage?.getItem(CACHE_KEY);
    if (raw) {
      const r = JSON.parse(raw) as DetectResult & { ua?: string };
      if (r && r.ua === navigator.userAgent) {
        cached = r;
        return r;
      }
    }
  } catch { /* ignore */ }
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency ?? 4;
  const mem = nav.deviceMemory ?? 4;
  const dpr = globalThis.devicePixelRatio || 1;
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  const res: DetectResult = { quality: 'low', webgl2: false, renderer: '', software: false, maxTexture: 0, benchMsPerMpx: -1, score: 0 };
  let gl: WebGL2RenderingContext | null = null;
  try {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    gl = c.getContext('webgl2', { antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: false }) as WebGL2RenderingContext | null;
  } catch { gl = null; }
  if (gl) {
    res.webgl2 = true;
    res.maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    res.renderer = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    res.software = /swiftshader|llvmpipe|software|basic render|softpipe/i.test(res.renderer);
    res.benchMsPerMpx = bench(gl);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  // score: higher is faster
  let score = 0;
  if (res.webgl2 && !res.software) {
    score += Math.min(3, cores / 3);
    score += Math.min(2, mem / 4);
    score += res.maxTexture >= 16384 ? 1.5 : res.maxTexture >= 8192 ? 0.8 : 0;
    if (/apple m\d|rtx|radeon rx|radeon pro|arc|geforce gtx 1[0-9]{3}|adreno \(tm\) (7[3-9]|8)\d\d|mali-g7[1-9]|immortalis/i.test(res.renderer)) score += 2;
    if (/intel.*(hd|uhd) graphics|mali-[4t]|adreno \(tm\) [3-5]\d\d|powervr|videocore/i.test(res.renderer)) score -= 1.5;
    if (res.benchMsPerMpx > 0) {
      // a desktop dGPU lands well under 0.05 ms/Mpx here, integrated ~0.1-0.3, old phones > 1
      const b = res.benchMsPerMpx;
      score += b < 0.04 ? 3 : b < 0.1 ? 2 : b < 0.3 ? 1 : b < 1 ? 0 : -2;
    }
    if (mobile) score -= 1;
    if (dpr >= 3 && mobile) score -= 0.5;
  }
  res.score = score;
  res.quality = !res.webgl2 || res.software ? 'low' : score >= 7 ? 'ultra' : score >= 4.5 ? 'high' : score >= 2 ? 'med' : 'low';
  if (mobile && res.quality === 'ultra') res.quality = 'high';
  cached = res;
  try { globalThis.localStorage?.setItem(CACHE_KEY, JSON.stringify({ ...res, ua: navigator.userAgent })); } catch { /* ignore */ }
  return res;
}
