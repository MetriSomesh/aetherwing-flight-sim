# AETHERWING — 3D WebGL Flight Simulator & Sky-Ring Racer

<p align="center">
  <img src="docs/screenshots/hero-landing.png" alt="AETHERWING Hero Landing Screen over Golden Hour alpine archipelago" width="90%" />
</p>

<p align="center">
  <strong>TypeScript</strong> · <strong>Vite</strong> · <strong>Three.js</strong> · <strong>Custom GLSL Shaders</strong> · <strong>Web Audio API</strong> · <strong>macOS &amp; Windows</strong>
</p>

**AETHERWING** is a browser-based 3D flight simulator and sky-ring time-trial racer built from scratch with **Three.js**, **TypeScript**, and **custom GLSL shaders**. Soar across an infinite procedural alpine archipelago featuring aerodynamic lift, thermal updrafts, dynamic weather &amp; time-of-day lighting, aurora borealis skies, Fresnel ocean reflections, synthesized turbine audio, and a dual-layer **Mach shock-diamond nitro afterburner**—with zero native OS dependencies so it runs smoothly on both **MacBook (Apple Silicon &amp; Intel)** and **Windows**.

---

## Screenshots

| **Orbit Camera — Active Nitro &amp; Shockwave Ring (Alpine Noon)** | **Aurora Dusk — Emerald &amp; Violet Ribbons + Glowing Gate** |
| :---: | :---: |
| <img src="docs/screenshots/orbit-nitro-noon.png" alt="Orbit 3/4 view of jet firing Mach shock-diamond nitro afterburner and expanding vapor ring in Alpine Noon" width="100%" /> | <img src="docs/screenshots/aurora-dusk.png" alt="Aurora Dusk sky with emerald and violet aurora ribbons, stars, active golden gate, and cyan shockwave ring" width="100%" /> |

| **Coastal Sprint — Blasting Through Gate 1 at 362 KTS (Golden Hour)** | **Launcher Over Live Autopilot Archipelago** |
| :---: | :---: |
| <img src="docs/screenshots/nitro-afterburner.png" alt="Flying through cleared green gate at 362 KTS with active afterburner and radar minimap" width="100%" /> | <img src="docs/screenshots/hero-landing.png" alt="AETHERWING glass launcher over live Golden Hour flight" width="100%" /> |

---

## Features

### Flight Physics &amp; Feel
- **Aerodynamic Simulation (`src/sim/flightPhysics.ts`)**: Real-time lift vs. angle of attack, induced &amp; parasitic drag, stall onset &amp; nose-down recovery, coordinated bank-to-turn yaw, ground effect cushion within 28 m of terrain/water, ambient wind gusts, and sunlit mountain thermal updrafts.
- **Dual Flight Models**: Switch seamlessly between **Arcade Assist** (gentle auto-leveling, forgiving belly-skim/water bounces) and **Sim Mode** (full aerobatic envelope, steeper stall behavior, manual control).
- **Supersonic Nitro / Afterburner (`src/sim/aircraft.ts`)**: Dual-layer GLSL afterburner plumes with animated traveling plasma waves, standing **Mach shock diamonds**, glowing superheated nozzle rims, expanding **supersonic shockwave vapor rings**, dynamic FOV rush, subtle cockpit vibration, and crisp trailing radial spark particles—all driven by framerate-independent `dt` so 60 Hz and 120 Hz ProMotion displays match identically.

### Infinite Procedural World &amp; Custom Shaders
- **Seamless Chunk-Streamed Terrain (`src/core/noise.ts`, `src/world/terrain.ts`)**: Deterministic domain-warped FBM &amp; ridged multifractal elevation generating oceans, sandy coves, lush meadows, pine forests, steep rocky cliffs, snow-capped peaks, and a scenic bay launch corridor.
- **Animated Landmarks &amp; Props (`src/world/props.ts`)**: Instanced multi-tier pine forests, alpine boulders, rotating coastal lighthouses with sweeping light beams, and hilltop wind turbines with spinning rotors.
- **Atmospheric Sky Dome &amp; Aurora (`src/world/sky.ts`)**: Custom GLSL ES 1.0 Rayleigh/Mie sky scattering across a continuous 24-hour sun arc, **4 live weather/lighting presets** (*Golden Hour*, *Alpine Noon*, *Aurora Dusk*, *Coastal Gale*), round twinkling stars, undulating emerald/violet aurora borealis curtains, and drifting sunlit cumulus clouds.
- **Fresnel Ocean Shader (`src/world/water.ts`)**: Irrational rotated multi-directional wave octaves (eliminates tiled horizon banding), Schlick Fresnel sky reflections, dynamic sun glitter path, wave-crest foam, and distance fog seamlessly matching `FogExp2`.

### Game Modes, HUD &amp; Synthesized Audio
- **Free Flight + 3 Sky-Ring Courses**:
  - **Free Flight** — Open-world exploration, ridge soaring, lighthouse hunting, water skimming.
  - **Coastal Sprint** *(10 gates)* — Fast low-altitude run over the launch bay and flanking headlands.
  - **Alpine Ridge Run** *(12 gates)* — Mountain passes, canyon dives, and high-speed turns.
  - **Sky Citadel Spiral** *(12 gates)* — Climbing corkscrew into the cloud deck followed by a steep dive finish.
  - Combo scoring, **Platinum / Gold / Silver / Bronze** medals, and persistent `localStorage` best times.
- **Crisp Aviation HUD (`src/ui/hud.ts`)**: HiDPI Canvas2D artificial horizon &amp; pitch ladder, heading readout, airspeed (`KTS` / `KM/H`), throttle &amp; afterburner energy bars, altitude/AGL/VSI/G-load telemetry, off-screen waypoint pill, status alerts (`AFTERBURNER`, `STALL`, `PULL UP`, `WATER SKIM`, `GROUND EFFECT`, `THERMAL`), and a live circular **terrain elevation radar minimap**.
- **4 Camera Views (`C`)**: `Chase`, `Wide`, `Cockpit`, and `Orbit`.
- **Synthesized Web Audio (`src/audio/sound.ts`)**: Zero external audio files—dual-oscillator turbine whine, bandpass-filtered jet roar &amp; slipstream wind modulated by airspeed/boost, combo-pitched ring chimes, stall beep, crash thud, and finish fanfare.

---

## Architecture

```mermaid
flowchart LR
    Input["InputManager (Keyboard / Trackpad / Mouse / Gamepad)"] --> Physics["FlightPhysics (Lift, Drag, AoA, Thermals, Collisions)"]
    Physics --> Aircraft["AircraftModel (Delta Jet + Mach Shock-Diamond Plume)"]
    Physics --> Particles["ParticleSystem (Soft Radial Sparks / Spray / Bursts)"]
    Physics --> Terrain["TerrainSystem + TerrainPropBuilder (Streaming Chunks)"]
    Physics --> Courses["CourseRenderer (Sky-Ring Courses & Spline)"]
    Physics --> Audio["FlightAudio (Web Audio Synth)"]
    Physics --> HUD["HudRenderer (Artificial Horizon + Live Radar)"]
    Sky["SkySystem (GLSL Dome + Aurora + Clouds)"] --> Water["WaterSystem (GLSL Fresnel Ocean)"]
    Sky --> Scene["Three.js WebGLRenderer (ACES Filmic)"]
    Water --> Scene
    Terrain --> Scene
    Aircraft --> Scene
    Particles --> Scene
    Courses --> Scene
```

```text
src/
├── main.ts                # App bootstrap, RAF loop, cameras, settings dialog, context-loss handling
├── style.css              # Glass aviation HUD, cross-browser range sliders, responsive safe-area layout
├── core/
│   ├── types.ts           # Shared telemetry, settings, weather, quality, and course types
│   ├── noise.ts           # Seeded 2D gradient noise, FBM, ridged multifractal, wind & thermals
│   └── settings.ts        # localStorage persistence, weather configs, auto Mac/Windows quality profiles
├── world/
│   ├── sky.ts             # Custom GLSL sky dome, sun arc, starfield, aurora ribbons, cloud deck
│   ├── water.ts           # Custom GLSL ocean with rotated wave normals & Fresnel reflections
│   ├── terrain.ts         # Streaming chunked mesh generator with biome vertex colors & micro-bump
│   ├── props.ts           # Instanced pine trees, rocks, rotating lighthouses, spinning wind turbines
│   └── courses.ts         # 3 sky-ring racing courses, gate visuals, beacons, spline ribbon
├── sim/
│   ├── aircraft.ts        # Procedural twin-tail canard jet + GLSL Mach shock-diamond nitro & shock rings
│   ├── flightPhysics.ts   # Aerodynamic flight model, Arcade/Sim modes, ground effect, collisions
│   └── particles.ts       # Pooled radial-sprite exhaust sparks, water spray, ring/crash bursts
├── audio/
│   └── sound.ts           # Procedural Web Audio turbine, slipstream wind, chimes & alerts
├── ui/
│   ├── hud.ts             # HiDPI artificial horizon, terrain radar minimap, telemetry & overlays
│   └── input.ts           # Cross-platform keyboard, trackpad drag/scroll, mouse-steer & Gamepad API
└── tests/
    └── sanity.ts          # Deterministic Node sanity tests for terrain, normals, wind & physics
```

---

## Install &amp; Play

### Prerequisites
- **Node.js 18+** (includes `npm`) — [Download from nodejs.org](https://nodejs.org/)
- **Git** — preinstalled on most Macs (via Xcode Command Line Tools) and available from [git-scm.com](https://git-scm.com/)
- A modern browser with WebGL enabled: **Safari**, **Chrome**, **Edge**, or **Firefox**

---

### macOS (MacBook Air / MacBook Pro — Apple Silicon &amp; Intel)

1. Open **Terminal** (`⌘ + Space`, type `Terminal`, press Return).
2. Clone the repository and enter the folder:
   ```bash
   git clone https://github.com/MetriSomesh/aetherwing-flight-sim.git
   cd aetherwing-flight-sim
   ```
3. Install dependencies:
   ```bash
   npm install
   ```
4. Start the local dev server:
   ```bash
   npm run dev
   ```
5. Open **`http://localhost:5173`** in **Safari** or **Chrome** and click **Launch Flight**!

> **MacBook Tips:**
> - **Graphics Profile (`Auto`)** automatically selects Retina-safe `Eco` or `Balanced` modes to stay silky smooth and battery-friendly. Override anytime under **Settings → Graphics Profile**.
> - **Trackpad ready:** click-and-drag directly on the canvas to steer, or use a two-finger vertical scroll to adjust throttle smoothly.
> - **120 Hz ProMotion:** nitro plumes, shockwave rings, and physics use delta-time scaling so animations run at the same speed on 60 Hz and 120 Hz displays.
> - Audio unlocks automatically on your first click or keypress (Safari-safe `webkitAudioContext`).

---

### Windows (Windows 10 / 11)

1. Open **PowerShell** or **Windows Terminal**.
2. Clone the repository and enter the folder:
   ```powershell
   git clone https://github.com/MetriSomesh/aetherwing-flight-sim.git
   cd aetherwing-flight-sim
   ```
3. Install dependencies:
   ```powershell
   npm install
   ```
4. Start the local dev server:
   ```powershell
   npm run dev
   ```
5. Open **`http://localhost:5173`** in **Chrome**, **Edge**, or **Firefox** and click **Launch Flight**!

---

### Production Build, Preview &amp; Tests

```bash
# Typecheck + run simulation & terrain sanity tests
npm run typecheck
npm run test:sim

# Create an optimized static production bundle in dist/
npm run build

# Serve the production build locally
npm run preview
```

---

## Controls

| Action | Keyboard / Mouse / Trackpad | Gamepad (Xbox / DualSense / USB) |
| --- | --- | --- |
| **Pitch &amp; Bank** | `W` `A` `S` `D` or `↑` `↓` `←` `→` or **Drag canvas** | Left Stick |
| **Rudder Yaw** | `Q` / `E` | Right Stick X / `LB` `RB` |
| **Nitro / Afterburner** | `Shift` or `Space` | `RT` / `R2` or `A` / `✕` |
| **Airbrake** | `B` or `X` | `LT` / `L2` or `B` / `○` |
| **Throttle** | Scroll Wheel / Two-Finger Scroll or `+` / `-` | — |
| **Cycle Camera** | `C` (`Chase` → `Wide` → `Cockpit` → `Orbit`) | — |
| **Weather / Sky Preset** | `1` Golden · `2` Noon · `3` Aurora · `4` Gale | — |
| **Mouse / Trackpad Hover Steer** | `M` | — |
| **Autopilot Cruise** | `G` | — |
| **Instant Relaunch** | `R` | — |
| **Toggle HUD / Pause** | `H` / `P` | — |

> **Safe cross-platform shortcuts:** Keybinds never hijack browser/OS shortcuts such as `⌘R`, `⌘W`, `Ctrl+R`, or `Ctrl+W`.

---

## Settings &amp; Customization

Open **Settings** from the launcher or top-right HUD bar (flight automatically pauses while adjusting sliders, while sky/sun/water updates live behind the modal):
- **Flight Model:** `Arcade` (auto-level + forgiving ground skim) / `Sim` (full stall &amp; aerobatic control)
- **Graphics Profile:** `Auto` / `Eco` / `Med` / `Ultra`
- **Time of Day:** Live 24-hour sun-arc scrubber from sunrise to starry aurora night
- **Control Sensitivity:** `0.50x` – `1.80x`
- **Master Volume:** `0%` – `100%`
- **Invert Pitch**, **Hover Steer (`M`)**, **Volumetric Cloud Layers**, **Units (`KTS` / `KM/H`)**

---

## Troubleshooting

- **Black screen or "WebGL Unavailable":** Ensure hardware/graphics acceleration is enabled in your browser settings (`chrome://settings/system` or Edge/Safari equivalent) and reload.
- **Low FPS on older laptop or battery mode:** Open **Settings → Graphics Profile** and choose **Eco**, or toggle **Volumetric Cloud Layers** off.
- **No sound on launch:** Browsers block autoplay audio until interaction—click anywhere on the canvas or press a key, and make sure the top-bar button shows **Audio** (not **Muted**).
- **`npm` not found:** Install Node.js 18+ LTS from [nodejs.org](https://nodejs.org/) and reopen your terminal.

---

## Cross-Platform Technical Highlights
- **GLSL ES 1.0 Shaders** across sky dome, Fresnel ocean, and Mach shock-diamond afterburner plumes for universal Metal/Safari, ANGLE/Direct3D, and OpenGL compatibility.
- **Zero external CDNs or runtime assets** — fonts, micro-bump grain textures, radial particle sprites, and Web Audio synthesis are all generated procedurally in-memory, so the app works completely offline after install.
- **Battery &amp; GPU Safety** — DPR capped per profile (`1.25`–`2.0`), automatic `visibilitychange` loop pause when the tab is hidden, WebGL context-loss recovery, and native `<dialog>` light-dismiss fallback for Safari.

---

## License

Built by [@MetriSomesh](https://github.com/MetriSomesh). Released for personal use, exploration, and remixing.
