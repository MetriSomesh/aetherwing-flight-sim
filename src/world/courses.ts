import * as THREE from 'three';
import { sampleGroundHeight } from '../core/noise.ts';
import type { CourseId } from '../core/types.ts';

export interface GateDef {
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  radius: number;
}

export interface CourseDefinition {
  id: CourseId;
  name: string;
  description: string;
  medals: {
    platinum: number;
    gold: number;
    silver: number;
    bronze: number;
  };
  spawnPos: THREE.Vector3;
  spawnYaw: number;
  gates: GateDef[];
}

function buildGateChain(points: Array<[number, number, number]>, radius = 26): GateDef[] {
  const gates: GateDef[] = [];
  const raw = points.map(([x, clearance, z]) => {
    const g = sampleGroundHeight(x, z);
    return new THREE.Vector3(x, Math.max(g + clearance, clearance), z);
  });

  for (let i = 0; i < raw.length; i++) {
    const prev = raw[Math.max(0, i - 1)];
    const next = raw[Math.min(raw.length - 1, i + 1)];
    const tangent = new THREE.Vector3().subVectors(next, prev).normalize();
    gates.push({ position: raw[i], tangent, radius });
  }
  return gates;
}

export function createCourses(): Record<CourseId, CourseDefinition> {
  return {
    coastal: {
      id: 'coastal',
      name: 'Coastal Sprint',
      description: 'Fast low-altitude skims over the turquoise launch bay and headlands.',
      medals: { platinum: 42, gold: 50, silver: 60, bronze: 74 },
      spawnPos: new THREE.Vector3(0, 74, 100),
      spawnYaw: 0,
      gates: buildGateChain(
        [
          [0, 56, -180],
          [80, 48, -460],
          [240, 42, -740],
          [160, 58, -1080],
          [-120, 72, -1340],
          [-380, 66, -1100],
          [-440, 46, -740],
          [-260, 48, -440],
          [0, 68, -280],
          [0, 72, -620],
        ],
        28
      ),
    },
    alpine: {
      id: 'alpine',
      name: 'Alpine Ridge Run',
      description: 'Thread mountain passes, dive through canyons, and ride thermal ridges.',
      medals: { platinum: 52, gold: 62, silver: 75, bronze: 92 },
      spawnPos: new THREE.Vector3(-40, 128, 80),
      spawnYaw: 0.1,
      gates: buildGateChain(
        [
          [-110, 72, -260],
          [-320, 78, -560],
          [-560, 68, -820],
          [-420, 86, -1180],
          [-140, 92, -1490],
          [140, 84, -1720],
          [420, 72, -1440],
          [560, 66, -1040],
          [460, 64, -680],
          [190, 58, -440],
          [-20, 74, -220],
          [-180, 95, -520],
        ],
        26
      ),
    },
    spiral: {
      id: 'spiral',
      name: 'Sky Citadel Spiral',
      description: 'High-G climbing corkscrew gates above the cloud deck and steep dive finish.',
      medals: { platinum: 56, gold: 66, silver: 80, bronze: 98 },
      spawnPos: new THREE.Vector3(0, 145, 90),
      spawnYaw: 0,
      gates: buildGateChain(
        [
          [0, 130, -240],
          [220, 155, -520],
          [420, 185, -820],
          [260, 218, -1160],
          [-40, 245, -1320],
          [-340, 265, -1120],
          [-380, 275, -780],
          [-140, 250, -560],
          [120, 200, -760],
          [20, 130, -1080],
          [-120, 64, -1380],
          [0, 52, -1720],
        ],
        27
      ),
    },
  };
}

export class CourseRenderer {
  public readonly group = new THREE.Group();
  private gateMeshes: Array<{
    container: THREE.Group;
    ringMat: THREE.MeshStandardMaterial;
    innerRing: THREE.Mesh;
    halo: THREE.Mesh;
    haloMat: THREE.MeshBasicMaterial;
    beacon: THREE.Mesh;
  }> = [];
  private ribbon: THREE.Line | null = null;
  private course: CourseDefinition | null = null;
  private ringGeo = new THREE.TorusGeometry(1, 0.065, 14, 48);
  private innerGeo = new THREE.TorusGeometry(0.84, 0.018, 8, 40);
  private haloGeo = new THREE.RingGeometry(0.88, 1.15, 48);
  private beaconGeo = new THREE.CylinderGeometry(0.55, 0.9, 140, 8, 1, true);

  public loadCourse(course: CourseDefinition, active: boolean): void {
    this.clear();
    this.course = course;
    this.group.visible = active;
    if (!active) return;

    const linePts: THREE.Vector3[] = [];
    for (let i = 0; i < course.gates.length; i++) {
      const gate = course.gates[i];
      linePts.push(gate.position.clone());

      const container = new THREE.Group();
      container.position.copy(gate.position);
      const lookTarget = gate.position.clone().add(gate.tangent);
      container.lookAt(lookTarget);

      const ringMat = new THREE.MeshStandardMaterial({
        color: 0x38e8ff,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.95,
        roughness: 0.2,
        metalness: 0.75,
      });

      const ring = new THREE.Mesh(this.ringGeo, ringMat);
      ring.scale.setScalar(gate.radius);
      container.add(ring);

      const innerRing = new THREE.Mesh(
        this.innerGeo,
        new THREE.MeshBasicMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.65,
        })
      );
      innerRing.scale.setScalar(gate.radius);
      container.add(innerRing);

      const haloMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.14,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const halo = new THREE.Mesh(this.haloGeo, haloMat);
      halo.scale.setScalar(gate.radius);
      container.add(halo);

      // Subtle vertical sky beam for readability from far away
      const beacon = new THREE.Mesh(
        this.beaconGeo,
        new THREE.MeshBasicMaterial({
          color: 0xffd166,
          transparent: true,
          opacity: 0.18,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      beacon.position.set(0, 70, 0);
      // Orient beacon straight up in world space regardless of ring tilt
      const beaconWrapper = new THREE.Group();
      beaconWrapper.position.copy(gate.position);
      beaconWrapper.add(beacon);

      this.group.add(container);
      this.group.add(beaconWrapper);
      this.gateMeshes.push({ container, ringMat, innerRing, halo, haloMat, beacon });
    }

    // Smooth translucent flight-path guide curve connecting gates
    const curve = new THREE.CatmullRomCurve3(linePts);
    const sampled = curve.getPoints(course.gates.length * 14);
    const lineGeo = new THREE.BufferGeometry().setFromPoints(sampled);
    const lineMat = new THREE.LineBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.34,
    });
    this.ribbon = new THREE.Line(lineGeo, lineMat);
    this.group.add(this.ribbon);
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  public clear(): void {
    while (this.group.children.length > 0) {
      this.group.remove(this.group.children[0]);
    }
    for (const gm of this.gateMeshes) {
      gm.ringMat.dispose();
      (gm.innerRing.material as THREE.Material).dispose();
      gm.haloMat.dispose();
      (gm.beacon.material as THREE.Material).dispose();
    }
    this.gateMeshes.length = 0;
    if (this.ribbon) {
      this.ribbon.geometry.dispose();
      (this.ribbon.material as THREE.Material).dispose();
      this.ribbon = null;
    }
    this.course = null;
  }

  public update(time: number, activeIndex: number, finished: boolean): void {
    if (!this.group.visible || !this.course) return;
    const pulse = 0.5 + 0.5 * Math.sin(time * 5.2);

    for (let i = 0; i < this.gateMeshes.length; i++) {
      const gm = this.gateMeshes[i];
      const isActive = !finished && i === activeIndex;
      const isNext = !finished && i === activeIndex + 1;
      const isCleared = finished || i < activeIndex;

      if (isActive) {
        gm.ringMat.color.setHex(0xffd166);
        gm.ringMat.emissive.setHex(0xff8c00);
        gm.ringMat.emissiveIntensity = 1.4 + pulse * 0.9;
        gm.haloMat.color.setHex(0xffd166);
        gm.haloMat.opacity = 0.22 + pulse * 0.16;
        gm.innerRing.rotation.z = time * 1.4;
        gm.beacon.visible = true;
        gm.container.scale.setScalar(1 + pulse * 0.04);
      } else if (isNext) {
        gm.ringMat.color.setHex(0x38e8ff);
        gm.ringMat.emissive.setHex(0x0284c7);
        gm.ringMat.emissiveIntensity = 0.78;
        gm.haloMat.color.setHex(0x38bdf8);
        gm.haloMat.opacity = 0.12;
        gm.innerRing.rotation.z = -time * 0.6;
        gm.beacon.visible = false;
        gm.container.scale.setScalar(1);
      } else if (isCleared) {
        gm.ringMat.color.setHex(0x34d399);
        gm.ringMat.emissive.setHex(0x059669);
        gm.ringMat.emissiveIntensity = 0.35;
        gm.haloMat.opacity = 0.03;
        gm.beacon.visible = false;
        gm.container.scale.setScalar(0.96);
      } else {
        gm.ringMat.color.setHex(0x7dd3fc);
        gm.ringMat.emissive.setHex(0x0369a1);
        gm.ringMat.emissiveIntensity = 0.48;
        gm.haloMat.opacity = 0.08;
        gm.beacon.visible = false;
        gm.container.scale.setScalar(1);
      }
    }
  }
}
