/**
 * GLSL ES 3.00 sources for the WebGL2 renderer.
 *
 * Conventions: world units are tiles; u_view = (camX, camY, scaleX, scaleY)
 * maps world -> clip as (p - cam) * scale + u_shake. Every pass writes
 * premultiplied colour into an HDR (half-float when available) scene target
 * with blend (ONE, ONE_MINUS_SRC_ALPHA): alpha = 0 is purely additive light,
 * alpha > 0 is an occluding (dark matte) surface.
 */

const COMMON = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
`;

// --------------------------------------------------------------------------- shapes

/** Shape ids (must match the switch in SHAPE_FS). */
export const enum Shape {
  Box = 0, Circle = 1, Ring = 2, Tri = 3, Saw = 4, Diamond = 5, Glow = 6, Chevron = 7, Glyph = 8,
  Hex = 9, Dart = 10, Jet = 11, Drone = 12, Star = 13, Fang = 14, Cross = 15, HalfDisc = 16, Beam = 17, Grad = 18,
}

export const SHAPE_VS = COMMON + /* glsl */ `
layout(location=0) in vec2 a_pos;
layout(location=1) in vec2 a_half;
layout(location=2) in vec2 a_rs;
layout(location=3) in vec4 a_col;
layout(location=4) in vec4 a_par;
layout(location=5) in vec2 a_ext;
uniform vec4 u_view;
uniform vec2 u_shake;
out vec2 v_p;
out vec2 v_uv;
flat out vec2 v_half;
flat out float v_shape;
flat out vec4 v_col;
flat out vec4 v_par;
flat out vec2 v_ext;
void main() {
  vec2 c = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  float shape = a_rs.y;
  float margin = (shape == 8.0 || shape == 18.0) ? 0.0 : a_par.y * 3.0 + a_par.x + 0.05;
  vec2 ext = a_half + margin;
  vec2 lp = c * ext;
  float cs = cos(a_rs.x), sn = sin(a_rs.x);
  vec2 wp = a_pos + vec2(lp.x * cs - lp.y * sn, lp.x * sn + lp.y * cs);
  gl_Position = vec4((wp - u_view.xy) * u_view.zw + u_shake, 0.0, 1.0);
  v_p = lp;
  v_uv = c * 0.5 + 0.5;
  v_half = a_half;
  v_shape = shape;
  v_col = a_col;
  v_par = a_par;
  v_ext = a_ext;
}`;

export const SHAPE_FS = COMMON + /* glsl */ `
in vec2 v_p;
in vec2 v_uv;
flat in vec2 v_half;
flat in float v_shape;
flat in vec4 v_col;
flat in vec4 v_par;
flat in vec2 v_ext;
uniform float u_aa;      // one pixel in tiles
uniform sampler2D u_atlas;
out vec4 o;

float sdBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float sdTri(vec2 p, vec2 p0, vec2 p1, vec2 p2) {
  vec2 e0 = p1 - p0, e1 = p2 - p1, e2 = p0 - p2;
  vec2 v0 = p - p0, v1 = p - p1, v2 = p - p2;
  vec2 pq0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0.0, 1.0);
  vec2 pq1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0.0, 1.0);
  vec2 pq2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0.0, 1.0);
  float s = sign(e0.x * e2.y - e0.y * e2.x);
  vec2 d = min(min(vec2(dot(pq0, pq0), s * (v0.x * e0.y - v0.y * e0.x)),
                   vec2(dot(pq1, pq1), s * (v1.x * e1.y - v1.y * e1.x))),
                   vec2(dot(pq2, pq2), s * (v2.x * e2.y - v2.y * e2.x)));
  return -sqrt(d.x) * sign(d.y);
}
float sdRhombus(vec2 p, vec2 b) {
  p = abs(p);
  vec2 q = b - 2.0 * p;
  float h = clamp((q.x * b.x - q.y * b.y) / dot(b, b), -1.0, 1.0);
  float d = length(p - 0.5 * b * vec2(1.0 - h, 1.0 + h));
  return d * sign(p.x * b.y + p.y * b.x - b.x * b.y);
}
float sdHex(vec2 p, float r) {
  const vec3 k = vec3(-0.866025404, 0.5, 0.577350269);
  p = abs(p);
  p -= 2.0 * min(dot(k.xy, p), 0.0) * k.xy;
  p -= vec2(clamp(p.x, -k.z * r, k.z * r), r);
  return length(p) * sign(p.y);
}
float sdStar(vec2 p, float r, float rf) {
  const vec2 k1 = vec2(0.809016994375, -0.587785252292);
  const vec2 k2 = vec2(-k1.x, k1.y);
  p.x = abs(p.x);
  p -= 2.0 * max(dot(k1, p), 0.0) * k1;
  p -= 2.0 * max(dot(k2, p), 0.0) * k2;
  p.x = abs(p.x);
  p.y -= r;
  vec2 ba = rf * vec2(-k1.y, k1.x) - vec2(0, 1);
  float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, r);
  return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
}
float sdSeg(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}

void main() {
  vec2 p = v_p;
  vec2 h = v_half;
  int shape = int(v_shape + 0.5);
  float stroke = v_par.x, glowR = v_par.y, core = v_par.z, extra = v_par.w;
  float fillEm = v_ext.x;
  vec3 col = v_col.rgb;
  float A = v_col.a;
  float d = 1e3;
  if (shape == 8) {
    // glyph from the text atlas: par = uv rect
    vec2 uv = mix(v_par.xy, v_par.zw, vec2(v_uv.x, 1.0 - v_uv.y));
    vec4 t = texture(u_atlas, uv);
    // atlas: r = sharp glyph, g = soft halo
    float g = t.r, halo = t.g;
    vec3 c = col * (halo * 0.9) + mix(col, vec3(1.0), 0.55) * g * 1.6;
    float a = g * (1.0 - v_ext.y);
    o = vec4(c * A, a * A);
    return;
  }
  if (shape == 6) {
    // soft glow dot: half.x = radius
    float r = length(p) / max(h.x, 1e-4);
    float g = exp(-r * r * 3.0) + 0.25 * exp(-r * 1.6) * (1.0 - smoothstep(0.8, 1.6, r));
    o = vec4(col * g * A, 0.0);
    return;
  }
  if (shape == 17) {
    // beam: gaussian across y, soft ends along x; extra = white core strength
    float ty = p.y / max(h.y, 1e-4);
    float ends = 1.0 - smoothstep(h.x - glowR - 1e-3, h.x + 1e-3, abs(p.x));
    float g = exp(-ty * ty * 4.0) * ends;
    float coreW = exp(-ty * ty * 60.0) * ends * extra;
    o = vec4((col * g + vec3(coreW)) * A, 0.0);
    return;
  }
  if (shape == 18) {
    // vertical gradient rect (opaque-ish fills): col = colour, par.z/par.w = alpha top/bottom
    float a = mix(v_par.w, v_par.z, v_uv.y) * A;
    o = vec4(col * a, a);
    return;
  }
  if (shape == 0) d = sdBox(p, h, min(extra, min(h.x, h.y)));
  else if (shape == 1) d = length(p) - h.x;
  else if (shape == 2) d = abs(length(p) - h.x) - extra * 0.5;
  else if (shape == 3) d = sdTri(p, vec2(-h.x, -h.y), vec2(0.0, h.y), vec2(h.x, -h.y));
  else if (shape == 4) {
    float a = atan(p.y, p.x);
    float teeth = max(extra, 3.0);
    float f = fract(a / 6.2831853 * teeth);
    float rr = h.x * (0.8 + 0.2 * (1.0 - f));
    d = (length(p) - rr) * 0.85;
  }
  else if (shape == 5) d = sdRhombus(p, h);
  else if (shape == 7) {
    // chevron pointing +y; h = (half width, half height); extra = thickness
    vec2 q = vec2(abs(p.x), p.y);
    d = sdSeg(q, vec2(0.0, h.y), vec2(h.x, -h.y)) - extra;
  }
  else if (shape == 9) d = sdHex(p.yx, h.x * 0.866);
  else if (shape == 10) d = sdTri(p, vec2(h.x, 0.0), vec2(-h.x, h.y), vec2(-h.x, -h.y));
  else if (shape == 11) {
    float d1 = sdTri(p, vec2(h.x, 0.0), vec2(-h.x, h.y), vec2(-h.x * 0.35, 0.0));
    float d2 = sdTri(p, vec2(h.x, 0.0), vec2(-h.x * 0.35, 0.0), vec2(-h.x, -h.y));
    d = min(d1, d2);
  }
  else if (shape == 12) {
    vec2 q = p / h;
    float body = (length(q * vec2(1.0, 2.2) + vec2(0.0, 0.25)) - 1.0) * min(h.x, h.y * 0.45);
    float dome = length(p - vec2(0.0, h.y * 0.05)) - h.x * 0.45;
    d = min(body, max(dome, -p.y + h.y * 0.05));
  }
  else if (shape == 13) d = sdStar(p, h.x, 0.45);
  else if (shape == 14) {
    // fang: box with a saw-tooth crown and jaw
    float b = sdBox(p, h * 0.82, h.x * 0.1);
    float tx = fract(p.x / (h.x * 0.5) + 0.5);
    float tooth = abs(p.y) - h.y * 0.82 - h.y * 0.3 * (1.0 - abs(tx * 2.0 - 1.0));
    d = min(b, max(tooth, abs(p.x) - h.x * 0.8));
  }
  else if (shape == 15) {
    vec2 q = abs(p);
    float w = h.x * 0.28;
    d = min(sdBox(q, vec2(h.x, w), w * 0.5), sdBox(q, vec2(w, h.y), w * 0.5));
  }
  else if (shape == 16) d = max(length(p) - h.x, -p.y);

  float aa = u_aa;
  float fill = clamp(0.5 - d / aa, 0.0, 1.0);
  float rim = stroke > 0.0 ? clamp(0.5 - (abs(d + stroke * 0.5) - stroke * 0.5) / aa, 0.0, 1.0) : 0.0;
  float outside = max(d, 0.0);
  float glow = glowR > 0.0 ? (exp(-outside / glowR) * 0.75 + 0.25 / (1.0 + outside * outside / (glowR * glowR * 9.0))) * (1.0 - fill) * (1.0 - smoothstep(1.8, 3.0, outside / glowR)) : 0.0;
  // hot white rim centre for that neon tube look
  float hot = stroke > 0.0 ? clamp(1.0 - abs(d + stroke * 0.5) / (stroke * 0.5 + aa), 0.0, 1.0) : 0.0;
  vec3 em = col * (rim * 1.25 + glow * 0.7 + fill * fillEm) + vec3(hot * hot * 0.55 * rim);
  float a = fill * core;
  // dark matte core: a deep tint of the rim colour
  vec3 coreCol = col * 0.035;
  o = vec4((em + coreCol * a) * A, a * A);
}`;

// --------------------------------------------------------------------------- particles

export const PARTICLE_VS = COMMON + /* glsl */ `
layout(location=0) in vec4 a_p0;   // x0, y0, vx, vy
layout(location=1) in vec4 a_p1;   // birth, life, drag, gravity
layout(location=2) in vec4 a_p2;   // size0, size1, spin, shape
layout(location=3) in vec4 a_col;  // rgb (HDR), alpha
uniform vec4 u_view;
uniform vec2 u_shake;
uniform float u_time;
uniform float u_minBirth;
uniform vec4 u_clear;   // region ahead of the player kept clean (x0, y0, x1, y1)
uniform float u_clearK; // alpha multiplier inside it
uniform float u_gain;   // global intensity
uniform float u_sizeK;  // global size scale
out vec2 v_p;
flat out float v_shape;
out vec4 v_col;
out float v_k;
void main() {
  float age = u_time - a_p1.x;
  float life = a_p1.y;
  if (age < 0.0 || age > life || a_p1.x < u_minBirth) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float k = age / life;
  float drag = a_p1.z, g = a_p1.w;
  vec2 v0 = a_p0.zw;
  vec2 pos;
  vec2 vel;
  if (drag > 0.001) {
    float e = exp(-drag * age);
    float s = (1.0 - e) / drag;
    vec2 gv = vec2(0.0, -g / drag);
    pos = a_p0.xy + (v0 - gv) * s + gv * age;
    vel = (v0 - gv) * e + gv;
  } else {
    pos = a_p0.xy + v0 * age + vec2(0.0, -0.5 * g * age * age);
    vel = v0 + vec2(0.0, -g * age);
  }
  float shape = a_p2.w;
  float size = mix(a_p2.x, a_p2.y, k) * (a_p2.w == 3.0 ? 1.0 : u_sizeK);
  vec2 c = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vec2 ax, ay;
  vec2 hs = vec2(size);
  if (shape == 2.0) {
    // streak: aligned with velocity, length grows with speed
    float sp = length(vel);
    ax = sp > 1e-3 ? vel / sp : vec2(1.0, 0.0);
    ay = vec2(-ax.y, ax.x);
    hs = vec2(size + sp * 0.022, size * 0.35);
  } else {
    float r = a_p2.z * age + a_p0.x * 7.0;
    ax = vec2(cos(r), sin(r));
    ay = vec2(-ax.y, ax.x);
  }
  float pad = (shape == 0.0) ? 2.2 : 1.6;
  vec2 lp = c * hs * pad;
  vec2 wp = pos + ax * lp.x + ay * lp.y;
  gl_Position = vec4((wp - u_view.xy) * u_view.zw + u_shake, 0.0, 1.0);
  v_p = c * pad;
  v_shape = shape;
  float fadeIn = clamp(age * 30.0, 0.0, 1.0);
  float fade = (1.0 - k) * (1.0 - k * 0.5);
  vec4 col = a_col;
  col.rgb *= u_gain;
  col.a *= fade * fadeIn;
  // keep the gameplay region ahead of the player readable
  vec2 inZ = step(u_clear.xy, pos) * step(pos, u_clear.zw);
  col.a *= mix(1.0, u_clearK, inZ.x * inZ.y);
  v_col = col;
  v_k = k;
}`;

export const PARTICLE_FS = COMMON + /* glsl */ `
in vec2 v_p;
flat in float v_shape;
in vec4 v_col;
in float v_k;
out vec4 o;
void main() {
  float s = v_shape;
  float a;
  if (s == 0.0) {
    // glowing dot (hot centre)
    float r = length(v_p) / 2.2;
    a = exp(-r * r * 9.0) * 1.4 + exp(-r * 3.5) * 0.35;
    a *= 1.0 - smoothstep(0.7, 1.0, r);
  } else if (s == 1.0 || s == 5.0) {
    // square shard / pixel
    vec2 q = abs(v_p) / 1.6;
    float d = max(q.x, q.y);
    a = (1.0 - smoothstep(0.55, 0.66, d)) + 0.25 * (1.0 - smoothstep(0.6, 1.0, d));
  } else if (s == 2.0) {
    vec2 q = v_p / 1.6;
    float d = length(vec2(q.x, q.y * 1.0));
    a = (1.0 - smoothstep(0.35, 1.0, d)) * 1.2;
  } else if (s == 3.0) {
    // ring (shockwave)
    float r = length(v_p) / 1.6;
    float w = 0.06 + 0.1 * (1.0 - v_k);
    a = exp(-pow((r - 0.62) / w, 2.0)) * 1.3;
  } else if (s == 4.0) {
    // triangle shard
    vec2 q = v_p / 1.6;
    float d = max(abs(q.x) * 0.866 + q.y * 0.5, -q.y) - 0.3;
    a = 1.0 - smoothstep(0.0, 0.08, d);
  } else {
    // plus sparkle
    vec2 q = abs(v_p) / 1.6;
    a = exp(-q.x * 12.0) * exp(-q.y * 2.5) + exp(-q.y * 12.0) * exp(-q.x * 2.5);
  }
  a *= v_col.a;
  o = vec4(v_col.rgb * a, 0.0);
}`;

// --------------------------------------------------------------------------- ambient field particles (no CPU work)

export const FIELD_VS = COMMON + /* glsl */ `
uniform vec4 u_view;      // camX, camY, scaleX, scaleY
uniform vec2 u_viewSize;  // viewW, viewH (tiles)
uniform vec2 u_shake;
uniform float u_time;
uniform float u_kind;     // 0 dust 1 embers 2 rain 3 sparks 4 data 5 ash
uniform float u_beatEnv;
uniform float u_energy;
uniform vec3 u_colA;
uniform vec3 u_colB;
uniform vec4 u_clear;
uniform float u_speed;    // tiles per second of the runner
out vec2 v_p;
out vec4 v_col;
flat out float v_kind;
float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
void main() {
  float id = float(gl_InstanceID);
  float h1 = hash(id + 0.13), h2 = hash(id * 1.71 + 3.1), h3 = hash(id * 2.37 + 7.7), h4 = hash(id * 0.91 + 11.3);
  float depth = 0.25 + 0.75 * h3;  // 1 = near
  vec2 vs = u_viewSize * 1.2;
  float t = u_time;
  vec2 drift;
  float size;
  float kind = u_kind;
  if (kind == 2.0) { drift = vec2(-4.0 - 3.0 * depth, -22.0 - 10.0 * depth); size = 0.035 + 0.03 * depth; }
  else if (kind == 1.0) { drift = vec2(-1.0 + sin(t * 0.7 + id) * 0.6, 1.2 + 1.8 * h2); size = 0.05 + 0.06 * depth; }
  else if (kind == 5.0) { drift = vec2(-1.2 + sin(t * 0.9 + id) * 0.8, -1.0 - 0.8 * h2); size = 0.05 + 0.07 * depth; }
  else if (kind == 4.0) { drift = vec2(0.0, -2.5 - 4.0 * h2); size = 0.05 + 0.05 * depth; }
  else if (kind == 3.0) { drift = vec2(sin(t * 3.0 + id) * 0.8, cos(t * 2.3 + id) * 0.8); size = 0.03 + 0.05 * depth; }
  else { drift = vec2(-0.4 + sin(t * 0.3 + id) * 0.3, 0.3 * sin(t * 0.5 + id * 1.3)); size = 0.02 + 0.05 * depth; }
  // parallax: far particles follow the camera more (move less across screen)
  vec2 cam = u_view.xy;
  vec2 par = cam * (1.0 - depth * 0.85);
  vec2 base = vec2(h1, h2) * vs + drift * t + par;
  vec2 rel = mod(base - cam + vs * 0.5, vs) - vs * 0.5;
  vec2 pos = cam + rel;
  vec2 c = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vec2 hs = vec2(size);
  vec2 ax = vec2(1.0, 0.0);
  if (kind == 2.0) { ax = normalize(drift); hs = vec2(size * 9.0, size * 0.5); }
  if (kind == 4.0) { hs = vec2(size * 0.7, size * 1.6); }
  vec2 ay = vec2(-ax.y, ax.x);
  vec2 lp = c * hs * 2.0;
  vec2 wp = pos + ax * lp.x + ay * lp.y;
  gl_Position = vec4((wp - u_view.xy) * u_view.zw + u_shake, 0.0, 1.0);
  v_p = c * 2.0;
  v_kind = kind;
  float tw = 0.55 + 0.45 * sin(t * (2.0 + 5.0 * h4) + id);
  if (kind == 3.0) tw = pow(max(0.0, sin(t * (3.0 + 9.0 * h4) + id * 3.0)), 12.0) * 1.5;
  if (kind == 4.0) tw = step(0.5, fract(t * 0.7 * (0.5 + h4) + h1)) * (0.6 + 0.4 * h2);
  vec3 col = mix(u_colA, u_colB, step(0.6, h4));
  float a = (0.03 + 0.16 * depth * depth) * tw * (0.55 + 0.45 * u_energy) * (1.0 + 0.8 * u_beatEnv * depth);
  if (kind == 2.0) a *= 0.55;
  vec2 inZ = step(u_clear.xy, pos) * step(pos, u_clear.zw);
  a *= mix(1.0, 0.25, inZ.x * inZ.y);
  v_col = vec4(col, a);
}`;

export const FIELD_FS = COMMON + /* glsl */ `
in vec2 v_p;
in vec4 v_col;
flat in float v_kind;
out vec4 o;
void main() {
  float a;
  if (v_kind == 2.0) {
    vec2 q = abs(v_p) / 2.0;
    a = (1.0 - smoothstep(0.2, 1.0, q.x)) * exp(-q.y * q.y * 6.0);
  } else if (v_kind == 4.0) {
    vec2 q = abs(v_p) / 2.0;
    a = 1.0 - smoothstep(0.45, 0.55, max(q.x, q.y));
  } else {
    float r = length(v_p) / 2.0;
    a = exp(-r * r * 10.0) + 0.3 * exp(-r * 4.0);
    a *= 1.0 - smoothstep(0.7, 1.0, r);
  }
  o = vec4(v_col.rgb * a * v_col.a, 0.0);
}`;

// --------------------------------------------------------------------------- background show

export const FULLSCREEN_VS = COMMON + /* glsl */ `
out vec2 v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export const BG_FS = COMMON + /* glsl */ `
in vec2 v_uv;
uniform vec2 u_res;
uniform vec4 u_view;      // camX, camY, scaleX, scaleY
uniform vec2 u_shake;
uniform float u_pxPerTile;
uniform float u_time;
uniform float u_beat;
uniform float u_beatEnv;
uniform float u_barEnv;
uniform float u_barPhase;
uniform float u_energy;
uniform float u_hype;     // 0..1 (1 in overdrive)
uniform float u_drop;     // 0..1 drop/overdrive transformation
uniform float u_sun;      // 0 stripes 1 ring 2 eclipse 3 core
uniform float u_skyline;  // density
uniform float u_lasers;   // beam count per side
uniform float u_layers;   // 0..3 detail
uniform float u_eq[24];
uniform vec3 u_skyTop;
uniform vec3 u_skyBottom;
uniform vec3 u_horizon;
uniform vec3 u_accent;
uniform vec3 u_accent2;
uniform vec3 u_ground;
uniform float u_strobe;   // laser strobe envelope (rate limited on the CPU)
uniform vec3 u_lane;      // gameplay band (uv y0, y1) and how much to dim the background behind it
out vec4 o;

float hash11(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

// one skyline layer: returns (coverage, window light, roof glow)
vec3 skyline(vec2 u, float off, float dens, float hmax, float seed) {
  float bx = (u.x + off) * dens;
  float id = floor(bx);
  float f = fract(bx);
  float r1 = hash11(id * 1.31 + seed);
  float r2 = hash11(id * 2.17 + seed * 3.0);
  float h = hmax * (0.25 + 0.75 * r1 * r1);
  float w = 0.55 + 0.4 * r2;
  float inX = step(f, w);
  float cov = inX * step(u.y, h);
  // stepped tops on some towers
  float stepTop = step(0.7, r2) * step(w * 0.5, f) * step(h, u.y) * step(u.y, h + hmax * 0.12) * inX;
  cov = max(cov, stepTop);
  // windows
  vec2 cell = vec2(f / w * (3.0 + floor(r1 * 4.0)), u.y * dens * 9.0);
  vec2 ci = floor(cell);
  vec2 cf = fract(cell);
  float lit = step(0.8 - 0.08 * u_energy, hash21(ci + id * 7.0 + seed));
  float flick = step(0.5, fract(hash21(ci * 1.7 + id) + u_beat * 0.25 * step(0.92, hash21(ci + 3.3))));
  float win = lit * flick * step(0.25, cf.x) * step(cf.x, 0.75) * step(0.3, cf.y) * step(cf.y, 0.7) * cov * step(u.y, h - 0.01);
  // neon roof edge
  float roof = inX * exp(-abs(u.y - h) * 260.0 / max(1.0, dens * 0.1)) * step(0.45, r2);
  // antenna blink
  float ant = step(0.75, r1) * exp(-length(vec2((f - w * 0.5) * 90.0 / dens, (u.y - h - hmax * 0.1) * 200.0))) * step(0.5, fract(u_time * 0.8 + r2));
  return vec3(cov, win, roof + ant * 2.0);
}

void main() {
  vec2 frag = v_uv * u_res;
  // world coordinates of this pixel
  vec2 ndc = v_uv * 2.0 - 1.0 - u_shake;
  vec2 world = u_view.xy + ndc / u_view.zw;
  float floorPx = ((0.0 - u_view.y) * u_view.w + u_shake.y + 1.0) * 0.5 * u_res.y;
  float S = min(u_res.x, u_res.y);
  // sky-space coordinates: origin on the horizon at the sun, unit = min screen side
  float sunX = u_res.x * 0.62;
  vec2 u = vec2(frag.x - sunX, frag.y - floorPx) / S;
  vec3 col;
  float drop = u_drop;
  if (frag.y >= floorPx) {
    // ---- sky
    float sy = clamp(u.y / max(0.2, (u_res.y - floorPx) / S), 0.0, 1.0);
    col = mix(u_skyBottom, u_skyTop, pow(sy, 0.6)) * (0.55 - 0.2 * sy);
    // horizon haze
    col += u_horizon * exp(-u.y * 9.0) * (0.12 + 0.12 * u_energy + 0.1 * u_beatEnv);
    // stars
    if (u_layers > 0.5) {
      vec2 sc = floor(frag / 3.0);
      float st = step(0.996, hash21(sc)) * sy;
      col += vec3(st) * (0.4 + 0.6 * sin(u_time * 3.0 + hash21(sc + 1.0) * 30.0)) * 0.8;
    }
    // sun / speaker
    float R = 0.34 + 0.05 * drop + 0.015 * u_barEnv;
    float r = length(u);
    if (u_sun < 0.5) {
      float disc = 1.0 - smoothstep(R - 0.004, R + 0.004, r);
      float gy = clamp(u.y / R, 0.0, 1.0);
      float band = fract(u.y * 22.0 + u_time * 0.4);
      float gap = step(band, 0.55 * (1.0 - gy) * (1.0 - gy)) * step(u.y, R * 0.65);
      vec3 sunc = mix(u_horizon, u_accent2, gy) * 1.15;
      col = mix(col, sunc, disc * (1.0 - gap));
      col += u_horizon * exp(-max(r - R, 0.0) * 12.0) * 0.25 * (1.0 + u_beatEnv * 0.5);
    } else if (u_sun < 1.5) {
      float rings = 0.0;
      for (int i = 0; i < 5; i++) {
        float k = fract(float(i) / 5.0 + u_beat * 0.25);
        float rr = R * (0.3 + k * 2.2);
        rings += exp(-pow((r - rr) * 90.0, 2.0)) * (1.0 - k);
      }
      col += mix(u_accent, u_horizon, 0.5) * rings * (0.6 + 0.8 * u_energy);
      col += u_horizon * exp(-r * 5.0) * (0.6 + 0.6 * u_beatEnv);
      col += vec3(1.0) * exp(-r * 30.0) * 0.6;
    } else if (u_sun < 2.5) {
      float disc = 1.0 - smoothstep(R - 0.004, R + 0.004, r);
      float corona = exp(-max(r - R, 0.0) * 14.0) * (1.0 - disc);
      col = mix(col, u_skyTop * 0.3, disc);
      col += u_horizon * corona * (1.2 + 1.0 * u_beatEnv);
      col += u_horizon * exp(-pow((r - R) * 160.0, 2.0)) * 1.5;
    } else {
      float a = atan(u.y, u.x);
      float rays = pow(abs(sin(a * 9.0 + u_time * 0.6)), 18.0) * exp(-r * 2.5);
      col += u_accent2 * rays * (0.5 + 0.8 * u_energy);
      col += mix(u_horizon, vec3(1.0), exp(-r * 18.0)) * exp(-r * 6.0) * (0.9 + 0.8 * u_beatEnv);
    }
    // shockwave rings on the bar
    float wave = fract(u_barPhase);
    col += u_accent2 * exp(-pow((r - wave * 1.6) * 30.0, 2.0)) * (1.0 - wave) * 0.35 * u_energy;
    // laser fans from two emitters on the horizon
    if (u_lasers > 0.5) {
      float beams = 0.0;
      float beams2 = 0.0;
      float n = u_lasers;
      for (int side = 0; side < 2; side++) {
        float sx = side == 0 ? -0.55 : 0.75;
        vec2 o2 = vec2(sx * u_res.x / S, 0.0);
        vec2 q = u - o2;
        float qa = atan(q.x, q.y); // 0 = straight up
        float ql = length(q);
        for (int i = 0; i < 14; i++) {
          if (float(i) >= n) break;
          float fi = float(i) / max(1.0, n - 1.0);
          float sweep = sin((u_beat * 0.125 + fi * 0.5 + float(side) * 0.37) * 6.2831) * (0.9 + 0.3 * drop);
          float ang = (fi - 0.5) * (1.6 + drop * 0.8) + sweep * 0.5;
          float da = abs(qa - ang) * ql;
          float b = exp(-da * da * 40000.0) * 1.2 + exp(-da * 90.0) * 0.05;
          b *= smoothstep(0.12, 0.7, ql) * exp(-ql * 0.25);
          if (side == 0) beams += b; else beams2 += b;
        }
      }
      float li = 0.38 * (0.15 + 0.85 * clamp((u_energy - 0.3) * 1.6, 0.0, 1.0) + u_hype * 0.6) * (0.65 + 0.35 * u_beatEnv) * (1.0 + u_strobe * 1.5);
      col += (u_accent * beams + u_accent2 * beams2) * li;
    }
    // equalizer bars standing on the horizon
    if (u_layers > 1.5) {
      float ex = frag.x / u_res.x * 24.0;
      float ei = floor(ex);
      float ef = fract(ex);
      float lvl = 0.0;
      for (int i = 0; i < 24; i++) if (float(i) == ei) lvl = u_eq[i];
      float eh = lvl * (0.18 + 0.12 * drop);
      float seg = step(0.3, fract(u.y * 90.0));
      float bar = step(0.12, ef) * step(ef, 0.88) * step(u.y, eh) * seg;
      vec3 ec = mix(u_accent, u_accent2, clamp(u.y / 0.3, 0.0, 1.0));
      col += ec * bar * (0.35 + 0.4 * u_energy);
      col += ec * step(0.12, ef) * step(ef, 0.88) * exp(-abs(u.y - eh) * 250.0) * 0.8 * step(0.01, eh);
    }
    // skyline layers (far -> near)
    float camPx = u_view.x * u_pxPerTile / S;
    float sk = u_skyline;
    if (u_layers > 0.5) {
      vec3 far = skyline(u, camPx * 0.08, 6.0, 0.42 * sk + 0.08, 1.0);
      vec3 farC = mix(u_skyBottom, u_horizon, 0.15) * 0.55;
      col = mix(col, farC, far.x * 0.85);
      col += u_accent2 * far.y * 0.18 + u_horizon * far.z * 0.4;
    }
    {
      vec3 mid = skyline(u, camPx * 0.18 + 3.7, 4.0, 0.3 * sk + 0.06, 5.0);
      vec3 midC = u_skyBottom * 0.22 + u_ground * 0.5;
      col = mix(col, midC, mid.x);
      col += mix(u_accent, u_accent2, 0.5) * mid.y * 0.4 + u_accent * mid.z * 0.7;
    }
    if (u_layers > 2.5) {
      vec3 nr = skyline(u, camPx * 0.32 + 9.1, 2.6, 0.16 * sk + 0.04, 9.0);
      col = mix(col, u_ground * 0.6, nr.x);
      col += u_accent2 * nr.y * 0.5 + u_accent2 * nr.z * 0.9;
    }
    // drop: colour-inverted accent stripes sweeping across the sky
    if (drop > 0.01) {
      float stripe = step(0.92, fract(u.x * 3.0 - u.y * 1.5 + u_beat * 0.5));
      col = mix(col, vec3(1.0) - col * 0.8, stripe * drop * 0.18 * u_beatEnv);
    }
  } else {
    // ---- floor: perspective grid below the gameplay line
    float depthPx = max(u_res.y * 0.05, floorPx);
    float s = (floorPx - frag.y) / depthPx;        // 0 at the floor line, 1 at the bottom
    float vx = sunX;
    float k = 1.0 + s * 2.4;
    float wx = u_view.x + ((frag.x - vx) / k + vx - u_res.x * 0.5) / u_pxPerTile;
    float gx = wx * 0.5;
    float lx = abs(fract(gx + 0.5) - 0.5);
    float fw = fwidth(gx);
    float vline = 1.0 - smoothstep(0.0, fw * 1.5 + 0.01, lx);
    float rowsN = 8.0;
    float rowf = rowsN * pow(s, 1.0 / 1.6);
    float ly = abs(fract(rowf + 0.5) - 0.5);
    float fwr = fwidth(rowf);
    float hline = 1.0 - smoothstep(0.0, fwr * 1.5 + 0.01, ly);
    float fade = 1.0 - s * 0.45;
    float pulse = 0.35 + 0.65 * u_beatEnv * (0.4 + 0.6 * u_energy);
    col = u_ground * (1.0 + 0.6 * (1.0 - s));
    vec3 gc = u_accent;
    col += gc * max(vline, hline) * (0.25 + 0.55 * pulse) * fade;
    // kick wave travelling toward the viewer
    float kw = fract(u_beat);
    col += gc * exp(-pow((s - kw * kw) * 18.0, 2.0)) * 0.35 * (1.0 - kw) * u_energy;
    // sun reflection streak
    float refl = exp(-abs(frag.x - vx) / (S * (0.08 + 0.1 * s))) * (1.0 - s) * 0.35;
    col += u_horizon * refl * (0.6 + 0.4 * u_beatEnv);
    // floor glow just under the line
    col += u_accent * exp(-s * 18.0) * (0.25 + 0.3 * u_beatEnv);
  }
  // readability: the background (sun, lasers, skyline) sits dimmer behind the play lane
  float lane = smoothstep(u_lane.x - 0.08, u_lane.x, v_uv.y) * (1.0 - smoothstep(u_lane.y, u_lane.y + 0.1, v_uv.y));
  col *= 1.0 - u_lane.z * lane;
  o = vec4(col, 1.0);
}`;

// --------------------------------------------------------------------------- post

export const BLOOM_PRE_FS = COMMON + /* glsl */ `
in vec2 v_uv;
uniform sampler2D u_src;
uniform vec2 u_texel;
uniform float u_threshold;
out vec4 o;
void main() {
  vec3 c = texture(u_src, v_uv + u_texel * vec2(-0.5, -0.5)).rgb
         + texture(u_src, v_uv + u_texel * vec2(0.5, -0.5)).rgb
         + texture(u_src, v_uv + u_texel * vec2(-0.5, 0.5)).rgb
         + texture(u_src, v_uv + u_texel * vec2(0.5, 0.5)).rgb;
  c *= 0.25;
  float br = max(c.r, max(c.g, c.b));
  float knee = u_threshold * 0.6;
  float soft = clamp(br - u_threshold + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 1e-4);
  float w = max(soft, br - u_threshold) / max(br, 1e-4);
  o = vec4(min(c * w, vec3(32.0)), 1.0);
}`;

/** Dual-filter (Kawase) downsample. */
export const BLOOM_DOWN_FS = COMMON + /* glsl */ `
in vec2 v_uv;
uniform sampler2D u_src;
uniform vec2 u_texel;
out vec4 o;
void main() {
  vec3 c = texture(u_src, v_uv).rgb * 4.0;
  c += texture(u_src, v_uv + u_texel * vec2(-1.0, -1.0)).rgb;
  c += texture(u_src, v_uv + u_texel * vec2(1.0, -1.0)).rgb;
  c += texture(u_src, v_uv + u_texel * vec2(-1.0, 1.0)).rgb;
  c += texture(u_src, v_uv + u_texel * vec2(1.0, 1.0)).rgb;
  o = vec4(c * 0.125, 1.0);
}`;

/** Dual-filter upsample (tent), blended additively into the next larger level. */
export const BLOOM_UP_FS = COMMON + /* glsl */ `
in vec2 v_uv;
uniform sampler2D u_src;
uniform vec2 u_texel;
uniform float u_weight;
out vec4 o;
void main() {
  vec3 c = texture(u_src, v_uv + u_texel * vec2(-2.0, 0.0)).rgb;
  c += texture(u_src, v_uv + u_texel * vec2(2.0, 0.0)).rgb;
  c += texture(u_src, v_uv + u_texel * vec2(0.0, -2.0)).rgb;
  c += texture(u_src, v_uv + u_texel * vec2(0.0, 2.0)).rgb;
  c += texture(u_src, v_uv + u_texel * vec2(-1.0, -1.0)).rgb * 2.0;
  c += texture(u_src, v_uv + u_texel * vec2(1.0, -1.0)).rgb * 2.0;
  c += texture(u_src, v_uv + u_texel * vec2(-1.0, 1.0)).rgb * 2.0;
  c += texture(u_src, v_uv + u_texel * vec2(1.0, 1.0)).rgb * 2.0;
  o = vec4(c / 12.0 * u_weight, 1.0);
}`;

export const COMPOSITE_FS = COMMON + /* glsl */ `
in vec2 v_uv;
uniform sampler2D u_scene;
uniform sampler2D u_bloom;
uniform float u_bloomK;
uniform float u_useBloom;
uniform vec2 u_res;        // output pixels
uniform vec2 u_focus;      // radial effects centre (uv)
uniform float u_chroma;    // pixels of RGB split at the edges
uniform float u_blur;      // radial speed blur 0..1
uniform float u_vignette;
uniform float u_scan;      // scanline strength
uniform vec3 u_flash;      // additive flash colour (already scaled)
uniform float u_invert;    // colour inversion accent 0..1
uniform float u_desat;     // death desaturation 0..1
uniform float u_exposure;
uniform float u_time;
uniform float u_lines;     // speed-line overlay strength
uniform vec4 u_band;       // gameplay band (uv y0, y1), bloom scale and FX scale inside it
out vec4 o;

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

float bandK;

vec3 sceneAt(vec2 uv) {
  vec3 c = texture(u_scene, uv).rgb;
  if (u_useBloom > 0.5) c += texture(u_bloom, uv).rgb * u_bloomK * mix(1.0, u_band.z, bandK);
  return c;
}

void main() {
  vec2 uv = v_uv;
  // inside the gameplay band: less bloom wash, no chroma split / radial smear, softer flashes
  bandK = smoothstep(u_band.x - 0.06, u_band.x, uv.y) * (1.0 - smoothstep(u_band.y, u_band.y + 0.06, uv.y));
  float fxIn = mix(1.0, u_band.w, bandK);
  vec2 d = (uv - u_focus) * fxIn;
  float r = length(d * vec2(u_res.x / u_res.y, 1.0));
  vec3 c;
  if (u_chroma > 0.01) {
    vec2 off = d * (u_chroma / max(u_res.x, u_res.y)) * 2.0 * (0.3 + r);
    c.r = sceneAt(uv + off).r;
    c.g = sceneAt(uv).g;
    c.b = sceneAt(uv - off).b;
  } else {
    c = sceneAt(uv);
  }
  if (u_blur > 0.01) {
    vec3 acc = c;
    float wsum = 1.0;
    float aspect = u_res.x / u_res.y;
    for (int i = 1; i < 6; i++) {
      float t = float(i) / 6.0;
      vec2 su = uv - d * t * 0.045 * u_blur * smoothstep(0.1, 0.6, r);
      // never smear the player / its halo outward into a light cone: samples near the focus do not count
      float rs = length((su - u_focus) * vec2(aspect, 1.0));
      float w = (1.0 - t) * smoothstep(0.1, 0.22, rs);
      acc += sceneAt(su) * w;
      wsum += w;
    }
    c = acc / wsum;
  }
  // speed lines: thin radial streaks rushing past the focus
  if (u_lines > 0.01) {
    float a = atan(d.y, d.x * u_res.x / u_res.y);
    float ln = hash21(vec2(floor(a * 90.0), 0.0));
    float run = fract(ln * 7.0 - u_time * (2.0 + ln * 3.0));
    float streak = step(0.965, ln) * smoothstep(0.45, 1.0, r) * smoothstep(0.0, 0.4, run) * (1.0 - run);
    c += vec3(streak) * u_lines * 1.4;
  }
  c *= u_exposure;
  vec3 m = aces(c);
  // gentle saturation keep for neon
  float l = dot(m, vec3(0.2126, 0.7152, 0.0722));
  m = mix(vec3(l), m, 1.12 - u_desat * 0.75);
  m += u_flash * fxIn;
  m = mix(m, vec3(1.0) - m, u_invert * fxIn);
  // scanlines + vignette + grain
  float sl = 0.5 + 0.5 * sin(gl_FragCoord.y * 3.14159);
  m *= 1.0 - u_scan * sl;
  m *= 1.0 - u_vignette * smoothstep(0.35, 1.05, length((v_uv - 0.5) * vec2(1.25, 1.0)) * 1.25);
  m += (hash21(gl_FragCoord.xy + fract(u_time) * 100.0) - 0.5) * 0.018;
  o = vec4(clamp(m, 0.0, 1.0), 1.0);
}`;

/** Copy for the no-post path (low GL tier). */
export const COPY_FS = COMMON + /* glsl */ `
in vec2 v_uv;
uniform sampler2D u_src;
out vec4 o;
void main() { o = vec4(texture(u_src, v_uv).rgb, 1.0); }`;
