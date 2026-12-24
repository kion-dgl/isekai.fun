import * as THREE from 'three';

/** Small deterministic RNG so every stage builds the same scenery each run. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(ix: number, iz: number, seed: number): number {
  let h = (ix * 374761393 + iz * 668265263 + seed * 144269) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth 2D value noise in [-1, 1]. */
export function noise2(x: number, z: number, seed = 0): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return (a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz) * 2 - 1;
}

/** Fractal noise, roughly [-1, 1]. */
export function fbm2(x: number, z: number, octaves = 4, seed = 0): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += noise2(x * freq, z * freq, seed + o * 17) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

/** Turn a canvas (luminance = height) into a tangent-space normal map. */
export function heightCanvasToNormalMap(src: HTMLCanvasElement, strength = 2.5): THREE.CanvasTexture {
  const w = src.width;
  const h = src.height;
  const sctx = src.getContext('2d')!;
  const data = sctx.getImageData(0, 0, w, h).data;
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    lum[i] = (data[i * 4] * 0.299 + data[i * 4 + 1] * 0.587 + data[i * 4 + 2] * 0.114) / 255;
  }
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const octx = out.getContext('2d')!;
  const img = octx.createImageData(w, h);
  const at = (x: number, y: number) => lum[((y + h) % h) * w + ((x + w) % w)];
  const n = new THREE.Vector3();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      n.set(-dx, dy, 1).normalize();
      const i = (y * w + x) * 4;
      img.data[i] = (n.x * 0.5 + 0.5) * 255;
      img.data[i + 1] = (n.y * 0.5 + 0.5) * 255;
      img.data[i + 2] = (n.z * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  octx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(out);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** Tileable fine-grain normal map (asphalt aggregate, rock grit). */
export function createGrainNormalTexture(seed: number, size = 256, cells = 48, strength = 3): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // periodic noise so the map tiles
      const u = (x / size) * cells;
      const v = (y / size) * cells;
      const val =
        0.6 * periodicNoise(u, v, cells, seed) + 0.4 * periodicNoise(u * 2, v * 2, cells * 2, seed + 9);
      const c = Math.floor((val * 0.5 + 0.5) * 255);
      const i = (y * size + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = c;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return heightCanvasToNormalMap(canvas, strength);
}

function periodicNoise(x: number, z: number, period: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const p = (k: number) => ((k % period) + period) % period;
  const a = hash2(p(ix), p(iz), seed);
  const b = hash2(p(ix + 1), p(iz), seed);
  const c = hash2(p(ix), p(iz + 1), seed);
  const d = hash2(p(ix + 1), p(iz + 1), seed);
  return (a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz) * 2 - 1;
}

/** Leaf-cluster texture for alpha-tested foliage cards. Greyscale-green so instance colour tints it. */
export function createLeafCardTexture(seed: number): THREE.CanvasTexture {
  const S = 256;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(seed);
  ctx.clearRect(0, 0, S, S);
  for (let i = 0; i < 520; i++) {
    // leaves clustered toward the centre, fading out to a ragged edge
    const a = rand() * Math.PI * 2;
    const r = Math.pow(rand(), 0.7) * S * 0.46;
    const x = S / 2 + Math.cos(a) * r;
    const y = S / 2 + Math.sin(a) * r;
    const shade = 150 + Math.floor(rand() * 105) - (r / (S * 0.46)) * 40;
    ctx.fillStyle = `rgb(${Math.floor(shade * 0.82)},${Math.floor(shade)},${Math.floor(shade * 0.7)})`;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rand() * Math.PI * 2);
    ctx.beginPath();
    ctx.ellipse(0, 0, 7 + rand() * 6, 3 + rand() * 2.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Broadleaf canopy as crossed foliage cards around a centre, with normals pointing
 * outward from the centre so the clump shades like a soft volume, not flat planes.
 */
export function createCanopyCardsGeometry(cards = 9, seed = 7): THREE.BufferGeometry {
  const rand = mulberry32(seed);
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();
  const corners = [
    [-1, -1, 0, 0],
    [1, -1, 1, 0],
    [1, 1, 1, 1],
    [-1, 1, 0, 1],
  ];
  for (let c = 0; c < cards; c++) {
    e.set(rand() * Math.PI, rand() * Math.PI * 2, rand() * Math.PI);
    q.setFromEuler(e);
    const off = new THREE.Vector3((rand() - 0.5) * 0.7, (rand() - 0.5) * 0.5, (rand() - 0.5) * 0.7);
    const size = 0.85 + rand() * 0.35;
    const base = pos.length / 3;
    for (const [cx, cy, u, w] of corners) {
      v.set(cx * size, cy * size, 0).applyQuaternion(q).add(off);
      pos.push(v.x, v.y, v.z);
      const n = v.clone().normalize();
      nor.push(n.x, n.y * 0.8 + 0.2, n.z);
      uv.push(u, w);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/** Japanese cedar: three drooping, slightly ragged tiers with smooth shading. */
export function createCedarGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const tiers = [
    { r: 2.9, h: 4.6, y: -2.6 },
    { r: 2.2, h: 4.0, y: 0.4 },
    { r: 1.4, h: 3.4, y: 3.0 },
  ];
  const rand = mulberry32(99);
  for (const t of tiers) {
    const g = new THREE.ConeGeometry(t.r, t.h, 10, 2, true);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const rr = Math.hypot(x, z);
      const rim = rr / t.r;
      // ragged rim + droop at the outer edge
      const jag = 1 + (rand() - 0.5) * 0.18 * rim;
      p.setXYZ(i, x * jag, y - rim * rim * 0.5, z * jag);
    }
    g.translate(0, t.y, 0);
    parts.push(g.toNonIndexed());
  }
  return mergeNonIndexed(parts);
}

/** Slightly bent, tapered trunk with its base at y=0. */
export function createTrunkGeometry(height = 6): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.2, 0.42, height, 6, 3, true);
  g.translate(0, height / 2, 0);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const k = y / height;
    p.setX(i, p.getX(i) + Math.sin(k * 2.2) * 0.35 * k);
    // flare the roots
    if (k < 0.08) {
      p.setX(i, p.getX(i) * 1.35);
      p.setZ(i, p.getZ(i) * 1.35);
    }
  }
  g.computeVertexNormals();
  return g;
}

export function mergeNonIndexed(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0;
  for (const p of parts) total += p.attributes.position.count;
  const pos = new Float32Array(total * 3);
  let o = 0;
  for (const p of parts) {
    pos.set(p.attributes.position.array as Float32Array, o);
    o += p.attributes.position.count * 3;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** Gentle wind sway for instanced foliage (vertex shader only, no CPU cost per tree). */
export function addWindSway(material: THREE.Material, amount = 0.12): void {
  const uniforms = { uTime: { value: 0 } };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          float swayPhase = instanceMatrix[3].x * 0.21 + instanceMatrix[3].z * 0.17;
        #else
          float swayPhase = 0.0;
        #endif
        float sway = sin(uTime * 1.6 + swayPhase) * 0.6 + sin(uTime * 2.9 + swayPhase * 1.7) * 0.4;
        transformed.x += sway * ${amount.toFixed(3)} * (position.y + 1.0);
        transformed.z += sway * ${(amount * 0.6).toFixed(3)} * (position.y + 1.0);`
      );
  };
  material.userData.windUniforms = uniforms;
}

export function tickWind(material: THREE.Material): void {
  const u = material.userData.windUniforms as { uTime: { value: number } } | undefined;
  if (u) u.uTime.value = performance.now() / 1000;
}

/** Concrete with faint staining, used for piers, galleries and portals. */
export function createConcreteTexture(seed: number): THREE.CanvasTexture {
  const S = 256;
  const canvas = document.createElement('canvas');
  canvas.width = S;
  canvas.height = S;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(seed);
  ctx.fillStyle = '#a7a59e';
  ctx.fillRect(0, 0, S, S);
  for (let i = 0; i < 40; i++) {
    const x = rand() * S;
    const w = 4 + rand() * 18;
    const g = ctx.createLinearGradient(0, 0, 0, S);
    g.addColorStop(0, 'rgba(70,72,68,0.0)');
    g.addColorStop(0.3 + rand() * 0.4, 'rgba(70,72,68,0.18)');
    g.addColorStop(1, 'rgba(70,72,68,0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, w, S);
  }
  for (let i = 0; i < 6000; i++) {
    const v = 120 + Math.floor(rand() * 90);
    ctx.fillStyle = `rgba(${v},${v},${v - 6},0.3)`;
    ctx.fillRect(rand() * S, rand() * S, 1.4, 1.4);
  }
  // form-work seams
  ctx.fillStyle = 'rgba(60,60,58,0.35)';
  ctx.fillRect(0, S / 2, S, 2);
  ctx.fillRect(S / 2, 0, 2, S);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
