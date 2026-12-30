import * as THREE from 'three';

const TRAIL_POINTS = 48;

const PLUME_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

// GLSL ES 1.0 procedural afterburner plume with Mach shock diamonds & traveling plasma waves
const PLUME_FRAG = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  uniform float uTime;
  uniform float uBoost;
  uniform float uThrottle;
  uniform float uLayer; // 0 = outer sheath, 1 = inner shock-diamond core

  void main() {
    // Tip-to-root progress: 0 at nozzle exit -> 1 at exhaust tip
    float along = clamp(vUv.y, 0.0, 1.0);

    // Soft Fresnel edge so cones never show crisp polygonal silhouettes
    float fresnel = abs(dot(normalize(vNormalView), normalize(vViewDir)));
    float edgeFade = pow(clamp(fresnel, 0.0, 1.0), uLayer > 0.5 ? 0.9 : 1.55);

    // High-frequency supersonic flow ripple moving back along exhaust
    float flow = sin(along * 18.0 - uTime * (28.0 + uBoost * 24.0) + vUv.x * 6.28318);
    float flicker = 0.88 + 0.12 * sin(uTime * 47.0 + along * 8.0) * cos(uTime * 31.0);

    // Mach shock diamonds: sharp bright standing compression nodes along the plume
    float diamondFreq = mix(2.5, 4.5, uBoost);
    float diamonds = pow(max(0.0, sin(along * diamondFreq * 3.14159 - 0.55)), mix(6.0, 10.0, uBoost));
    float diamondFade = smoothstep(0.03, 0.14, along) * (1.0 - smoothstep(0.55, 0.96, along));

    // Smooth root & tip envelope
    float lengthFade = smoothstep(0.0, 0.07, along) * pow(max(0.0, 1.0 - along), uLayer > 0.5 ? 1.45 : 1.9);

    vec3 col;
    float alpha;
    if (uLayer > 0.5) {
      // Inner plasma core: cool cyan cruise -> white-hot cyan/violet shock diamonds in nitro
      vec3 cruiseCore = mix(vec3(0.75, 0.96, 1.0), vec3(0.12, 0.68, 1.0), along);
      vec3 nitroCore = mix(vec3(1.0, 0.97, 0.88), vec3(0.28, 0.82, 1.0), smoothstep(0.05, 0.72, along));
      nitroCore = mix(nitroCore, vec3(0.68, 0.36, 1.0), smoothstep(0.6, 1.0, along));
      col = mix(cruiseCore, nitroCore, uBoost);
      col += vec3(1.0, 0.92, 0.72) * diamonds * diamondFade * (0.45 + uBoost * 1.15);
      alpha = lengthFade * edgeFade * (0.48 + uBoost * 0.42 + diamonds * 0.35 * uBoost) * (0.85 + uThrottle * 0.25);
    } else {
      // Outer roaring sheath: sapphire cruise -> fierce amber-orange/electric-blue nitro envelope
      vec3 cruiseOuter = mix(vec3(0.12, 0.74, 1.0), vec3(0.04, 0.32, 0.85), along);
      vec3 nitroOuter = mix(vec3(0.32, 0.92, 1.0), vec3(1.0, 0.52, 0.14), smoothstep(0.14, 0.58, along));
      nitroOuter = mix(nitroOuter, vec3(0.72, 0.2, 0.95), smoothstep(0.66, 1.0, along));
      col = mix(cruiseOuter, nitroOuter, uBoost);
      col *= 0.85 + 0.18 * flow;
      alpha = lengthFade * edgeFade * (0.28 + uBoost * 0.42) * (0.65 + uThrottle * 0.4);
    }

    gl_FragColor = vec4(col * flicker, clamp(alpha, 0.0, 0.95));
  }
`;

interface ShockRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  maxAge: number;
  active: boolean;
}

export class AircraftModel {
  public readonly root = new THREE.Group();
  public readonly cockpitAnchor = new THREE.Vector3(0, 1.05, -1.6);
  public readonly wingtipLeft = new THREE.Vector3(-6.2, 0.05, 1.45);
  public readonly wingtipRight = new THREE.Vector3(6.2, 0.05, 1.45);

  private readonly visual = new THREE.Group();
  private readonly aileronL: THREE.Mesh;
  private readonly aileronR: THREE.Mesh;
  private readonly rudderL: THREE.Mesh;
  private readonly rudderR: THREE.Mesh;
  private readonly canardL: THREE.Mesh;
  private readonly canardR: THREE.Mesh;

  // Dual-layer procedural Mach shock-diamond afterburner plumes + glowing nozzle rims
  private readonly plumeOuterL: THREE.Mesh;
  private readonly plumeOuterR: THREE.Mesh;
  private readonly plumeCoreL: THREE.Mesh;
  private readonly plumeCoreR: THREE.Mesh;
  private readonly plumeOuterMat: THREE.ShaderMaterial;
  private readonly plumeCoreMat: THREE.ShaderMaterial;
  private readonly nozzleRimMat: THREE.MeshBasicMaterial;
  private readonly engineLight: THREE.PointLight;
  private readonly shockRings: ShockRing[] = [];
  private boostBlend = 0;
  private wasBoosting = false;
  private shockPulseCooldown = 0;

  private readonly strobeL: THREE.Mesh;
  private readonly strobeR: THREE.Mesh;
  private readonly strobeMat: THREE.MeshBasicMaterial;

  // Wingtip contrail ribbons in world space
  public readonly trailGroup = new THREE.Group();
  private readonly trailL: THREE.Line;
  private readonly trailR: THREE.Line;
  private readonly trailPosL = new Float32Array(TRAIL_POINTS * 3);
  private readonly trailPosR = new Float32Array(TRAIL_POINTS * 3);
  private readonly trailMat: THREE.LineBasicMaterial;
  private trailInitialized = false;
  private tmpWorldL = new THREE.Vector3();
  private tmpWorldR = new THREE.Vector3();

  constructor() {
    this.root.add(this.visual);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xeef2f7,
      roughness: 0.28,
      metalness: 0.35,
    });
    const darkMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.42,
      metalness: 0.55,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      emissive: 0x7c2d12,
      emissiveIntensity: 0.25,
      roughness: 0.32,
      metalness: 0.22,
    });
    const canopyMat = new THREE.MeshPhysicalMaterial({
      color: 0x0f2744,
      roughness: 0.08,
      metalness: 0.2,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      transparent: true,
      opacity: 0.78,
    });

    // Sleek sculpted fuselage pointing along -Z
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.92, 4.4, 14), bodyMat);
    nose.rotation.x = -Math.PI / 2;
    nose.scale.set(1.05, 1.0, 0.68);
    nose.position.set(0, 0.02, -4.4);
    nose.castShadow = true;
    this.visual.add(nose);

    const fuseMid = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 1.08, 4.8, 14), bodyMat);
    fuseMid.rotation.x = -Math.PI / 2;
    fuseMid.scale.set(1.12, 1.0, 0.68);
    fuseMid.position.set(0, 0.02, 0.1);
    fuseMid.castShadow = true;
    this.visual.add(fuseMid);

    // Orange racing livery dorsal spine stripe
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 7.6), accentMat);
    spine.position.set(0, 0.66, 0.1);
    this.visual.add(spine);

    // Bubble glass canopy
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.68, 18, 12), canopyMat);
    canopy.scale.set(0.92, 0.66, 2.55);
    canopy.position.set(0, 0.62, -1.7);
    this.visual.add(canopy);

    // Side air intakes
    const intakeGeo = new THREE.BoxGeometry(0.55, 0.48, 3.6);
    const intakeL = new THREE.Mesh(intakeGeo, darkMat);
    intakeL.position.set(-0.98, -0.1, -0.1);
    const intakeR = intakeL.clone();
    intakeR.position.x = 0.98;
    this.visual.add(intakeL, intakeR);

    // Swept main delta wings
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, -1.7);
    wingShape.lineTo(5.8, 1.0);
    wingShape.lineTo(5.5, 2.15);
    wingShape.lineTo(0, 1.9);
    wingShape.closePath();

    const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
      depth: 0.16,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.06,
      bevelSegments: 2,
    });
    wingGeo.rotateX(Math.PI / 2);

    const wingR = new THREE.Mesh(wingGeo, bodyMat);
    wingR.position.set(0.55, 0.02, 0.1);
    wingR.castShadow = true;
    this.visual.add(wingR);

    const wingL = new THREE.Mesh(wingGeo, bodyMat);
    wingL.scale.x = -1;
    wingL.position.set(-0.55, 0.02, 0.1);
    wingL.castShadow = true;
    this.visual.add(wingL);

    // Leading-edge wing stripes
    const stripeGeo = new THREE.BoxGeometry(4.6, 0.06, 0.32);
    const stripeR = new THREE.Mesh(stripeGeo, accentMat);
    stripeR.position.set(3.4, 0.12, 0.42);
    stripeR.rotation.y = -0.44;
    const stripeL = stripeR.clone();
    stripeL.position.x = -3.4;
    stripeL.rotation.y = 0.44;
    this.visual.add(stripeL, stripeR);

    // Canted winglets
    const wingletGeo = new THREE.BoxGeometry(0.12, 0.95, 1.15);
    const wlR = new THREE.Mesh(wingletGeo, accentMat);
    wlR.position.set(6.18, 0.38, 1.65);
    wlR.rotation.z = -0.25;
    const wlL = wlR.clone();
    wlL.position.x = -6.18;
    wlL.rotation.z = 0.25;
    this.visual.add(wlL, wlR);

    // Animated ailerons
    const ailGeo = new THREE.BoxGeometry(2.1, 0.09, 0.42);
    this.aileronR = new THREE.Mesh(ailGeo, darkMat);
    this.aileronR.position.set(3.7, -0.02, 2.02);
    this.aileronL = new THREE.Mesh(ailGeo, darkMat);
    this.aileronL.position.set(-3.7, -0.02, 2.02);
    this.visual.add(this.aileronL, this.aileronR);

    // Forward animated canards
    const canGeo = new THREE.BoxGeometry(1.45, 0.08, 0.62);
    this.canardR = new THREE.Mesh(canGeo, accentMat);
    this.canardR.position.set(1.22, 0.14, -2.95);
    this.canardR.rotation.y = -0.28;
    this.canardL = new THREE.Mesh(canGeo, accentMat);
    this.canardL.position.set(-1.22, 0.14, -2.95);
    this.canardL.rotation.y = 0.28;
    this.visual.add(this.canardL, this.canardR);

    // Twin canted vertical stabilizers + rudders
    const finShape = new THREE.Shape();
    finShape.moveTo(0, 0);
    finShape.lineTo(1.5, 0);
    finShape.lineTo(2.05, 1.85);
    finShape.lineTo(1.1, 1.85);
    finShape.closePath();

    const finGeo = new THREE.ExtrudeGeometry(finShape, {
      depth: 0.1,
      bevelEnabled: false,
    });
    finGeo.rotateY(Math.PI / 2);

    const finR = new THREE.Mesh(finGeo, bodyMat);
    finR.position.set(0.82, 0.28, 3.0);
    finR.rotation.z = -0.28;
    finR.castShadow = true;
    const finL = new THREE.Mesh(finGeo, bodyMat);
    finL.position.set(-0.92, 0.28, 3.0);
    finL.rotation.z = 0.28;
    finL.castShadow = true;
    this.visual.add(finL, finR);

    const rudGeo = new THREE.BoxGeometry(0.08, 1.25, 0.42);
    this.rudderR = new THREE.Mesh(rudGeo, accentMat);
    this.rudderR.position.set(1.18, 1.15, 3.1);
    this.rudderR.rotation.z = -0.28;
    this.rudderL = new THREE.Mesh(rudGeo, accentMat);
    this.rudderL.position.set(-1.18, 1.15, 3.1);
    this.rudderL.rotation.z = 0.28;
    this.visual.add(this.rudderL, this.rudderR);

    // Twin engine nozzles
    const nozGeo = new THREE.CylinderGeometry(0.36, 0.48, 0.9, 12);
    nozGeo.rotateX(Math.PI / 2);
    const nozL = new THREE.Mesh(nozGeo, darkMat);
    nozL.position.set(-0.5, -0.02, 2.75);
    const nozR = nozL.clone();
    nozR.position.x = 0.5;
    this.visual.add(nozL, nozR);

    // Glowing inner exhaust nozzle rims
    this.nozzleRimMat = new THREE.MeshBasicMaterial({
      color: 0x38e8ff,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const rimGeo = new THREE.TorusGeometry(0.32, 0.05, 8, 20);
    const rimL = new THREE.Mesh(rimGeo, this.nozzleRimMat);
    rimL.position.set(-0.5, -0.02, 3.16);
    const rimR = rimL.clone();
    rimR.position.x = 0.5;
    this.visual.add(rimL, rimR);

    // Dual-layer procedural Mach shock-diamond afterburner plumes
    this.plumeOuterMat = new THREE.ShaderMaterial({
      vertexShader: PLUME_VERT,
      fragmentShader: PLUME_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uBoost: { value: 0 },
        uThrottle: { value: 0.6 },
        uLayer: { value: 0 },
      },
    });
    this.plumeCoreMat = new THREE.ShaderMaterial({
      vertexShader: PLUME_VERT,
      fragmentShader: PLUME_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uTime: { value: 0 },
        uBoost: { value: 0 },
        uThrottle: { value: 0.6 },
        uLayer: { value: 1 },
      },
    });

    // Tapered open-ended nozzle plumes (wide base at z=0 / uv.y=0 -> narrow tip at +Z / uv.y=1)
    const outerGeo = new THREE.CylinderGeometry(0.06, 0.35, 3.2, 20, 1, true);
    outerGeo.rotateX(Math.PI / 2);
    outerGeo.translate(0, 0, 1.6);

    const coreGeo = new THREE.CylinderGeometry(0.03, 0.22, 2.5, 16, 1, true);
    coreGeo.rotateX(Math.PI / 2);
    coreGeo.translate(0, 0, 1.25);

    this.plumeOuterL = new THREE.Mesh(outerGeo, this.plumeOuterMat);
    this.plumeOuterL.position.set(-0.5, -0.02, 3.12);
    this.plumeOuterR = new THREE.Mesh(outerGeo, this.plumeOuterMat);
    this.plumeOuterR.position.set(0.5, -0.02, 3.12);

    this.plumeCoreL = new THREE.Mesh(coreGeo, this.plumeCoreMat);
    this.plumeCoreL.position.set(-0.5, -0.02, 3.12);
    this.plumeCoreR = new THREE.Mesh(coreGeo, this.plumeCoreMat);
    this.plumeCoreR.position.set(0.5, -0.02, 3.12);

    this.visual.add(this.plumeOuterL, this.plumeOuterR, this.plumeCoreL, this.plumeCoreR);

    // Expanding supersonic Mach shockwave vapor rings (pooled, zero runtime allocs)
    const shockGeo = new THREE.RingGeometry(0.75, 1.0, 32);
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x93f5ff,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(shockGeo, mat);
      mesh.visible = false;
      this.visual.add(mesh);
      this.shockRings.push({ mesh, mat, age: 0, maxAge: 0.42, active: false });
    }

    this.engineLight = new THREE.PointLight(0x38e8ff, 0.45, 14, 2.0);
    this.engineLight.position.set(0, 0.05, 4.1);
    this.visual.add(this.engineLight);

    // Navigation wingtip lights (Red left, Green right + flashing white strobe)
    const navGeo = new THREE.SphereGeometry(0.11, 8, 8);
    const navL = new THREE.Mesh(navGeo, new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
    navL.position.set(-6.34, 0.85, 1.65);
    const navR = new THREE.Mesh(navGeo, new THREE.MeshBasicMaterial({ color: 0x34d399 }));
    navR.position.set(6.34, 0.85, 1.65);
    this.strobeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.strobeL = new THREE.Mesh(navGeo, this.strobeMat);
    this.strobeL.position.set(-6.34, 0.85, 1.85);
    this.strobeR = new THREE.Mesh(navGeo, this.strobeMat);
    this.strobeR.position.set(6.34, 0.85, 1.85);
    this.visual.add(navL, navR, this.strobeL, this.strobeR);

    // Wingtip contrail ribbons
    this.trailMat = new THREE.LineBasicMaterial({
      color: 0xe6f4ff,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    const geoL = new THREE.BufferGeometry();
    geoL.setAttribute('position', new THREE.BufferAttribute(this.trailPosL, 3));
    const geoR = new THREE.BufferGeometry();
    geoR.setAttribute('position', new THREE.BufferAttribute(this.trailPosR, 3));
    this.trailL = new THREE.Line(geoL, this.trailMat);
    this.trailR = new THREE.Line(geoR, this.trailMat);
    this.trailL.frustumCulled = false;
    this.trailR.frustumCulled = false;
    this.trailGroup.add(this.trailL, this.trailR);
  }

  public setCockpitVisibility(inCockpit: boolean): void {
    this.visual.visible = !inCockpit;
  }

  public resetTrails(): void {
    this.trailInitialized = false;
    this.wasBoosting = false;
    this.boostBlend = 0;
    for (const r of this.shockRings) {
      r.active = false;
      r.mesh.visible = false;
    }
  }

  private spawnShockRing(zOffset: number, isIgnition: boolean): void {
    const slot = this.shockRings.find((r) => !r.active) ?? this.shockRings[0];
    slot.active = true;
    slot.age = 0;
    slot.maxAge = isIgnition ? 0.48 : 0.34;
    slot.mesh.visible = true;
    slot.mesh.position.set(0, -0.02, zOffset);
    slot.mesh.scale.setScalar(isIgnition ? 0.9 : 0.65);
    slot.mat.color.setHex(isIgnition ? 0xffffff : 0x67e8f9);
    slot.mat.opacity = isIgnition ? 0.72 : 0.46;
  }

  public updateVisuals(
    time: number,
    dt: number,
    pitchInput: number,
    rollInput: number,
    yawInput: number,
    throttle: number,
    boosting: boolean,
    airspeed: number,
    gForce: number,
    inCloud: boolean,
    crashed: boolean
  ): void {
    // Animate control surfaces smoothly
    this.aileronL.rotation.x = THREE.MathUtils.lerp(this.aileronL.rotation.x, rollInput * 0.42, 0.25);
    this.aileronR.rotation.x = THREE.MathUtils.lerp(this.aileronR.rotation.x, -rollInput * 0.42, 0.25);
    this.canardL.rotation.x = THREE.MathUtils.lerp(this.canardL.rotation.x, -pitchInput * 0.34, 0.25);
    this.canardR.rotation.x = this.canardL.rotation.x;
    this.rudderL.rotation.y = THREE.MathUtils.lerp(this.rudderL.rotation.y, -yawInput * 0.42, 0.25);
    this.rudderR.rotation.y = this.rudderL.rotation.y;

    // Smooth framerate-independent nitro envelope (identical on 60Hz & 120Hz ProMotion)
    const targetBoost = boosting && !crashed ? 1 : 0;
    const blendRate = targetBoost > this.boostBlend ? 14 : 6.5;
    this.boostBlend = THREE.MathUtils.lerp(this.boostBlend, targetBoost, 1 - Math.exp(-blendRate * dt));

    const visiblePlume = !crashed && throttle > 0.04;
    this.plumeOuterL.visible = visiblePlume;
    this.plumeOuterR.visible = visiblePlume;
    this.plumeCoreL.visible = visiblePlume;
    this.plumeCoreR.visible = visiblePlume;

    const pulse = 0.94 + Math.sin(time * 48) * 0.06 + Math.cos(time * 31) * 0.04;
    const outerLen = (0.38 + throttle * 0.52 + this.boostBlend * 1.42) * pulse;
    const outerRad = 0.72 + throttle * 0.16 + this.boostBlend * 0.44;
    const coreLen = (0.42 + throttle * 0.48 + this.boostBlend * 1.28) * (1.03 - (pulse - 0.94));
    const coreRad = 0.75 + this.boostBlend * 0.32;

    this.plumeOuterL.scale.set(outerRad, outerRad, outerLen);
    this.plumeOuterR.scale.set(outerRad, outerRad, outerLen);
    this.plumeCoreL.scale.set(coreRad, coreRad, coreLen);
    this.plumeCoreR.scale.set(coreRad, coreRad, coreLen);

    this.plumeOuterMat.uniforms.uTime.value = time;
    this.plumeOuterMat.uniforms.uBoost.value = this.boostBlend;
    this.plumeOuterMat.uniforms.uThrottle.value = throttle;
    this.plumeCoreMat.uniforms.uTime.value = time;
    this.plumeCoreMat.uniforms.uBoost.value = this.boostBlend;
    this.plumeCoreMat.uniforms.uThrottle.value = throttle;

    // Nozzle glowing rims ramp from cool steel-blue to hot cyan-white/amber on nitro
    this.nozzleRimMat.color.setHex(0x38bdf8).lerp(new THREE.Color(0xffdfa0), this.boostBlend * 0.85);
    this.nozzleRimMat.opacity = crashed ? 0 : 0.25 + throttle * 0.3 + this.boostBlend * 0.42;

    this.engineLight.color.setHex(0x38e8ff).lerp(new THREE.Color(0xff8c2b), this.boostBlend);
    this.engineLight.intensity = crashed ? 0 : 0.2 + throttle * 0.38 + this.boostBlend * 1.45;

    // Supersonic ignition & periodic Mach shockwave vapor rings during nitro
    this.shockPulseCooldown = Math.max(0, this.shockPulseCooldown - dt);
    if (boosting && !this.wasBoosting && !crashed) {
      this.spawnShockRing(3.2, true);
      this.shockPulseCooldown = 0.28;
    } else if (boosting && !crashed && this.shockPulseCooldown <= 0) {
      this.spawnShockRing(3.3, false);
      this.shockPulseCooldown = 0.26;
    }
    this.wasBoosting = boosting;

    for (let i = 0; i < this.shockRings.length; i++) {
      const r = this.shockRings[i];
      if (!r.active) continue;
      r.age += dt;
      if (r.age >= r.maxAge) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const p = r.age / r.maxAge;
      const easeOut = 1 - Math.pow(1 - p, 2.2);
      r.mesh.position.z = 3.2 + p * 8.5;
      r.mesh.scale.setScalar(0.8 + easeOut * 3.1);
      r.mat.opacity = (1 - p) * (1 - p) * 0.62;
    }

    // Double-blink aviation strobe
    const cycle = time % 1.4;
    const strobeOn = (cycle > 0 && cycle < 0.06) || (cycle > 0.12 && cycle < 0.18);
    this.strobeL.visible = strobeOn;
    this.strobeR.visible = strobeOn;

    // Wingtip contrails intensify with high speed, G-force, or humid clouds
    this.root.updateMatrixWorld();
    this.tmpWorldL.copy(this.wingtipLeft).applyMatrix4(this.root.matrixWorld);
    this.tmpWorldR.copy(this.wingtipRight).applyMatrix4(this.root.matrixWorld);

    if (!this.trailInitialized) {
      for (let i = 0; i < TRAIL_POINTS; i++) {
        this.trailPosL[i * 3] = this.tmpWorldL.x;
        this.trailPosL[i * 3 + 1] = this.tmpWorldL.y;
        this.trailPosL[i * 3 + 2] = this.tmpWorldL.z;
        this.trailPosR[i * 3] = this.tmpWorldR.x;
        this.trailPosR[i * 3 + 1] = this.tmpWorldR.y;
        this.trailPosR[i * 3 + 2] = this.tmpWorldR.z;
      }
      this.trailInitialized = true;
    } else if (!crashed) {
      this.trailPosL.copyWithin(3, 0, (TRAIL_POINTS - 1) * 3);
      this.trailPosR.copyWithin(3, 0, (TRAIL_POINTS - 1) * 3);
      this.trailPosL[0] = this.tmpWorldL.x;
      this.trailPosL[1] = this.tmpWorldL.y;
      this.trailPosL[2] = this.tmpWorldL.z;
      this.trailPosR[0] = this.tmpWorldR.x;
      this.trailPosR[1] = this.tmpWorldR.y;
      this.trailPosR[2] = this.tmpWorldR.z;
    }
    this.trailL.geometry.attributes.position.needsUpdate = true;
    this.trailR.geometry.attributes.position.needsUpdate = true;

    const trailStrength = THREE.MathUtils.clamp(
      (airspeed - 52) / 65 + Math.abs(gForce - 1) * 0.25 + (inCloud ? 0.4 : 0) + (boosting ? 0.28 : 0),
      0.08,
      0.68
    );
    this.trailMat.opacity = crashed ? 0.02 : trailStrength;
  }
}
