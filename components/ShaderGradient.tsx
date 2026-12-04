'use client';

import { useEffect, useRef } from 'react';
import { Renderer, Triangle, Program, Mesh } from 'ogl';
import { PULSE_EVENT, pulseAt, type PulseDetail } from '@/lib/terrain-pulse';

/* Animated topographic contour field: iso-lines of a drifting noise height
   field, thicker every 5th line, tinted by elevation from
   --accent-from/via/to-text (re-read on theme change).

   Mounted only on the `full` motion tier and lazy-loaded, so OGL stays off
   mobile and out of first paint (see components/BackgroundCanvas.tsx). Budget:
   one full-screen triangle, one 3-octave noise field per pixel, capped DPR,
   shader anti-aliasing, 30 fps cap, no depth buffer, rAF paused when hidden. */

/* Render cap. The field drifts at `uTime * 0.035`, so 30 fps looks like 120 at
   a quarter of the fill rate. Raise it if the drift speeds up. */
const TARGET_FPS = 30;

const FRAME_MS = 1000 / TARGET_FPS;

// Line strength and drift speed: full on the home page, calm everywhere else.
const FULL = { intensity: 1, speed: 1 };
const CALM = { intensity: 0.38, speed: 0.5 };
// Time constant of the ease between them: 95% lands in about 0.8 s.
const EASE_MS = 270;

interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** Parse a #hex into 0..1 floats for GLSL uniforms. */
function hexToRgb01(hex: string): [number, number, number] {
  const h = hex.trim().replace('#', '');
  const full =
    h.length === 3
      ? h
          .split('')
          .map((c) => c + c)
          .join('')
      : h;
  const n = parseInt(full || '14b87a', 16);
  const c: Rgb = { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  return [c.r / 255, c.g / 255, c.b / 255];
}

function readVar(name: string, fallback: string): string {
  if (typeof window === 'undefined') return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name);
  return v.trim() || fallback;
}

const vertex = /* glsl */ `#version 300 es
  precision highp float;
  in vec2 uv;
  in vec2 position;
  out vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position, 0.0, 1.0);
  }
`;

const fragment = /* glsl */ `#version 300 es
  precision highp float;
  uniform float uTime;
  uniform vec2 uResolution;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform float uDark;
  uniform vec3 uBg;
  uniform float uIntensity;
  uniform vec3 uPulse; // x, y in aspect space; z = strength 0..1
  uniform float uPulseR;
  in vec2 vUv;
  out vec4 fragColor;

  // Cheap hash (Dave Hoskins style) — no textures, no external assets, and no
  // axis-aligned banding feeding the contour step.
  float hash(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }
  // Gradient noise, so cell edges carry slope and fwidth() in contour() draws
  // a continuous line across them.
  vec2 hgrad(vec2 i) {
    float a = hash(i) * 6.2831853;
    return vec2(cos(a), sin(a));
  }
  float gnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = p - i;
    // Quintic fade — C2-continuous, so fwidth() sees no cell-boundary kinks.
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    float a = dot(hgrad(i), f);
    float b = dot(hgrad(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0));
    float c = dot(hgrad(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0));
    float d = dot(hgrad(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 0.7 + 0.5;
  }
  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 3; i++) {
      v += a * gnoise(p);
      // Rotate/offset per octave, spreading each octave's lattice artifact
      // across grids.
      p = mat2(0.80, -0.60, 0.60, 0.80) * p * 2.0 + vec2(11.3, 7.7);
      a *= 0.5;
    }
    return v;
  }

  // One anti-aliased iso-line family at the given spacing: ~1 on a contour, 0
  // between. fwidth holds the line at ~1px on any slope.
  float contour(float h, float spacing) {
    float f = h / spacing;
    float w = fwidth(f);
    return 1.0 - smoothstep(0.0, w * 1.5, abs(fract(f - 0.5) - 0.5));
  }

  void main() {
    // Aspect-correct so the contours aren't stretched on wide screens.
    vec2 uvA = vUv;
    uvA.x *= uResolution.x / uResolution.y;

    // Slowly-drifting height field — the "terrain". The domain is rotated ~30°
    // to keep the noise lattice off the screen axes.
    mat2 R = mat2(0.866, -0.5, 0.5, 0.866);
    float t = uTime * 0.035;
    float h = fbm(R * (uvA * 3.0) + vec2(t, t * 0.6));
    // Terrain pulse: a ring travelling out from the finished word.
    float ringD = (length(uvA - uPulse.xy) - uPulseR) / 0.1;
    float wave = uPulse.z * exp(-ringD * ringD);
    h += 0.15 * wave;

    // Minor contours, plus heavier "index" contours every 5th line.
    float minor = contour(h, 0.05);
    float major = contour(h, 0.25);
    float lines = max(minor * 0.5, major);

    // Line colour by elevation: low → high walks the accent trio.
    vec3 lineCol = mix(uColorA, uColorB, smoothstep(0.25, 0.55, h));
    lineCol = mix(lineCol, uColorC, smoothstep(0.55, 0.85, h));

    // Right-side emphasis; faint on the left so centred text stays readable.
    float side = mix(0.14, 1.0, smoothstep(0.30, 0.85, vUv.x));
    side = max(side, wave);
    // A tint on a light base shows less than light added to a dark one, so
    // light mode lifts the calm strength (0.38 -> 0.62); home stays at 1.
    float lineAmt = lines * side * mix(sqrt(uIntensity), uIntensity, uDark);

    // Composed opaquely in-shader, so every layer is dithered together. Dark
    // mode ADDS the accent over the base; light mode TINTS the base toward it.
    vec3 col = uBg;

    // Left-side accent wash, dark mode only; a light base turns it to haze.
    float washX = 1.0 - smoothstep(0.0, 0.55, vUv.x);
    vec3 washCol = mix(uColorA, uColorB, 0.35);
    col += washCol * washX * 0.20 * uDark;

    // Contour lines.
    col = mix(mix(col, lineCol, lineAmt), col + lineCol * lineAmt, uDark);

    // Vignette toward the base colour at the top/bottom edges.
    float edge = pow(clamp(abs(vUv.y - 0.5) * 2.0, 0.0, 1.0), 2.5);
    col = mix(col, uBg, edge * 0.6);

    // Per-pixel dither (~±1/256) before the 8-bit framebuffer → no banding.
    col += (hash(gl_FragCoord.xy) - 0.5) / 128.0;
    fragColor = vec4(col, 1.0);
  }
`;

export default function ShaderGradient({
  paused = false,
  calm = false,
  onUnavailable,
}: {
  paused?: boolean;
  calm?: boolean;
  onUnavailable?: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  // Refs, not effect deps, so a pause or a page change keeps the GL context.
  // `syncRef` is the render effect's sync(), which acts on them.
  const pausedRef = useRef(paused);
  const calmRef = useRef(calm);
  const syncRef = useRef<(() => void) | null>(null);
  const onUnavailableRef = useRef(onUnavailable);
  useEffect(() => {
    onUnavailableRef.current = onUnavailable;
  }, [onUnavailable]);
  useEffect(() => {
    pausedRef.current = paused;
    calmRef.current = calm;
    syncRef.current?.();
  }, [paused, calm]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // 1.25: lines are shader-anti-aliased, so full retina is wasted fill rate,
    // and 1.0 lets the compositor blur ~1-device-pixel lines.
    const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    let renderer: Renderer;
    try {
      renderer = new Renderer({
        dpr,
        // The shader writes alpha 1.0 over an opaque wrapper, and one full-screen
        // triangle needs no depth testing or geometry anti-aliasing.
        alpha: false,
        depth: false,
        antialias: false,
        powerPreference: 'low-power',
        // WebGL2 (default): GLSL ES 3.00 has fwidth() in core, no extension.
      });
    } catch {
      // No WebGL at all (VMs, remote desktops, acceleration off): OGL throws.
      onUnavailableRef.current?.();
      return;
    }
    const gl = renderer.gl;
    // OGL falls back to WebGL1, which can't compile these shaders.
    if (!renderer.isWebgl2) {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      onUnavailableRef.current?.();
      return;
    }
    gl.canvas.style.position = 'absolute';
    gl.canvas.style.inset = '0';
    gl.canvas.style.width = '100%';
    gl.canvas.style.height = '100%';
    // Fades in over the still background once the first frame is drawn.
    gl.canvas.style.opacity = '0';
    gl.canvas.style.transition = 'opacity 600ms ease-out';
    container.appendChild(gl.canvas);

    const colorA = {
      value: hexToRgb01(readVar('--accent-from-text', '#14b87a')),
    };
    const colorB = {
      value: hexToRgb01(readVar('--accent-via-text', '#0ea5a4')),
    };
    const colorC = {
      value: hexToRgb01(readVar('--accent-to-text', '#4f7cff')),
    };
    const dark = {
      value: document.documentElement.classList.contains('dark') ? 1 : 0,
    };
    const bg = { value: hexToRgb01(readVar('--background-deep', '#050505')) };
    const time = { value: 0 };
    const goal = () => (calmRef.current ? CALM : FULL);
    const intensity = { value: goal().intensity };
    let speed = goal().speed;
    const resolution = { value: [1, 1] as [number, number] };
    const pulse = { value: [0, 0, 0] as [number, number, number] };
    const pulseR = { value: 0 };
    let pulseStart = -Infinity;

    const program = new Program(gl, {
      vertex,
      fragment,
      uniforms: {
        uTime: time,
        uResolution: resolution,
        uColorA: colorA,
        uColorB: colorB,
        uColorC: colorC,
        uDark: dark,
        uBg: bg,
        uIntensity: intensity,
        uPulse: pulse,
        uPulseR: pulseR,
      },
    });

    const mesh = new Mesh(gl, { geometry: new Triangle(gl), program });

    // Paused, the canvas holds the last drawn frame, so anything that changes
    // what a frame looks like (or clears it, as setSize does) redraws here.
    // Without this a visitor who arrives already-paused sees a blank canvas.
    const draw = () => {
      renderer.render({ scene: mesh });
    };

    const resize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      renderer.setSize(w, h);
      resolution.value = [w, h];
      draw();
    };
    resize();
    const fadeId = requestAnimationFrame(() => {
      gl.canvas.style.opacity = '1';
    });

    // Re-read palette on theme toggle so the field follows the tokens.
    const refreshTheme = () => {
      colorA.value = hexToRgb01(readVar('--accent-from-text', '#14b87a'));
      colorB.value = hexToRgb01(readVar('--accent-via-text', '#0ea5a4'));
      colorC.value = hexToRgb01(readVar('--accent-to-text', '#4f7cff'));
      dark.value = document.documentElement.classList.contains('dark') ? 1 : 0;
      bg.value = hexToRgb01(readVar('--background-deep', '#050505'));
      draw();
    };
    const themeObserver = new MutationObserver(refreshTheme);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    let rafId = 0;
    // Deadlines advance on a fixed grid, so vsync quantisation cancels out and
    // the average holds on target at any refresh rate, variable ones included.
    let due = 0;
    let last = 0;
    const loop = (now: number) => {
      // Re-arm first, so a skipped frame still schedules the next one.
      rafId = requestAnimationFrame(loop);
      if (now < due) return;
      due += FRAME_MS;
      // Stalled (long task): skip ahead. Nothing here is frame-sequential.
      if (due < now) due = now + FRAME_MS;
      // Frame time, 0 to 100 ms: a frame can be stamped before sync() set `last`,
      // and a stall mustn't jump the drift. The render cap leaves drift speed alone.
      const dt = Math.min(Math.max(now - last, 0), 100);
      last = now;
      const target = goal();
      const ease = 1 - Math.exp(-dt / EASE_MS);
      intensity.value += (target.intensity - intensity.value) * ease;
      speed += (target.speed - speed) * ease;
      time.value += (dt / 1000) * speed;
      const p = pulseAt((now - pulseStart) / 1000);
      pulse.value[2] = p.strength;
      pulseR.value = p.radius;
      draw();
    };

    // The loop runs only while playing and visible, so a paused or hidden
    // background schedules nothing. Paused, a page change snaps the frozen frame.
    const sync = () => {
      cancelAnimationFrame(rafId);
      if (pausedRef.current) {
        const target = goal();
        if (Math.abs(intensity.value - target.intensity) > 0.001) {
          intensity.value = target.intensity;
          speed = target.speed;
          draw();
        }
      } else if (!document.hidden) {
        last = performance.now();
        rafId = requestAnimationFrame(loop);
      }
    };
    syncRef.current = sync;
    sync();
    // Paused or calm, the field stays put.
    const onPulse = (e: Event) => {
      if (pausedRef.current || calmRef.current) return;
      const { x, y } = (e as CustomEvent<PulseDetail>).detail;
      const h = window.innerHeight;
      pulse.value[0] = x / h;
      pulse.value[1] = 1 - y / h;
      pulseStart = performance.now();
    };
    window.addEventListener(PULSE_EVENT, onPulse);
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', sync);

    return () => {
      syncRef.current = null;
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(fadeId);
      window.removeEventListener('resize', resize);
      window.removeEventListener(PULSE_EVENT, onPulse);
      document.removeEventListener('visibilitychange', sync);
      themeObserver.disconnect();
      // Release GPU memory and detach the canvas.
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      if (gl.canvas.parentNode) gl.canvas.parentNode.removeChild(gl.canvas);
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-[-1] overflow-hidden pointer-events-none"
    >
      {/* The canvas composes base, wash, lines and vignette, all dithered
          in-shader. Transparent until then, so the still background shows. */}
      <div ref={containerRef} className="absolute inset-0" />
    </div>
  );
}
