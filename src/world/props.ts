import * as THREE from 'three';
import { hash2, sampleTerrainHeight, sampleTerrainNormal } from '../core/noise.ts';
import { CHUNK_SIZE, SEA_LEVEL } from '../core/types.ts';

interface TurbineAnim {
  rotor: THREE.Group;
  speed: number;
  phase: number;
}

interface BeaconAnim {
  lightBeam: THREE.Group;
  phase: number;
}

export class TerrainPropBuilder {
  private readonly pineTrunkGeo: THREE.CylinderGeometry;
  private readonly pineTier1Geo: THREE.ConeGeometry;
  private readonly pineTier2Geo: THREE.ConeGeometry;
  private readonly rockGeo: THREE.DodecahedronGeometry;
  private readonly towerGeo: THREE.CylinderGeometry;
  private readonly towerTopGeo: THREE.CylinderGeometry;
  private readonly lanternGeo: THREE.CylinderGeometry;
  private readonly beamGeo: THREE.ConeGeometry;
  private readonly mastGeo: THREE.CylinderGeometry;
  private readonly hubGeo: THREE.SphereGeometry;
  private readonly bladeGeo: THREE.BoxGeometry;

  private readonly trunkMat: THREE.MeshStandardMaterial;
  private readonly pineMat: THREE.MeshStandardMaterial;
  private readonly rockMat: THREE.MeshStandardMaterial;
  private readonly towerMat: THREE.MeshStandardMaterial;
  private readonly towerAccentMat: THREE.MeshStandardMaterial;
  private readonly lanternMat: THREE.MeshBasicMaterial;
  private readonly beamMat: THREE.MeshBasicMaterial;
  private readonly turbineMat: THREE.MeshStandardMaterial;

  private readonly turbinesByChunk = new Map<string, TurbineAnim[]>();
  private readonly beaconsByChunk = new Map<string, BeaconAnim[]>();
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();

  constructor() {
    this.pineTrunkGeo = new THREE.CylinderGeometry(0.45, 0.72, 4.2, 5);
    this.pineTrunkGeo.translate(0, 2.1, 0);

    this.pineTier1Geo = new THREE.ConeGeometry(3.8, 7.6, 6);
    this.pineTier1Geo.translate(0, 6.2, 0);

    this.pineTier2Geo = new THREE.ConeGeometry(2.7, 6.4, 6);
    this.pineTier2Geo.translate(0, 10.6, 0);

    this.rockGeo = new THREE.DodecahedronGeometry(2.8, 0);

    this.towerGeo = new THREE.CylinderGeometry(2.0, 3.3, 24, 10);
    this.towerGeo.translate(0, 12, 0);
    this.towerTopGeo = new THREE.CylinderGeometry(2.4, 2.1, 2.8, 10);
    this.towerTopGeo.translate(0, 25, 0);
    this.lanternGeo = new THREE.CylinderGeometry(1.5, 1.5, 3.2, 8);
    this.lanternGeo.translate(0, 27.6, 0);
    this.beamGeo = new THREE.ConeGeometry(7.5, 42, 10, 1, true);
    this.beamGeo.rotateX(Math.PI / 2);
    this.beamGeo.translate(0, 0, 21);

    this.mastGeo = new THREE.CylinderGeometry(0.65, 1.35, 34, 8);
    this.mastGeo.translate(0, 17, 0);
    this.hubGeo = new THREE.SphereGeometry(1.3, 8, 8);
    this.bladeGeo = new THREE.BoxGeometry(0.85, 15.5, 0.28);
    this.bladeGeo.translate(0, 7.75, 0);

    this.trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.95 });
    this.pineMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0.0 });
    this.rockMat = new THREE.MeshStandardMaterial({ color: 0x6f757c, roughness: 0.94, metalness: 0.04 });
    this.towerMat = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.72 });
    this.towerAccentMat = new THREE.MeshStandardMaterial({ color: 0xd9483b, roughness: 0.65 });
    this.lanternMat = new THREE.MeshBasicMaterial({ color: 0xfff3b0 });
    this.beamMat = new THREE.MeshBasicMaterial({
      color: 0xffe082,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.turbineMat = new THREE.MeshStandardMaterial({ color: 0xeef3f8, roughness: 0.42, metalness: 0.12 });
  }

  public populateChunk(key: string, cx: number, cz: number, density: number): THREE.Group | null {
    const group = new THREE.Group();
    const originX = cx * CHUNK_SIZE;
    const originZ = cz * CHUNK_SIZE;

    const treeMatrices: THREE.Matrix4[] = [];
    const treeColors: THREE.Color[] = [];
    const rockMatrices: THREE.Matrix4[] = [];

    // Pine forests & alpine boulders
    const treeAttempts = Math.round(48 * density);
    for (let i = 0; i < treeAttempts; i++) {
      const rx = hash2(cx * 97 + i, cz * 53 - i, 101);
      const rz = hash2(cx * 41 - i, cz * 89 + i, 202);
      const wx = originX + rx * CHUNK_SIZE;
      const wz = originZ + rz * CHUNK_SIZE;
      const h = sampleTerrainHeight(wx, wz);

      if (h > SEA_LEVEL + 6.5 && h < 98) {
        const [, ny] = sampleTerrainNormal(wx, wz, 4);
        if (ny > 0.78) {
          const s = 0.85 + hash2(cx + i * 3, cz - i * 5, 303) * 0.9;
          this.tmpPos.set(wx, h - 0.6, wz);
          this.tmpEuler.set(0, hash2(i, cx + cz, 404) * Math.PI * 2, 0);
          this.tmpQuat.setFromEuler(this.tmpEuler);
          this.tmpScale.set(s, s * (0.9 + rx * 0.3), s);
          this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
          treeMatrices.push(this.tmpMat.clone());

          const hueShift = (hash2(cx - i, cz + i, 505) - 0.5) * 0.06;
          this.tmpColor.setHSL(0.32 + hueShift, 0.42, 0.21 + (h / 120) * 0.07);
          treeColors.push(this.tmpColor.clone());
        }
      } else if (h > SEA_LEVEL + 4 && h < 142 && hash2(cx + i, cz + i, 606) > 0.72) {
        const s = 0.7 + hash2(i * 7, cx * 3 + cz, 707) * 1.9;
        this.tmpPos.set(wx, h - 0.9, wz);
        this.tmpEuler.set(rx * 1.2, rz * 6.28, rx * 0.9);
        this.tmpQuat.setFromEuler(this.tmpEuler);
        this.tmpScale.set(s * 1.2, s * 0.85, s);
        this.tmpMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);
        rockMatrices.push(this.tmpMat.clone());
      }
    }

    if (treeMatrices.length > 0) {
      const trunks = new THREE.InstancedMesh(this.pineTrunkGeo, this.trunkMat, treeMatrices.length);
      const tier1 = new THREE.InstancedMesh(this.pineTier1Geo, this.pineMat, treeMatrices.length);
      const tier2 = new THREE.InstancedMesh(this.pineTier2Geo, this.pineMat, treeMatrices.length);
      for (let i = 0; i < treeMatrices.length; i++) {
        trunks.setMatrixAt(i, treeMatrices[i]);
        tier1.setMatrixAt(i, treeMatrices[i]);
        tier2.setMatrixAt(i, treeMatrices[i]);
        tier1.setColorAt(i, treeColors[i]);
        tier2.setColorAt(i, treeColors[i]);
      }
      trunks.instanceMatrix.needsUpdate = true;
      tier1.instanceMatrix.needsUpdate = true;
      tier2.instanceMatrix.needsUpdate = true;
      if (tier1.instanceColor) tier1.instanceColor.needsUpdate = true;
      if (tier2.instanceColor) tier2.instanceColor.needsUpdate = true;
      group.add(trunks, tier1, tier2);
    }

    if (rockMatrices.length > 0) {
      const rocks = new THREE.InstancedMesh(this.rockGeo, this.rockMat, rockMatrices.length);
      for (let i = 0; i < rockMatrices.length; i++) {
        rocks.setMatrixAt(i, rockMatrices[i]);
      }
      rocks.instanceMatrix.needsUpdate = true;
      group.add(rocks);
    }

    // Occasional dramatic coastal lighthouse with rotating beam
    const landmarkRoll = hash2(cx, cz, 909);
    if (landmarkRoll > 0.78) {
      const lx = originX + (0.25 + hash2(cx, cz, 911) * 0.5) * CHUNK_SIZE;
      const lz = originZ + (0.25 + hash2(cx, cz, 913) * 0.5) * CHUNK_SIZE;
      const lh = sampleTerrainHeight(lx, lz);
      const [, ny] = sampleTerrainNormal(lx, lz, 4);
      if (lh > SEA_LEVEL + 4 && lh < 38 && ny > 0.84) {
        const tower = new THREE.Group();
        tower.position.set(lx, lh - 0.8, lz);
        tower.add(new THREE.Mesh(this.towerGeo, this.towerMat));
        tower.add(new THREE.Mesh(this.towerTopGeo, this.towerAccentMat));
        tower.add(new THREE.Mesh(this.lanternGeo, this.lanternMat));

        const beamHolder = new THREE.Group();
        beamHolder.position.set(0, 27.6, 0);
        const b1 = new THREE.Mesh(this.beamGeo, this.beamMat);
        const b2 = new THREE.Mesh(this.beamGeo, this.beamMat);
        b2.rotation.y = Math.PI;
        beamHolder.add(b1, b2);
        tower.add(beamHolder);

        group.add(tower);
        const list = this.beaconsByChunk.get(key) ?? [];
        list.push({ lightBeam: beamHolder, phase: landmarkRoll * Math.PI * 2 });
        this.beaconsByChunk.set(key, list);
      } else if (lh > 46 && lh < 118 && ny > 0.8) {
        // Hilltop wind turbine landmark
        const turb = new THREE.Group();
        turb.position.set(lx, lh - 0.6, lz);
        turb.rotation.y = 0.65 + (landmarkRoll - 0.78) * 3.0;
        turb.add(new THREE.Mesh(this.mastGeo, this.turbineMat));

        const hub = new THREE.Mesh(this.hubGeo, this.turbineMat);
        hub.position.set(0, 34, 1.0);
        turb.add(hub);

        const rotor = new THREE.Group();
        rotor.position.set(0, 34, 1.7);
        for (let b = 0; b < 3; b++) {
          const bladeWrap = new THREE.Group();
          bladeWrap.rotation.z = (b / 3) * Math.PI * 2;
          bladeWrap.add(new THREE.Mesh(this.bladeGeo, this.turbineMat));
          rotor.add(bladeWrap);
        }
        turb.add(rotor);
        group.add(turb);

        const list = this.turbinesByChunk.get(key) ?? [];
        list.push({ rotor, speed: 1.4 + (landmarkRoll - 0.78) * 4.5, phase: landmarkRoll * 12 });
        this.turbinesByChunk.set(key, list);
      }
    }

    return group.children.length > 0 ? group : null;
  }

  public releaseChunk(key: string): void {
    this.turbinesByChunk.delete(key);
    this.beaconsByChunk.delete(key);
  }

  public update(time: number, dt: number): void {
    for (const list of this.turbinesByChunk.values()) {
      for (let i = 0; i < list.length; i++) {
        list[i].rotor.rotation.z -= list[i].speed * dt;
      }
    }
    for (const list of this.beaconsByChunk.values()) {
      for (let i = 0; i < list.length; i++) {
        list[i].lightBeam.rotation.y = time * 1.1 + list[i].phase;
      }
    }
  }
}
