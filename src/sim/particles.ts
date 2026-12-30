import * as THREE from 'three';

const MAX_PARTICLES = 560;

interface ParticleData {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  r: number;
  g: number;
  b: number;
}

function createSoftParticleTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size / 2;
    const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.72)');
    grad.addColorStop(0.62, 'rgba(255, 255, 255, 0.18)');
    grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export class ParticleSystem {
  public readonly points: THREE.Points;
  private readonly particles: ParticleData[] = [];
  private readonly positions = new Float32Array(MAX_PARTICLES * 3);
  private readonly colors = new Float32Array(MAX_PARTICLES * 3);
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.PointsMaterial;
  private readonly spriteTex: THREE.CanvasTexture;
  private cursor = 0;
  private budgetScale = 1.0;

  constructor() {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: -9999,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        r: 1,
        g: 1,
        b: 1,
      });
      this.positions[i * 3 + 1] = -9999;
    }

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));

    this.spriteTex = createSoftParticleTexture();
    this.material = new THREE.PointsMaterial({
      size: 2.0,
      map: this.spriteTex,
      alphaMap: this.spriteTex,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
  }

  public setBudgetScale(scale: number): void {
    this.budgetScale = THREE.MathUtils.clamp(scale, 0.35, 1.0);
  }

  private spawn(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    r: number,
    g: number,
    b: number
  ): void {
    const p = this.particles[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_PARTICLES;
    p.active = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.life = 0;
    p.maxLife = life;
    p.r = r;
    p.g = g;
    p.b = b;
  }

  public emitBurst(x: number, y: number, z: number, count: number, colorHex: number, speed = 28): void {
    const n = Math.max(4, Math.round(count * this.budgetScale));
    const c = new THREE.Color(colorHex);
    for (let i = 0; i < n; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      const sp = speed * (0.45 + Math.random() * 0.9);
      this.spawn(
        x,
        y,
        z,
        Math.sin(phi) * Math.cos(theta) * sp,
        Math.cos(phi) * sp * 0.8 + 4,
        Math.sin(phi) * Math.sin(theta) * sp,
        0.45 + Math.random() * 0.55,
        c.r * 0.85,
        c.g * 0.85,
        c.b * 0.85
      );
    }
  }

  public emitExhaust(x: number, y: number, z: number, dirX: number, dirY: number, dirZ: number, boost: boolean): void {
    // Emit crisp supersonic plasma sparks from both nozzles during nitro
    if (Math.random() > this.budgetScale * (boost ? 0.8 : 0.22)) return;
    const spread = boost ? 1.8 : 0.65;
    const speed = boost ? 22 : 9;
    const side = Math.random() > 0.5 ? 0.5 : -0.5;
    const len = Math.max(0.001, Math.hypot(dirX, dirZ));
    const rx = (-dirZ / len) * side;
    const rz = (dirX / len) * side;

    const hotSpark = boost && Math.random() > 0.42;
    this.spawn(
      x + rx + (Math.random() - 0.5) * 0.14,
      y + (Math.random() - 0.5) * 0.14,
      z + rz + (Math.random() - 0.5) * 0.14,
      -dirX * speed + (Math.random() - 0.5) * spread,
      -dirY * speed + (Math.random() - 0.5) * spread,
      -dirZ * speed + (Math.random() - 0.5) * spread,
      boost ? 0.26 : 0.14,
      hotSpark ? 1.0 : 0.34,
      hotSpark ? 0.66 : 0.86,
      hotSpark ? 0.24 : 1.0
    );
  }

  public emitWaterSpray(x: number, z: number, vx: number, vz: number): void {
    if (Math.random() > this.budgetScale * 0.72) return;
    this.spawn(
      x + (Math.random() - 0.5) * 8,
      0.8 + Math.random() * 1.3,
      z + (Math.random() - 0.5) * 8,
      vx * 0.2 + (Math.random() - 0.5) * 12,
      5 + Math.random() * 10,
      vz * 0.2 + (Math.random() - 0.5) * 12,
      0.42 + Math.random() * 0.3,
      0.55,
      0.74,
      0.86
    );
  }

  public update(dt: number): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.positions[i * 3 + 1] = -9999;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= 1 - dt * 1.8;
      p.vy *= 1 - dt * 1.5;
      p.vz *= 1 - dt * 1.8;

      const fade = Math.pow(1 - p.life / p.maxLife, 1.5);
      this.positions[i * 3] = p.x;
      this.positions[i * 3 + 1] = p.y;
      this.positions[i * 3 + 2] = p.z;
      this.colors[i * 3] = p.r * fade;
      this.colors[i * 3 + 1] = p.g * fade;
      this.colors[i * 3 + 2] = p.b * fade;
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.color.needsUpdate = true;
  }

  public clear(): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles[i].active = false;
      this.positions[i * 3 + 1] = -9999;
    }
    this.geometry.attributes.position.needsUpdate = true;
  }
}
