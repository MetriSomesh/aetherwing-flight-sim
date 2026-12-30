import * as THREE from 'three';
import { hash2, sampleTerrainHeight, sampleTerrainNormal } from '../core/noise.ts';
import { CHUNK_SIZE, SEA_LEVEL } from '../core/types.ts';
import { TerrainPropBuilder } from './props.ts';

interface TerrainChunk {
  key: string;
  cx: number;
  cz: number;
  group: THREE.Group;
  mesh: THREE.Mesh;
  geometry: THREE.BufferGeometry;
}

// Biome palette (linear-friendly values)
const C_DEEP_BED = new THREE.Color(0x0c3448);
const C_SHALLOW_SAND = new THREE.Color(0x889984);
const C_WET_SAND = new THREE.Color(0x9b8e6b);
const C_DRY_SAND = new THREE.Color(0xd2bc8c);
const C_MEADOW = new THREE.Color(0x4c8044);
const C_FOREST = new THREE.Color(0x2e5b34);
const C_ALPINE = new THREE.Color(0x6b7752);
const C_CLIFF = new THREE.Color(0x5c6066);
const C_DARK_CLIFF = new THREE.Color(0x3f434a);
const C_SNOW = new THREE.Color(0xeef3f8);
const C_SNOW_SHADE = new THREE.Color(0xc5d6ea);

export class TerrainSystem {
  public readonly group = new THREE.Group();
  private readonly chunks = new Map<string, TerrainChunk>();
  private readonly material: THREE.MeshStandardMaterial;
  private readonly propBuilder = new TerrainPropBuilder();

  private chunkRadius = 5;
  private chunkSegments = 28;
  private propDensity = 0.75;
  private lastCenterX = Number.NaN;
  private lastCenterZ = Number.NaN;
  private buildQueue: Array<{ cx: number; cz: number; distSq: number }> = [];
  private maxBuildsPerFrame = 2;

  constructor(radius = 5, segments = 28, propDensity = 0.75) {
    this.chunkRadius = radius;
    this.chunkSegments = segments;
    this.propDensity = propDensity;

    // Subtle procedural canvas micro-grain bump texture (zero external HTTP requests)
    const bumpTex = this.createMicroNoiseTexture();

    this.material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.03,
      bumpMap: bumpTex,
      bumpScale: 0.65,
      flatShading: false,
    });
  }

  private createMicroNoiseTexture(): THREE.CanvasTexture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const img = ctx.createImageData(size, size);
      let s = 1337;
      for (let i = 0; i < img.data.length; i += 4) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        const v = 100 + ((s >>> 24) % 90);
        img.data[i] = v;
        img.data[i + 1] = v;
        img.data[i + 2] = v;
        img.data[i + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(9, 9);
    return tex;
  }

  public applyQuality(radius: number, segments: number, propDensity: number): void {
    const needsRebuild =
      radius !== this.chunkRadius || segments !== this.chunkSegments || propDensity !== this.propDensity;
    this.chunkRadius = radius;
    this.chunkSegments = segments;
    this.propDensity = propDensity;
    if (needsRebuild) {
      this.clearAllChunks();
      this.lastCenterX = Number.NaN;
      this.lastCenterZ = Number.NaN;
    }
  }

  private clearAllChunks(): void {
    for (const chunk of this.chunks.values()) {
      this.disposeChunk(chunk);
    }
    this.chunks.clear();
    this.buildQueue.length = 0;
  }

  private disposeChunk(chunk: TerrainChunk): void {
    this.group.remove(chunk.group);
    chunk.geometry.dispose();
    this.propBuilder.releaseChunk(chunk.key);
  }

  private keyOf(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  /** Synchronously builds initial ring around spawn so frame 1 looks completely populated. */
  public prewarm(x: number, z: number): void {
    const centerCx = Math.floor(x / CHUNK_SIZE);
    const centerCz = Math.floor(z / CHUNK_SIZE);
    this.lastCenterX = centerCx;
    this.lastCenterZ = centerCz;

    const coords: Array<{ cx: number; cz: number; distSq: number }> = [];
    for (let dz = -this.chunkRadius; dz <= this.chunkRadius; dz++) {
      for (let dx = -this.chunkRadius; dx <= this.chunkRadius; dx++) {
        const distSq = dx * dx + dz * dz;
        if (distSq <= this.chunkRadius * this.chunkRadius + 1) {
          coords.push({ cx: centerCx + dx, cz: centerCz + dz, distSq });
        }
      }
    }
    coords.sort((a, b) => a.distSq - b.distSq);

    // Build inner chunks immediately, queue outer fringe so startup stays snappy
    const immediateCount = Math.min(coords.length, 37);
    for (let i = 0; i < immediateCount; i++) {
      this.createChunk(coords[i].cx, coords[i].cz);
    }
    for (let i = immediateCount; i < coords.length; i++) {
      this.buildQueue.push(coords[i]);
    }
  }

  public update(x: number, z: number, time: number, dt: number): void {
    const centerCx = Math.floor(x / CHUNK_SIZE);
    const centerCz = Math.floor(z / CHUNK_SIZE);

    if (centerCx !== this.lastCenterX || centerCz !== this.lastCenterZ) {
      this.lastCenterX = centerCx;
      this.lastCenterZ = centerCz;

      const maxKeepSq = (this.chunkRadius + 1) * (this.chunkRadius + 1) + 2;
      for (const [key, chunk] of this.chunks.entries()) {
        const dx = chunk.cx - centerCx;
        const dz = chunk.cz - centerCz;
        if (dx * dx + dz * dz > maxKeepSq) {
          this.disposeChunk(chunk);
          this.chunks.delete(key);
        }
      }

      this.buildQueue.length = 0;
      const maxBuildSq = this.chunkRadius * this.chunkRadius + 1;
      for (let dz = -this.chunkRadius; dz <= this.chunkRadius; dz++) {
        for (let dx = -this.chunkRadius; dx <= this.chunkRadius; dx++) {
          const distSq = dx * dx + dz * dz;
          if (distSq <= maxBuildSq) {
            const cx = centerCx + dx;
            const cz = centerCz + dz;
            if (!this.chunks.has(this.keyOf(cx, cz))) {
              this.buildQueue.push({ cx, cz, distSq });
            }
          }
        }
      }
      this.buildQueue.sort((a, b) => a.distSq - b.distSq);
    }

    // Stream queued chunks incrementally to avoid frame stutters
    let built = 0;
    while (this.buildQueue.length > 0 && built < this.maxBuildsPerFrame) {
      const next = this.buildQueue.shift()!;
      if (!this.chunks.has(this.keyOf(next.cx, next.cz))) {
        this.createChunk(next.cx, next.cz);
        built++;
      }
    }

    // Animate spinning wind turbines & lighthouse beacon strobes
    this.propBuilder.update(time, dt);
  }

  private createChunk(cx: number, cz: number): void {
    const key = this.keyOf(cx, cz);
    const segs = this.chunkSegments;
    const vertsPerSide = segs + 1;
    const vertexCount = vertsPerSide * vertsPerSide;

    const positions = new Float32Array(vertexCount * 3);
    const normals = new Float32Array(vertexCount * 3);
    const colors = new Float32Array(vertexCount * 3);
    const uvs = new Float32Array(vertexCount * 2);

    const originX = cx * CHUNK_SIZE;
    const originZ = cz * CHUNK_SIZE;
    const step = CHUNK_SIZE / segs;

    const tmpColor = new THREE.Color();
    const tmpRock = new THREE.Color();

    let vIdx = 0;
    let maxH = -999;

    for (let iz = 0; iz <= segs; iz++) {
      const wz = originZ + iz * step;
      for (let ix = 0; ix <= segs; ix++) {
        const wx = originX + ix * step;
        const h = sampleTerrainHeight(wx, wz);
        if (h > maxH) maxH = h;

        const [nx, ny, nz] = sampleTerrainNormal(wx, wz, Math.max(3.5, step * 0.6));
        const slope = 1 - ny; // 0 flat -> 1 vertical cliff
        const tint = (hash2(Math.round(wx * 0.25), Math.round(wz * 0.25), 7) - 0.5) * 0.06;

        positions[vIdx * 3] = wx;
        positions[vIdx * 3 + 1] = h;
        positions[vIdx * 3 + 2] = wz;

        normals[vIdx * 3] = nx;
        normals[vIdx * 3 + 1] = ny;
        normals[vIdx * 3 + 2] = nz;

        uvs[vIdx * 2] = ix / segs;
        uvs[vIdx * 2 + 1] = iz / segs;

        // Biome color blending based on altitude and slope
        if (h < SEA_LEVEL - 8) {
          tmpColor.copy(C_DEEP_BED);
        } else if (h < SEA_LEVEL + 0.5) {
          const t = THREE.MathUtils.clamp((h - (SEA_LEVEL - 8)) / 8.5, 0, 1);
          tmpColor.copy(C_DEEP_BED).lerp(C_SHALLOW_SAND, t);
        } else if (h < SEA_LEVEL + 5.2) {
          const t = THREE.MathUtils.clamp((h - (SEA_LEVEL + 0.5)) / 4.7, 0, 1);
          tmpColor.copy(C_WET_SAND).lerp(C_DRY_SAND, t);
        } else if (h < 34) {
          const t = THREE.MathUtils.clamp((h - 5.2) / 14, 0, 1);
          tmpColor.copy(C_DRY_SAND).lerp(C_MEADOW, t);
        } else if (h < 82) {
          const t = THREE.MathUtils.clamp((h - 34) / 36, 0, 1);
          tmpColor.copy(C_MEADOW).lerp(C_FOREST, t * 0.72);
        } else if (h < 124) {
          const t = THREE.MathUtils.clamp((h - 82) / 42, 0, 1);
          tmpColor.copy(C_FOREST).lerp(C_ALPINE, t);
        } else {
          const t = THREE.MathUtils.clamp((h - 124) / 38, 0, 1);
          tmpColor.copy(C_ALPINE).lerp(C_SNOW, t);
        }

        // Exposed rock on steep slopes
        if (h > SEA_LEVEL + 2) {
          const cliffAmt = THREE.MathUtils.smoothstep(slope, 0.22, 0.48);
          if (cliffAmt > 0.01) {
            tmpRock.copy(C_CLIFF).lerp(C_DARK_CLIFF, THREE.MathUtils.clamp((slope - 0.3) * 2.2, 0, 1));
            tmpColor.lerp(tmpRock, cliffAmt * 0.94);
          }
        }

        // Crisp snowcaps on flat high peaks
        if (h > 112 && slope < 0.34) {
          const snowAmt =
            THREE.MathUtils.smoothstep(h, 112, 146) * (1 - THREE.MathUtils.smoothstep(slope, 0.2, 0.36));
          tmpRock.copy(C_SNOW_SHADE).lerp(C_SNOW, THREE.MathUtils.clamp(ny, 0, 1));
          tmpColor.lerp(tmpRock, snowAmt * 0.96);
        }

        // Subtle deterministic grain & valley darkening for strong depth perception
        const ao = THREE.MathUtils.clamp(0.86 + ny * 0.14, 0.8, 1.0);
        colors[vIdx * 3] = THREE.MathUtils.clamp((tmpColor.r + tint) * ao, 0, 1);
        colors[vIdx * 3 + 1] = THREE.MathUtils.clamp((tmpColor.g + tint) * ao, 0, 1);
        colors[vIdx * 3 + 2] = THREE.MathUtils.clamp((tmpColor.b + tint) * ao, 0, 1);
        vIdx++;
      }
    }

    const indices = new Uint32Array(segs * segs * 6);
    let idx = 0;
    for (let iz = 0; iz < segs; iz++) {
      for (let ix = 0; ix < segs; ix++) {
        const a = iz * vertsPerSide + ix;
        const b = a + 1;
        const c = a + vertsPerSide;
        const d = c + 1;
        indices[idx++] = a;
        indices[idx++] = c;
        indices[idx++] = b;
        indices[idx++] = b;
        indices[idx++] = c;
        indices[idx++] = d;
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeBoundingSphere();

    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.receiveShadow = true;
    mesh.castShadow = false; // Keeps shadow pass super fast on MacBooks

    const chunkGroup = new THREE.Group();
    chunkGroup.add(mesh);

    // Populate stylized pine trees, rocks, coastal lighthouses, and wind turbines on land chunks
    if (maxH > SEA_LEVEL + 3.5 && this.propDensity > 0) {
      const props = this.propBuilder.populateChunk(key, cx, cz, this.propDensity);
      if (props) chunkGroup.add(props);
    }

    this.group.add(chunkGroup);
    this.chunks.set(key, { key, cx, cz, group: chunkGroup, mesh, geometry });
  }
}
