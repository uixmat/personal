// Ashima simplex noise (MIT), trimmed to the 3D variant.
const NOISE = /* glsl */ `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 10.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
    i.z + vec4(0.0, i1.z, i2.z, 1.0)) +
    i.y + vec4(0.0, i1.y, i2.y, 1.0)) +
    i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.5 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 105.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
`;

/**
 * Every particle lives between two targets (from → to) in a 3D space measured
 * in CSS px, z toward the viewer. `uMorph` walks it across with a per-particle
 * delay; `uScatter` hands it to the wind: a gust first, then a slow, curling
 * drift that keeps decelerating, like ash. Depth gives parallax and a
 * thin-lens circle of confusion, so anything off the focal plane turns to
 * bokeh.
 */
export const pointsVertex = /* glsl */ `
attribute vec3 aFrom;
attribute vec3 aTo;
attribute vec2 aAlpha;
attribute vec2 aDrift;
attribute vec4 aSeed;
attribute vec4 aColorFrom;
attribute vec4 aColorTo;

uniform float uTime;
uniform float uMorph;
uniform float uScatter;
uniform float uPixelRatio;
uniform float uPointScale;
uniform float uRepel;
uniform float uLight;
uniform float uLightRadius;
uniform float uAudio;
uniform float uFocus;
uniform float uAperture;
uniform float uDepth;
uniform float uFall;
uniform float uDolly;
uniform vec2 uCam;
uniform vec2 uMouse;
uniform vec2 uResolution;
uniform vec2 uWind;

varying float vAlpha;
varying float vTint;
varying float vBokeh;
varying float vFlare;
varying vec4 vColor;

${NOISE}

float easeInOut(float t) {
  return t < 0.5 ? 4.0 * t * t * t : 1.0 - pow(-2.0 * t + 2.0, 3.0) / 2.0;
}

vec2 curl(vec2 q, float t) {
  float e = 0.12;
  float a = snoise(vec3(q + vec2(0.0, e), t));
  float b = snoise(vec3(q - vec2(0.0, e), t));
  float c = snoise(vec3(q + vec2(e, 0.0), t));
  float d = snoise(vec3(q - vec2(e, 0.0), t));
  return vec2(a - b, -(c - d)) / (2.0 * e);
}

void main() {
  float m = easeInOut(clamp(uMorph * 1.6 - aSeed.x * 0.6, 0.0, 1.0));
  vec3 p = mix(aFrom, aTo, m);
  vColor = mix(aColorFrom, aColorTo, m);

  // Atmosphere particles fall slowly and sway, like ash or snow.
  float drift = mix(aDrift.x, aDrift.y, m);
  if (drift > 0.0) {
    float span = uResolution.y * 1.3;
    float fall = uTime * uFall * (0.35 + aSeed.w) * (1.0 + max(p.z, 0.0) / 300.0);
    float y = mod(p.y + span * 0.5 - fall, span) - span * 0.5;
    p.y = mix(p.y, y, drift);
    p.x += sin(uTime * (0.15 + aSeed.y * 0.2) + aSeed.x * 30.0) * 22.0 * drift;
  }

  // The wind. Ordered left to right so words leave the way they were read.
  float sweep = clamp(p.x / uResolution.x + 0.5, 0.0, 1.0);
  float order = sweep * 0.65 + aSeed.y * 0.35;
  float s = clamp(uScatter * 1.8 - order * 0.8, 0.0, 1.0);
  float g = 1.0 - pow(1.0 - s, 2.8);
  vec2 q = p.xy * 0.0017;
  float tt = uTime * 0.045 + aSeed.x * 0.35;
  float reach = 0.3 + aSeed.z * 0.9 + aSeed.w * 0.6;
  vec2 flow = uWind * (0.45 + aSeed.w * 0.9) + curl(q, tt) * 150.0;
  flow += vec2(
    snoise(vec3(q * 4.0, tt + 3.0)),
    snoise(vec3(q * 4.0 + 9.0, tt + 5.0))
  ) * 70.0 * g;
  p.xy += flow * g * reach;
  p.z += (snoise(vec3(q * 2.0 + 17.0, tt)) * 520.0 - 160.0) * g * reach;

  // Barely-there life, a little more when the music swells.
  p.xy += vec2(
    snoise(vec3(p.xy * 0.004, uTime * 0.1 + aSeed.x * 4.0)),
    snoise(vec3(p.xy * 0.004 + 31.7, uTime * 0.1 + aSeed.y * 4.0))
  ) * (0.8 + uAudio * 3.0);

  // Dolly: the camera travels forward; atmosphere wraps into an endless tunnel.
  p.z += uDolly;
  if (drift > 0.0) {
    float zw = mod(p.z + 1800.0, 2400.0) - 1800.0;
    p.z = mix(p.z, zw, drift);
  }
  // Solid things the camera has passed clear out quickly, so the beat in
  // front is never crowded by the one behind; the atmosphere lingers longer.
  float behind = mix(
    smoothstep(620.0, 1000.0, p.z),
    smoothstep(uDepth * 0.55, uDepth * 0.8, p.z),
    drift
  );

  // Perspective about the focal plane (z = 0 is 1:1 with the page).
  float k = uDepth / max(uDepth - p.z, 40.0);
  vec2 screen = p.xy * k + uCam * (1.0 - k);

  vec2 dm = screen - uMouse;
  float d = length(dm);
  float push = uRepel * smoothstep(140.0, 0.0, d) * clamp(k, 0.0, 1.5);
  screen += (dm / max(d, 0.001)) * push * 38.0;

  gl_Position = projectionMatrix * vec4(screen, 0.0, 1.0);

  // Depth of field.
  float coc = min(abs(p.z - uFocus) * uAperture, 26.0);
  float base = (0.8 + aSeed.z * 1.5) * uPointScale * clamp(k, 0.4, 2.5);
  float size = base + coc;
  vBokeh = clamp(coc / 5.0, 0.0, 1.0);

  float alpha = mix(aAlpha.x, aAlpha.y, m);
  alpha *= clamp(pow(base / size, 1.5) * 1.7, 0.0, 1.0);
  alpha *= 1.0 - behind;
  // Depth fog: solid things far down the tunnel stay hidden until approached.
  alpha *= mix(smoothstep(-950.0, -420.0, p.z), 1.0, drift);
  vFlare = step(0.92, aSeed.w) * step(0.6, aSeed.z) * (1.0 - vBokeh) * drift;
  alpha *= 0.78 + 0.22 * sin(uTime * (0.6 + aSeed.w * 2.0) + aSeed.x * 40.0);
  float lamp = smoothstep(uLightRadius, uLightRadius * 0.1, d);
  alpha *= mix(1.0, 0.3 + lamp * 1.3, uLight);
  vAlpha = alpha;
  vTint = aSeed.y;

  gl_PointSize = size * uPixelRatio * (1.0 + vFlare * 5.0);
  // Invisible particles (fogged, faded, behind the camera) are never
  // rasterised: a zero-size point off screen costs the GPU nothing.
  if (alpha < 0.003) {
    gl_PointSize = 0.0;
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
}
`;

export const pointsFragment = /* glsl */ `
varying float vAlpha;
varying float vTint;
varying float vBokeh;
varying float vFlare;
varying vec4 vColor;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c);
  float soft = smoothstep(0.5, 0.05, r);
  float disc = smoothstep(0.5, 0.43, r) * (0.72 + 0.28 * smoothstep(0.22, 0.46, r));
  float a = mix(soft, disc, vBokeh);
  // A few bright motes catch the lens: a small core and four thin spikes.
  // Only the rare flare particles pay for the core and spikes.
  if (vFlare > 0.001) {
    float core = exp(-r * r * 260.0);
    float spikes = (exp(-abs(c.x) * 90.0) + exp(-abs(c.y) * 90.0)) * smoothstep(0.5, 0.0, r) * 0.45;
    a = mix(a, core + spikes, vFlare);
  }
  a *= vAlpha;
  if (a < 0.002) discard;
  vec3 snow = vec3(0.93, 0.95, 1.0);
  vec3 cold = vec3(0.62, 0.66, 1.0);
  vec3 color = mix(snow, cold, smoothstep(0.55, 1.0, vTint) + vBokeh * 0.25);
  // Particles that carry their own colour (the portrait) use it instead.
  color = mix(color, vColor.rgb, vColor.a);
  gl_FragColor = vec4(color * a, a);
}
`;

export const postVertex = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/**
 * Separable gaussian at quarter resolution, for bloom. The second pass also
 * computes the drifting haze into alpha: it's a slow, soft field, so doing
 * its noise here at 1/16 of the pixels looks the same and costs far less
 * than doing it per screen pixel in the post pass.
 */
export const blurFragment = /* glsl */ `
uniform sampler2D uInput;
uniform vec2 uStep;
uniform float uThreshold;
uniform float uHazePass;
uniform float uTime;
uniform float uAspect;
varying vec2 vUv;

${NOISE}

vec3 tap(vec2 uv) {
  return max(texture2D(uInput, uv).rgb - uThreshold, 0.0);
}
void main() {
  vec3 c = tap(vUv) * 0.2270;
  c += tap(vUv + uStep * 1.3846) * 0.3162;
  c += tap(vUv - uStep * 1.3846) * 0.3162;
  c += tap(vUv + uStep * 3.2308) * 0.0703;
  c += tap(vUv - uStep * 3.2308) * 0.0703;
  float h = 0.0;
  if (uHazePass > 0.5) {
    vec2 hq = vec2(vUv.x * uAspect, vUv.y) * 1.2;
    float t = uTime * 0.012;
    h = snoise(vec3(hq, t)) * 0.6 + snoise(vec3(hq * 2.3 + 7.0, t * 1.7)) * 0.3
      + snoise(vec3(hq * 5.1 + 3.0, t * 2.3)) * 0.1;
    h = smoothstep(-0.2, 1.0, h);
  }
  gl_FragColor = vec4(c, h);
}
`;

/**
 * The lens and the receiver: bloom, drifting haze, radial chromatic
 * aberration, vignette, grain and scanlines; tearing only during `uGlitch`.
 */
export const postFragment = /* glsl */ `
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uTime;
uniform float uGlitch;
uniform float uGrain;
uniform float uBloomStrength;
uniform float uHaze;
uniform float uAudio;
uniform vec2 uResolution;
varying vec2 vUv;


float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  vec2 uv = vUv;
  float frame = floor(uTime * 24.0);

  float band = floor(uv.y * 48.0);
  float tear = step(1.0 - uGlitch * 0.45, hash(vec2(band, frame)));
  float fine = floor(uv.y * uResolution.y / 3.0);
  float jitter = step(0.985, hash(vec2(fine, frame + 7.0))) * uGlitch;
  uv.x += (hash(vec2(band, frame + 1.0)) - 0.5) * 0.08 * tear * uGlitch;
  uv.x += (hash(vec2(fine, frame)) - 0.5) * 0.02 * jitter;

  vec2 dir = uv - 0.5;
  float ca = 0.0035 + uGlitch * 0.012;
  vec3 col;
  col.r = texture2D(uScene, uv - dir * ca).r;
  col.g = texture2D(uScene, uv).g;
  col.b = texture2D(uScene, uv + dir * ca).b;

  vec3 bloom = texture2D(uBloom, uv).rgb;
  col += bloom * uBloomStrength;

  // Haze, computed at quarter resolution in the blur pass (alpha).
  float h = texture2D(uBloom, vUv).a;
  vec3 haze = mix(vec3(0.03, 0.035, 0.07), vec3(0.07, 0.06, 0.11), h);
  col += haze * h * uHaze * (1.0 + uAudio * 0.8);

  float lum = dot(col, vec3(0.333));
  col += vec3(0.022, 0.023, 0.03);
  col += tear * uGlitch * 0.04 * hash(vec2(frame, band + 3.0));

  float grain = hash(vUv * uResolution + frame) - 0.5;
  col += grain * (uGrain + uGlitch * 0.08) * (0.6 + lum);

  float scan = sin(vUv.y * uResolution.y * 1.5708) * 0.5 + 0.5;
  col *= 1.0 - scan * 0.035;

  vec2 v = vUv - 0.5;
  col *= 1.0 - dot(v, v) * 1.1;

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;
