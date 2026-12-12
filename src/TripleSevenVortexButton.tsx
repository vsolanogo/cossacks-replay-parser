import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';

export interface TripleSevenVortexConfig {
  colorA: string;
  colorB: string;
  intensity: number;
  glowSpread: number;
  speed: number;
  borderRadius: number;
}

export interface TripleSevenVortexButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Primary glow color (hex), default '#EC4899' */
  colorA?: string;
  /** Secondary vortex accent color (hex), default '#6366F1' */
  colorB?: string;
  /** Shader luminance multiplier (0.3 - 2.2), default 1.3 */
  intensity?: number;
  /** Outer glow aura spread in CSS pixels (8 - 64), default 32 */
  glowSpread?: number;
  /** Vortex animation speed multiplier (0.2 - 2.5), default 1.05 */
  speed?: number;
  /** Button corner radius in CSS pixels (4 - 32), default 18 */
  borderRadius?: number;
  /** Button padding/typography preset */
  size?: 'sm' | 'md' | 'lg';
  /** Toggle WebGL rendering (useful for verifying zero-CSS-glow fallback) */
  webglEnabled?: boolean;
}

export const TRIPLE_SEVEN_VORTEX_DEFAULTS: TripleSevenVortexConfig = {
  colorA: '#EC4899',
  colorB: '#6366F1',
  intensity: 1.3,
  glowSpread: 32,
  speed: 1.05,
  borderRadius: 18,
};

export interface LocalQuadMetrics {
  buttonWidth: number;
  buttonHeight: number;
  padding: number;
  quadWidth: number;
  quadHeight: number;
}

export interface NormalizedPointer {
  x: number;
  y: number;
  inside: boolean;
}

export function clampVortexConfig(
  config: Partial<TripleSevenVortexConfig>,
): TripleSevenVortexConfig {
  const num = (v: number | undefined, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) ? v : fallback;

  return {
    colorA: config.colorA || TRIPLE_SEVEN_VORTEX_DEFAULTS.colorA,
    colorB: config.colorB || TRIPLE_SEVEN_VORTEX_DEFAULTS.colorB,
    intensity: Math.max(0.3, Math.min(2.2, num(config.intensity, TRIPLE_SEVEN_VORTEX_DEFAULTS.intensity))),
    glowSpread: Math.max(8, Math.min(64, num(config.glowSpread, TRIPLE_SEVEN_VORTEX_DEFAULTS.glowSpread))),
    speed: Math.max(0.2, Math.min(2.5, num(config.speed, TRIPLE_SEVEN_VORTEX_DEFAULTS.speed))),
    borderRadius: Math.max(4, Math.min(32, num(config.borderRadius, TRIPLE_SEVEN_VORTEX_DEFAULTS.borderRadius))),
  };
}

export function hexToRgbNormalized(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace(/^#/, '');
  const expanded =
    /^[0-9a-fA-F]{3}$/.test(cleaned)
      ? cleaned
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : cleaned;

  if (!/^[0-9a-fA-F]{6}$/.test(expanded)) {
    return [0.925, 0.282, 0.6];
  }

  const intVal = Number.parseInt(expanded, 16);
  return [
    ((intVal >> 16) & 255) / 255,
    ((intVal >> 8) & 255) / 255,
    (intVal & 255) / 255,
  ];
}

export function computeLocalQuadMetrics(
  buttonWidth: number,
  buttonHeight: number,
  glowSpread: number,
): LocalQuadMetrics {
  const safeW = Math.max(1, buttonWidth);
  const safeH = Math.max(1, buttonHeight);
  const safeSpread = Math.max(8, glowSpread);
  const padding = Math.ceil(Math.max(safeSpread + 24, safeSpread * 1.45));

  return {
    buttonWidth: safeW,
    buttonHeight: safeH,
    padding,
    quadWidth: safeW + padding * 2,
    quadHeight: safeH + padding * 2,
  };
}

export function normalizePointerInRect(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
  padding: number,
): NormalizedPointer {
  const safePad = Math.max(0, padding);
  const halfQuadW = Math.max(1, rect.width * 0.5 + safePad);
  const halfQuadH = Math.max(1, rect.height * 0.5 + safePad);
  const centerX = rect.left + rect.width * 0.5;
  const centerY = rect.top + rect.height * 0.5;

  const nx = (clientX - centerX) / halfQuadW || 0;
  const ny = -(clientY - centerY) / halfQuadH || 0;

  const inside =
    clientX >= rect.left &&
    clientX <= rect.left + rect.width &&
    clientY >= rect.top &&
    clientY <= rect.top + rect.height;

  return {
    x: Math.max(-1.5, Math.min(1.5, nx)) || 0,
    y: Math.max(-1.5, Math.min(1.5, ny)) || 0,
    inside,
  };
}

export function dampValue(current: number, target: number, lambda: number, dt: number): number {
  const safeDt = Math.max(0, Math.min(0.1, dt));
  const factor = 1 - Math.exp(-Math.max(0, lambda) * safeDt);
  return current + (target - current) * factor;
}

const VORTEX_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const VORTEX_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying vec2 vUv;

  uniform float uTime;
  uniform vec2 uQuadSize;
  uniform vec2 uButtonSize;
  uniform float uRadius;
  uniform float uGlowSpread;
  uniform float uIntensity;
  uniform float uHover;
  uniform float uPress;
  uniform float uWave;
  uniform vec2 uMouse;
  uniform vec3 uColorA;
  uniform vec3 uColorB;

  float sdRoundedBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + r;
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
  }

  void main() {
    vec2 p = (vUv - 0.5) * uQuadSize;
    vec2 halfSize = max(uButtonSize * 0.5, vec2(4.0));
    float safeR = min(uRadius, min(halfSize.x, halfSize.y) - 1.0);

    float d = sdRoundedBox(p, halfSize, safeR);
    float angle = atan(p.y, p.x);

    // Local pointer halo in CSS pixels
    vec2 mousePx = uMouse * (uQuadSize * 0.5);
    float mouseDist = length(p - mousePx);
    float pointerHalo =
      exp(-mouseDist / max(34.0, uButtonSize.y * 0.95)) * (0.25 + 0.65 * uHover);

    // Masks & outer fade boundary (prevents canvas edge clipping)
    float inside = 1.0 - smoothstep(-1.2, 0.8, d);
    float outsideOnly = smoothstep(-3.0, 2.0, d);
    float boundaryFade = 1.0 - smoothstep(uGlowSpread * 0.42, uGlowSpread * 0.96, max(d, 0.0));

    // Click shockwave ring
    float waveProgress = 1.0 - uWave;
    float ringDist = abs(d - waveProgress * uGlowSpread * 1.15);
    float shockwave = exp(-ringDist * 0.36) * uWave * 1.45;

    float hoverBoost = 1.0 + 0.55 * uHover + 0.35 * uPress;
    float spreadDenom = max(5.0, uGlowSpread * 0.38);

    // Triple Seven Vortex: polar accretion rays + gravitational ring distortion
    float rays = pow(0.5 + 0.5 * sin(angle * 7.0 - uTime * 2.8), 3.0);
    float rays2 = pow(0.5 + 0.5 * cos(angle * 11.0 + uTime * 1.9), 2.0);
    float ring = exp(-abs(d - 2.0 * sin(angle * 3.0 + uTime * 2.5)) * 1.0);
    float halo =
      exp(-max(d, 0.0) / (spreadDenom * 1.15)) *
      outsideOnly *
      (0.65 + 0.65 * rays + 0.35 * rays2);

    vec3 coreTint = vec3(0.05, 0.058, 0.095);
    coreTint = mix(coreTint, uColorB * 0.16, inside * (0.4 + 0.35 * uHover));

    vec3 glowColor =
      mix(uColorA, uColorB, rays) * halo * hoverBoost +
      mix(uColorA, vec3(1.0), 0.42) * ring +
      uColorA * pointerHalo * 0.38;
    float glowAlpha = max(halo * 0.9, ring) * boundaryFade;

    // Click shockwave overlay
    glowColor += mix(uColorA, vec3(1.0), 0.35) * shockwave * boundaryFade;
    glowAlpha = max(glowAlpha, shockwave * boundaryFade);

    // Subtle depressed press feedback
    coreTint *= mix(1.0, 0.72, uPress);

    vec3 finalRgb = coreTint * inside + glowColor * uIntensity;
    float finalAlpha = clamp(max(inside * 0.92, glowAlpha * min(uIntensity, 1.4)), 0.0, 1.0);

    gl_FragColor = vec4(finalRgb, finalAlpha);
  }
`;

const PARTICLE_VERTEX_SHADER = /* glsl */ `
  attribute float aLife;
  attribute float aSize;
  attribute vec3 aColor;

  uniform float uPixelRatio;

  varying float vLife;
  varying vec3 vColor;

  void main() {
    vLife = aLife;
    vColor = aColor;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * aLife * uPixelRatio;
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const PARTICLE_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  varying float vLife;
  varying vec3 vColor;

  void main() {
    vec2 centered = gl_PointCoord - vec2(0.5);
    float dist = length(centered);
    if (dist > 0.5) discard;
    float glow = exp(-dist * 5.5) * vLife;
    gl_FragColor = vec4(vColor * (1.1 + glow), glow);
  }
`;

const MAX_PARTICLES = 48;
let cachedSoftwareGl: boolean | null = null;

function detectSoftwareWebGL(): boolean {
  if (cachedSoftwareGl !== null) return cachedSoftwareGl;
  if (typeof document === 'undefined') return false;
  const probe = document.createElement('canvas');
  const gl = probe.getContext('webgl2') || probe.getContext('webgl');
  if (!gl) {
    cachedSoftwareGl = true;
    return true;
  }
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param) ?? '');
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  cachedSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  return cachedSoftwareGl;
}

interface Particle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  decay: number;
  size: number;
  r: number;
  g: number;
  b: number;
}

const SIZE_STYLES: Record<'sm' | 'md' | 'lg', React.CSSProperties> = {
  sm: { padding: '8px 16px', fontSize: '12px', minHeight: '40px' },
  md: { padding: '12px 24px', fontSize: '14px', minHeight: '46px' },
  lg: { padding: '16px 32px', fontSize: '17px', minHeight: '54px' },
};

export function TripleSevenVortexButton({
  colorA = TRIPLE_SEVEN_VORTEX_DEFAULTS.colorA,
  colorB = TRIPLE_SEVEN_VORTEX_DEFAULTS.colorB,
  intensity = TRIPLE_SEVEN_VORTEX_DEFAULTS.intensity,
  glowSpread = TRIPLE_SEVEN_VORTEX_DEFAULTS.glowSpread,
  speed = TRIPLE_SEVEN_VORTEX_DEFAULTS.speed,
  borderRadius = TRIPLE_SEVEN_VORTEX_DEFAULTS.borderRadius,
  size = 'lg',
  webglEnabled = true,
  className = '',
  style,
  children = 'Три семёрки',
  onClick,
  onPointerEnter,
  onPointerLeave,
  onPointerDown,
  onPointerUp,
  onFocus,
  onBlur,
  type = 'button',
  ...rest
}: TripleSevenVortexButtonProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const canvasMountRef = useRef<HTMLSpanElement | null>(null);
  const [isPressed, setIsPressed] = useState(false);
  const [isFocusVisible, setIsFocusVisible] = useState(false);

  const config = clampVortexConfig({
    colorA,
    colorB,
    intensity,
    glowSpread,
    speed,
    borderRadius,
  });

  const configRef = useRef(config);
  configRef.current = config;

  const webglEnabledRef = useRef(webglEnabled);
  webglEnabledRef.current = webglEnabled;

  const stateRef = useRef({
    hoverTarget: 0,
    hoverCurrent: 0,
    pressTarget: 0,
    pressCurrent: 0,
    waveCurrent: 0,
    pointerX: -9999,
    pointerY: -9999,
    reducedMotion: false,
    spawnBurst: null as (() => void) | null,
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => {
      stateRef.current.reducedMotion = mql.matches;
    };
    sync();
    mql.addEventListener('change', sync);
    return () => mql.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    const button = buttonRef.current;
    const mount = canvasMountRef.current;
    if (!button || !mount) return;

    const isSoftwareGl = detectSoftwareWebGL();
    const renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      premultipliedAlpha: false,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const pixelRatio = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(pixelRatio);
    renderer.setClearColor(0x000000, 0);

    const canvas = renderer.domElement;
    canvas.style.display = 'block';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.pointerEvents = 'none';
    canvas.dataset.testid = 'vortex-webgl-canvas';
    mount.appendChild(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-100, 100, 50, -50, -10, 10);
    camera.position.z = 5;

    const initial = configRef.current;
    const [rA0, gA0, bA0] = hexToRgbNormalized(initial.colorA);
    const [rB0, gB0, bB0] = hexToRgbNormalized(initial.colorB);

    const quadGeo = new THREE.PlaneGeometry(1, 1);
    const quadMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uQuadSize: { value: new THREE.Vector2(240, 140) },
        uButtonSize: { value: new THREE.Vector2(160, 54) },
        uRadius: { value: initial.borderRadius },
        uGlowSpread: { value: initial.glowSpread },
        uIntensity: { value: initial.intensity },
        uHover: { value: 0 },
        uPress: { value: 0 },
        uWave: { value: 0 },
        uMouse: { value: new THREE.Vector2(0, 0) },
        uColorA: { value: new THREE.Vector3(rA0, gA0, bA0) },
        uColorB: { value: new THREE.Vector3(rB0, gB0, bB0) },
      },
      vertexShader: VORTEX_VERTEX_SHADER,
      fragmentShader: VORTEX_FRAGMENT_SHADER,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    const quadMesh = new THREE.Mesh(quadGeo, quadMat);
    quadMesh.frustumCulled = false;
    quadMesh.renderOrder = 1;
    scene.add(quadMesh);

    // Click particle burst system (pre-allocated pool)
    const particles: Particle[] = Array.from({ length: MAX_PARTICLES }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      decay: 1.5,
      size: 8,
      r: 1,
      g: 0.3,
      b: 0.6,
    }));
    let particleCursor = 0;

    const posArr = new Float32Array(MAX_PARTICLES * 3);
    const lifeArr = new Float32Array(MAX_PARTICLES);
    const sizeArr = new Float32Array(MAX_PARTICLES);
    const colorArr = new Float32Array(MAX_PARTICLES * 3);

    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    particleGeo.setAttribute('aLife', new THREE.BufferAttribute(lifeArr, 1));
    particleGeo.setAttribute('aSize', new THREE.BufferAttribute(sizeArr, 1));
    particleGeo.setAttribute('aColor', new THREE.BufferAttribute(colorArr, 3));

    const particleMat = new THREE.ShaderMaterial({
      uniforms: {
        uPixelRatio: { value: pixelRatio },
      },
      vertexShader: PARTICLE_VERTEX_SHADER,
      fragmentShader: PARTICLE_FRAGMENT_SHADER,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const particlePoints = new THREE.Points(particleGeo, particleMat);
    particlePoints.frustumCulled = false;
    particlePoints.renderOrder = 2;
    scene.add(particlePoints);

    let lastQuadW = 0;
    let lastQuadH = 0;
    let lastPad = 0;
    let lastButtonW = 0;
    let lastButtonH = 0;

    const syncGeometry = () => {
      const rect = button.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const metrics = computeLocalQuadMetrics(
        rect.width,
        rect.height,
        configRef.current.glowSpread,
      );

      if (
        Math.abs(metrics.quadWidth - lastQuadW) > 0.5 ||
        Math.abs(metrics.quadHeight - lastQuadH) > 0.5 ||
        metrics.padding !== lastPad ||
        Math.abs(metrics.buttonWidth - lastButtonW) > 0.5 ||
        Math.abs(metrics.buttonHeight - lastButtonH) > 0.5
      ) {
        lastQuadW = metrics.quadWidth;
        lastQuadH = metrics.quadHeight;
        lastPad = metrics.padding;
        lastButtonW = metrics.buttonWidth;
        lastButtonH = metrics.buttonHeight;

        mount.style.left = `${-metrics.padding}px`;
        mount.style.top = `${-metrics.padding}px`;
        mount.style.width = `${metrics.quadWidth}px`;
        mount.style.height = `${metrics.quadHeight}px`;

        camera.left = -metrics.quadWidth * 0.5;
        camera.right = metrics.quadWidth * 0.5;
        camera.top = metrics.quadHeight * 0.5;
        camera.bottom = -metrics.quadHeight * 0.5;
        camera.updateProjectionMatrix();

        renderer.setSize(metrics.quadWidth, metrics.quadHeight, false);
        quadMesh.scale.set(metrics.quadWidth, metrics.quadHeight, 1);
        quadMat.uniforms.uQuadSize.value.set(metrics.quadWidth, metrics.quadHeight);
        quadMat.uniforms.uButtonSize.value.set(metrics.buttonWidth, metrics.buttonHeight);
      }
    };

    stateRef.current.spawnBurst = () => {
      stateRef.current.waveCurrent = 1.0;
      if (!webglEnabledRef.current || stateRef.current.reducedMotion) return;

      const cfg = configRef.current;
      const [rA, gA, bA] = hexToRgbNormalized(cfg.colorA);
      const [rB, gB, bB] = hexToRgbNormalized(cfg.colorB);
      const bw = Math.max(40, lastButtonW);
      const bh = Math.max(24, lastButtonH);

      const count = 24;
      for (let i = 0; i < count; i++) {
        const idx = particleCursor % MAX_PARTICLES;
        particleCursor += 1;
        const p = particles[idx];
        const t = (i / count) * Math.PI * 2 + Math.random() * 0.25;
        const vel = 55 + Math.random() * 115;

        p.active = true;
        p.x = Math.cos(t) * (bw * 0.48);
        p.y = Math.sin(t) * (bh * 0.45);
        p.vx = Math.cos(t) * vel;
        p.vy = Math.sin(t) * vel;
        p.life = 1.0;
        p.decay = 1.45 + Math.random() * 0.85;
        p.size = 6.5 + Math.random() * 8.5;

        const mixT = Math.random();
        p.r = rA + (rB - rA) * mixT;
        p.g = gA + (gB - gA) * mixT;
        p.b = bA + (bB - bA) * mixT;
      }
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncGeometry) : null;
    resizeObserver?.observe(button);

    const onPointerMove = (e: PointerEvent) => {
      stateRef.current.pointerX = e.clientX;
      stateRef.current.pointerY = e.clientY;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('resize', syncGeometry);

    let contextLost = false;
    const onContextLost = (e: Event) => {
      e.preventDefault();
      contextLost = true;
    };
    const onContextRestored = () => {
      contextLost = false;
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    syncGeometry();

    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let localTime = 0;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state =
          sync && gl.getSyncParameter ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync && gl.deleteSync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.08, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      if (!contextLost) {
        if (!webglEnabledRef.current) {
          quadMesh.visible = false;
          particlePoints.visible = false;
          renderer.clear();
        } else {
          syncGeometry();
          quadMesh.visible = true;
          particlePoints.visible = true;

          const cfg = configRef.current;
          const st = stateRef.current;
          const motionScale = st.reducedMotion ? 0.15 : 1.0;

          localTime += dt * cfg.speed * motionScale;
          st.hoverCurrent = dampValue(st.hoverCurrent, st.hoverTarget, 12, dt);
          st.pressCurrent = dampValue(st.pressCurrent, st.pressTarget, 18, dt);
          st.waveCurrent = Math.max(0, st.waveCurrent - dt * 1.9);

          const rect = button.getBoundingClientRect();
          const ptr = normalizePointerInRect(st.pointerX, st.pointerY, rect, lastPad);
          const [rA, gA, bA] = hexToRgbNormalized(cfg.colorA);
          const [rB, gB, bB] = hexToRgbNormalized(cfg.colorB);

          const u = quadMat.uniforms;
          u.uTime.value = localTime;
          u.uRadius.value = cfg.borderRadius;
          u.uGlowSpread.value = cfg.glowSpread;
          u.uIntensity.value = cfg.intensity;
          u.uHover.value = st.hoverCurrent;
          u.uPress.value = st.pressCurrent;
          u.uWave.value = st.waveCurrent;
          u.uMouse.value.set(ptr.x, ptr.y);
          u.uColorA.value.set(rA, gA, bA);
          u.uColorB.value.set(rB, gB, bB);

          let anyActive = false;
          for (let i = 0; i < MAX_PARTICLES; i++) {
            const p = particles[i];
            if (!p.active) {
              lifeArr[i] = 0;
              sizeArr[i] = 0;
              continue;
            }
            anyActive = true;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.vx *= Math.exp(-3.0 * dt);
            p.vy *= Math.exp(-3.0 * dt);
            p.life -= p.decay * dt;

            if (p.life <= 0) {
              p.active = false;
              lifeArr[i] = 0;
              sizeArr[i] = 0;
            } else {
              posArr[i * 3] = p.x;
              posArr[i * 3 + 1] = p.y;
              posArr[i * 3 + 2] = 1;
              lifeArr[i] = p.life;
              sizeArr[i] = p.size;
              colorArr[i * 3] = p.r;
              colorArr[i * 3 + 1] = p.g;
              colorArr[i * 3 + 2] = p.b;
            }
          }

          if (anyActive || particlePoints.visible) {
            particleGeo.attributes.position.needsUpdate = true;
            particleGeo.attributes.aLife.needsUpdate = true;
            particleGeo.attributes.aSize.needsUpdate = true;
            particleGeo.attributes.aColor.needsUpdate = true;
          }

          renderer.render(scene, camera);
        }
      }

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = window.requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      disposed = true;
      stateRef.current.spawnBurst = null;
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      resizeObserver?.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('resize', syncGeometry);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);

      quadGeo.dispose();
      quadMat.dispose();
      particleGeo.dispose();
      particleMat.dispose();
      renderer.dispose();
      if (canvas.parentElement === mount) {
        mount.removeChild(canvas);
      }
    };
  }, []);

  const buttonStyle: React.CSSProperties = {
    position: 'relative',
    zIndex: 1,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '10px',
    background: 'transparent',
    boxShadow: 'none',
    textShadow: 'none',
    filter: 'none',
    border: 0,
    borderRadius: `${config.borderRadius}px`,
    color: '#F4F4F6',
    fontWeight: 600,
    letterSpacing: '0.02em',
    whiteSpace: 'nowrap',
    cursor: rest.disabled ? 'not-allowed' : 'pointer',
    userSelect: 'none',
    opacity: rest.disabled ? 0.5 : 1,
    transform: isPressed ? 'scale(0.97)' : 'scale(1)',
    transition: 'transform 150ms cubic-bezier(0.16, 1, 0.3, 1)',
    outline: isFocusVisible
      ? `2px solid ${config.colorA}`
      : webglEnabled
        ? 'none'
        : '1px dashed rgba(255, 255, 255, 0.35)',
    outlineOffset: isFocusVisible ? '4px' : '0px',
    ...SIZE_STYLES[size],
    ...style,
  };

  return (
    <span
      style={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        isolation: 'isolate',
        verticalAlign: 'middle',
      }}
    >
      <span
        ref={canvasMountRef}
        aria-hidden="true"
        style={{
          position: 'absolute',
          pointerEvents: 'none',
          zIndex: 0,
        }}
      />
      <button
        ref={buttonRef}
        type={type}
        data-webgl-effect="triple-seven-vortex"
        data-webgl-active={webglEnabled ? 'true' : 'false'}
        className={className}
        style={buttonStyle}
        onPointerEnter={(e) => {
          stateRef.current.hoverTarget = 1;
          onPointerEnter?.(e);
        }}
        onPointerLeave={(e) => {
          stateRef.current.hoverTarget = 0;
          stateRef.current.pressTarget = 0;
          setIsPressed(false);
          onPointerLeave?.(e);
        }}
        onPointerDown={(e) => {
          stateRef.current.pressTarget = 1;
          setIsPressed(true);
          onPointerDown?.(e);
        }}
        onPointerUp={(e) => {
          stateRef.current.pressTarget = 0;
          setIsPressed(false);
          onPointerUp?.(e);
        }}
        onFocus={(e) => {
          stateRef.current.hoverTarget = 1;
          try {
            setIsFocusVisible(e.currentTarget.matches(':focus-visible'));
          } catch {
            setIsFocusVisible(true);
          }
          onFocus?.(e);
        }}
        onBlur={(e) => {
          stateRef.current.hoverTarget = 0;
          stateRef.current.pressTarget = 0;
          setIsPressed(false);
          setIsFocusVisible(false);
          onBlur?.(e);
        }}
        onClick={(e) => {
          stateRef.current.spawnBurst?.();
          onClick?.(e);
        }}
        {...rest}
      >
        <span style={{ position: 'relative', zIndex: 1 }}>{children}</span>
      </button>
    </span>
  );
}

export default TripleSevenVortexButton;
