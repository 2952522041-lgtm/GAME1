# STATION SUB-07 (七号静音站) — Master Design & Truth-Table Specification

## 1. Core Identity & Pillars
- **Title**: 《七号静音站 / STATION SUB-07》
- **Genre**: Realistic First-Person 3D Psychological & Forensic Deduction Horror (WebGL / Three.js)
- **Visual Mandate**: **ZERO paper-cutout sprites, ZERO flat cartoon shapes, ZERO cheap PNG jumpscares.**
  - Real-time Three.js PBR rendering (`MeshStandardMaterial` / `MeshPhysicalMaterial`), ACESFilmic tone mapping, PCFSoft shadows.
  - High-resolution procedural Canvas PBR texture synthesis: diffuse/albedo, normal/bump, roughness, emissive maps for damp stained concrete, cracked industrial tiles, brushed/corroded steel bulkheads, acoustic anechoic pyramid wedges, scratched observation glass, copper/iron pipes, printed paper documents, phosphor CRT displays.
  - Real-time shadow-casting handheld flashlight (`F` toggle white light, `U` toggle 365nm UV forensic light) with volumetric dust cone, battery management, and realistic bodycam lens overlay (subtle grain, vignette, chromatic aberration & CMOS scanline distortion driven by acoustic proximity).
  - True 3D Object Inspection (`E` to inspect/rotate physical 3D items in front of camera, flip front/back, shine UV light onto hidden markings).
- **Audio Mandate**: 100% procedural Web Audio API 3D spatial soundscape (HRTF `PannerNode`), zero external audio URLs. Includes realistic ambient HVAC/transformer drone, footsteps, water drips, tape-deck DSP (Play, Reverse, 0.5x Speed, Bandpass Filter), real-time oscilloscope synthesizer, and spatial threat cues (footsteps behind glass, distant pipe knocks, infrasonic resonance).

## 2. World Architecture (5 Interconnected Realistic 3D Rooms)
Coordinate system: Y-up, meters, floor at `y = 0`, ceiling height `3.2m` (corridor `3.0m`, anechoic chamber `3.6m`).
Player eye height: `1.65m` (crouch `1.05m`). Player collision radius: `0.35m`.

### Spatial Map Layout (Exact Coordinates & Doorways)
1. **CR-01 总控室 (Control Room)**: `x: [-5, 5], z: [-4, 4]` (Player spawns at `(0, 1.65, 2.2)` facing `-Z` toward the observation window).
   - **North wall (`z = -4`)**: Large heavy double-glazed acoustic observation window (`x: [-3.2, 3.2], y: [0.95, 2.55]`) looking directly into **ANE-05 静音实验舱**! Below window: Master Console Desk with **CRT Audit Terminal** (left), **Master Oscilloscope & Counter-Phase Synthesizer** (center-right), and **Physical Duty Binder** (`DOC-01`).
   - **East wall (`x = 5`)**: Heavy steel doorway (`z: [-0.8, 0.8]`) leading to **COR-02 中央主廊**.
   - **West wall (`x = -5`)**: Acoustic chart whiteboard (physical whiteboard showing harmonic cancellation formula & station schematic), steel shelf with **Cassette Tape A (`TAPE-A`)** and dead radio.
2. **COR-02 中央混凝土通道与气密主闸 (Central Corridor & Blast Airlock)**: `x: [5, 17], z: [-2.2, 2.2]`
   - **West doorway (`x = 5, z: [-0.8, 0.8]`)**: Connects to `CR-01`.
   - **North doorway (`z = -2.2, x: [7.2, 8.8]`)**: Heavy bulkhead door to **ARC-04 磁带与物证档案室**.
   - **South doorway (`z = 2.2, x: [7.2, 8.8]`)**: Industrial metal grill/door to **PWR-03 配电与冷却井**.
   - **North-East side passage (`z = -2.2, x: [12.5, 14.1]`)**: Armored airlock door (electronically locked until `PWR-03` powers `CHAMBER_LOCK`) leading to **ANE-05 静音实验舱观察廊与内舱**.
   - **East end (`x = 17, z: [-1.2, 1.2]`)**: Massive circular-wheel **Surface Blast Exit Door (`EXIT-00`)** with illuminated Evacuation Protocol keypad & pressure gauges.
   - Props: Overhead insulated pipes, cable trays, leaking ceiling pipe with reflective floor puddle, wall-mounted **Card Reader `CR-COR`**, clipped **Maintenance Notice (`DOC-02`)**, emergency bulkhead lights.
3. **PWR-03 配电与冷却井 (Breaker & Cooling Bay)**: `x: [5, 13], z: [2.2, 9.2]`
   - Connected to `COR-02` at `z = 2.2, x: [7.2, 8.8]`.
   - Features: Massive humming step-down transformer, cooling manifold pipes, dripping condensation, **6-Circuit Industrial Breaker & Load Balancing Panel** on east wall, workbench with **Voltage Surge Strip Chart (`DOC-03`)** (physical paper with UV-visible handwritten calibration notes on back!), and **Dropped Staff ID Badge (`ITEM-BADGE`)** hidden under the transformer grate (discoverable on inspection).
4. **ARC-04 磁带与物证档案室 (Magnetic Tape & Forensic Archive)**: `x: [5, 13], z: [-9.2, -2.2]`
   - Connected to `COR-02` at `z = -2.2, x: [7.2, 8.8]`.
   - Features: 3 rows of dark olive steel filing cabinets, fluorescent desk lamp, **Reel-to-Reel / Cassette Forensic Deck** (requires `ARCHIVE_DECK` circuit powered from `PWR-03`), **Tape B (`TAPE-B`)** in cabinet tray, **Incident Memo (`DOC-04`)**, locked metal evidence box (opened with 4-digit mechanical code deduced from `DOC-02` + UV marking on `ITEM-BADGE`) containing **Tape C (`TAPE-C`)** and **Resonator Blueprint (`DOC-05`)**.
5. **ANE-05 静音实验舱 (Anechoic Chamber & Observation Vestibule)**: `x: [-5, 14.5], z: [-10.5, -4]` (partitioned: Vestibule `x: [11, 14.5], z: [-10.5, -2.2]` connects from `COR-02`, inner heavy acoustic door at `x = 11, z: [-7.8, -6.2]` enters the main Anechoic Chamber `x: [-5, 5.5], z: [-10.5, -4]`, visible through `CR-01` glass wall at `z = -4`!).
   - *Geometry Note*: Keep `ARC-04` at `x: [5.5, 11], z: [-9.2, -2.2]` and `ANE-05` main chamber at `x: [-5, 5], z: [-10.5, -4]` with a narrow concrete acoustic corridor connecting `COR-02` (`x: [12.5, 14.1], z = -2.2`) north to `z = -10.0` then west along `z: [-10.5, -9.2]` into `ANE-05` (`x = 5, z: [-7.8, -6.2]` or north side `x: [1.2, 2.8], z = -10.5`). Let's keep geometry strictly non-overlapping!
   - **Exact Non-Overlapping Coordinates**:
     - `CR-01`: `x: [-5, 5], z: [-4, 4]`
     - `ANE-05` (Main Anechoic Chamber): `x: [-5, 5], z: [-11, -4]` (shares observation window wall `z = -4` with `CR-01`!)
     - `COR-02` (Central Corridor): `x: [5, 17], z: [-2.2, 2.2]`
     - `PWR-03` (Breaker Bay): `x: [5, 13], z: [2.2, 9.2]` (door at `z = 2.2, x: [7.2, 8.8]`)
     - `ARC-04` (Tape Archive): `x: [5, 11.5], z: [-9.0, -2.2]` (door at `z = -2.2, x: [7.2, 8.8]`)
     - `ANE-ACCESS` (Observation Access Passage): `x: [11.5, 14.5], z: [-11, -2.2]` + northern connector `x: [5, 11.5], z: [-11, -9.0]` (door from `COR-02` at `z = -2.2, x: [12.2, 13.8]`, armored lock door into `ANE-05` at `x = 5, z: [-10.8, -9.2]`).
   - Inside `ANE-05`: Acoustic pyramid foam lining every wall/ceiling, suspended metal walkway grid over dark subfloor cavity, central **Neural-Acoustic Transducer Chair & Brass Resonator Ring**, engraved **Calibration Plate (`DOC-06`)** with UV-etched harmonic ratio & scratch marks, and the station's eerie acoustic heart.

## 3. Ground-Truth Forensic Mystery & Exact Solvable Math
**Incident Date**: 2001年11月14日 (Experiment `ECHO-09`).
**4 Personnel**:
1. **林致远 (LIN-01)** — Chief Acoustic Scientist (首席声学研究员)
2. **陈默 (CHEN-02)** — Signal & Tape Engineer (信号与磁带工程师)
3. **周海 (ZHOU-03)** — Electrical & Cooling Technician (配电与冷却技师)
4. **沈岚 (SHEN-04)** — Night Security Officer (夜间安保值班员)

### Ground Truth (Immutable Solution Constants)
- **Culprit who forged the logs & triggered ECHO-09 deliberately**: **陈默 (`CHEN-02`)**
- **True Breach Timestamp**: **`23:17`** (Terminal Swipe Log was spoofed to blame `LIN-01` entering `ANE-05` at `23:14`, whereas the physical unforgeable evidence proves:
  1. `LIN-01`'s physical ID badge (`ITEM-BADGE`) was dropped inside `PWR-03` under the transformer grate — with UV maintenance code `4927` scribbled on its back by `ZHOU-03` when he lent his cabinet key; `DOC-01` (Handwritten Duty Binder) shows `LIN-01` was locked in `PWR-03` checking a coolant fault from `23:05` to `23:25`.
  2. `DOC-03` (Analog Voltage Surge Strip Chart in `PWR-03`) shows an unforgeable `22.4 kW` transient spike on `CHAMBER_AMP` at **`23:17`** — NOT `23:14`!
  3. `TAPE-B` played at `0.5x` + `Bandpass` reveals the `ANE-05` pneumatic airlock seal chime right before the `23:17` surge, plus `CHEN-02`'s voice muttering *"借林博士的卡刷开测试记录……相位锁到零度，别让它消掉"* (`"Using Dr. Lin's cloned credential to falsify the log... lock phase to zero, don't cancel it"`).
  4. `CR-01` Terminal `ACCESS_LOG` shows `OVERRIDE_MAINT` executed from Console `ARC-04` using `CHEN-02`'s service token at `23:16`, immediately rewriting the `23:14` `LIN-01` entry!)
- **Locked Archive Evidence Box Code (`ARC-04`)**: **`4927`** (derived from `DOC-02` Maintenance Notice saying *"档案室物证箱密码已改为林博士工牌背面紫外编号"* + shining UV light `U` on the backside of `ITEM-BADGE` in 3D Inspection Mode -> reveals glowing `4927`).
- **Harmonic Anchor Circuit**: **`CHAMBER_AMP` (C-05 / 静音舱共振功放回路)**
- **Station Anomaly Live Wave Parameters**:
  - Carrier Frequency: **`42.5 Hz`** (found by analyzing `TAPE-A` bandpass & `TAPE-C` reverse playback + corroborated by `DOC-05` Blueprint & `DOC-06` Chamber Plate!)
  - Anomaly Phase: **`60°`** (displayed on live Channel A trace & documented on `DOC-06` transducer plate)
  - Harmonic Ratio: **`3:2`** (`1.5`, Pure Fifth overtone — revealed via UV etching on `DOC-06` inside `ANE-05` + `TAPE-C` reverse audio harmonic!)
- **Counter-Phase Cancellation Target (True Ending)**:
  - Player Frequency: **`42.5 Hz`** (tolerance `±0.5 Hz`)
  - Player Phase: **`240°`** (`60° + 180°` destructive interference, tolerance `±6°`)
  - Player Harmonic Ratio: **`3:2`** (`1.5`)
  - Result: Residual amplitude drops below `4%` -> **PHASE CANCELLED (消音锁定)**!
- **Constructive Resonance Target (Secret Ending)**:
  - Player Frequency: **`42.5 Hz`** (tolerance `±0.5 Hz`)
  - Player Phase: **`60°`** (`0°` phase delta constructive amplification, tolerance `±6°`)
  - Player Harmonic Ratio: **`3:2`** (`1.5`)
  - Result: Residual amplitude surges above `190%` -> **SYMPATHETIC RESONANCE (同频共振)**!

### Power Load Balancing System (`PWR-03`)
- **Safe Power Budget**: `18.0 kW` (`<= 18.0 kW` stable; `18.1–20.0 kW` warning hum + elevated threat generation; `> 20.0 kW` triggers circuit overload trip after 6s + loud alarm spike!).
- **6 Toggleable Circuits**:
  1. `CTRL_CORE` (总控终端与示波器): **5.0 kW** (default ON)
  2. `CORRIDOR_LIGHT` (主廊照明与气密传感器): **3.5 kW** (default ON)
  3. `ARCHIVE_DECK` (档案室磁带分析仪与照明): **4.5 kW** (default OFF)
  4. `CHAMBER_LOCK` (静音舱气密门锁与内照明): **5.5 kW** (default OFF)
  5. `CHAMBER_AMP` (反相声波发射阵列): **7.5 kW** (default OFF — required to run Oscilloscope Phase Lock!)
  6. `AIRLOCK_HYDRO` (地表撤离主闸液压系统): **6.0 kW** (default OFF — required to open `EXIT-00` after Protocol Verification!)
- Notice the deliberate brain-burning math:
  - Total of all 6 circuits = `32.0 kW` >> `18.0 kW`!
  - To analyze tapes in `ARC-04`: `CTRL_CORE (5) + ARCHIVE_DECK (4.5) + CORRIDOR_LIGHT (3.5) = 13.0 kW` (safe).
  - To open & explore `ANE-05`: `CTRL_CORE (5) + CHAMBER_LOCK (5.5) + CORRIDOR_LIGHT (3.5) = 14.0 kW` (safe), or drop `CORRIDOR_LIGHT` to keep `ARCHIVE_DECK` on (`15.0 kW`) — forcing you to walk the pitch-black concrete corridor with only your flashlight!
  - To engage Phase Cancellation (`CHAMBER_AMP` 7.5 + `CTRL_CORE` 5.0 = `12.5 kW`) AND run `AIRLOCK_HYDRO` (6.0) simultaneously = `18.5 kW` (warning zone — triggers acoustic threat heat!) OR disable `CHAMBER_LOCK` & `CORRIDOR_LIGHT` so `CTRL_CORE (5.0) + CHAMBER_AMP (7.5) = 12.5 kW` to lock cancellation first (capacitor holds cancellation for 90s!), then flip `CHAMBER_AMP` OFF and `AIRLOCK_HYDRO` ON (`5.0 + 6.0 = 11.0 kW`) to safely depressurize and open the blast door!

## 4. Systemic Acoustic Threat & Horror Director (Zero Cheap Jumpscares)
- **Threat Level (`0` to `100`)**:
  - Increases from: Sprinting (`+4/s`), Walking loudly (`+0.8/s`, crouching `+0`), Power Load `> 16.0 kW` (`+2.5/s`) or `> 18.0 kW` (`+6/s`), White Flashlight aimed directly into `ANE-05` glass (`+3/s`), Uncalibrated Oscilloscope sweep (`+4/s`), Wrong Terminal Protocol attempt (`+25` instant spike).
  - Decreases when: Crouching/still (`-2.5/s`), Flashlight off (`-2.0/s`), Power Load `<= 12.5 kW` (`-1.5/s`).
- **Escalating Realistic Manifestations**:
  - `25–50`: Distant metallic pipe knocks behind player, subtle infrasonic 38Hz rumble, fluorescent tube in corridor flickers, out-of-FOV anomaly #1 (chair in `CR-01` rotates toward observation glass).
  - `50–75`: 3D spatial footsteps pacing inside `ANE-05` behind the glass, brief translucent tall dark human-proportioned silhouette visible behind frosted glass only during light flickers (never cartoonish, fades in 0.4s), CMOS scanlines + mild chromatic aberration on bodycam, tape deck clicks on briefly.
  - `75–95`: Heavy breathing/acoustic feedback resonant hum, rapid heartbeat sub-bass, glass vibration, emergency red lights pulsing, flashlight sputters intermittently.
  - `100` (Acoustic Breach): Temporary sensory blackout & emergency bulkhead purge -> resets player back to `CR-01` console with power tripped (recoverable tension, no frustrating total save wipe; if triggered during final wrong protocol, leads to Bad Ending).

## 5. Endings (3 Complete Cinematic 3D Endings)
1. **True Ending — 《零点消音 / ZERO PHASE》**: Submit verified forensic protocol (`culprit: CHEN-02`, `timestamp: 23:17`, `anchor: CHAMBER_AMP`), achieve `PHASE_CANCELLED` (`42.5 Hz`, `240°`, `3:2`), power `AIRLOCK_HYDRO`, and operate the `EXIT-00` Blast Door wheel -> resonant hum collapses into silence, heavy blast door physically rotates open to cool blue surface light, full forensic case debrief.
2. **Bad Ending — 《永久静默 / PROTOCOL ZERO》**: Submit wrong forensic protocol twice (or trigger final terminal lockout) -> bunker seals permanently under automated Containment Protocol 0, lights die sequentially from corridor inward while the tape loop plays your own bodycam recording back to you.
3. **Secret Ending — 《同频共鸣 / ECHO-10》**: Deliberately tune the Oscilloscope to **Constructive Resonance** (`42.5 Hz`, `60°`, `3:2`) while `ANE-05` is unlocked and step into the center transducer ring -> camera distortion merges with the harmonic waveform, bodycam timestamp rolls back to `2001-11-14 23:17:00`, you become the 10th recording (`ECHO-10`).

## 6. Clean Modular File Structure (`src/`)
- `src/types.ts` — Shared immutable types, IDs, game state, room/interactable/evidence contracts
- `src/data/truthTable.ts` — Ground-truth mystery constants, documents (`DOC-01..06`), tapes (`TAPE-A..C`), staff roster, terminal logs, contradiction pairs, 3-tier hints
- `src/systems/puzzleEngine.ts` — Pure deterministic logic: power load simulator, tape DSP clue unlock, contradiction verification, oscilloscope wave interference math, evidence box code, protocol validator, ending resolver (100% unit-testable!)
- `src/systems/threatDirector.ts` — Pure deterministic threat/anomaly state machine (100% unit-testable!)
- `src/systems/saveSystem.ts` — LocalStorage save/load/reset with schema validation
- `src/audio/soundEngine.ts` — Full procedural 3D Web Audio API engine (HRTF spatializer, ambience, footsteps, breaker clunks, tape deck DSP synthesizer, oscilloscope audio, anomaly cues)
- `src/graphics/textures.ts` — High-res procedural PBR texture & normal/roughness/emissive canvas generator + paper/whiteboard/signage renderers
- `src/graphics/worldBuilder.ts` — Full 5-room realistic 3D underground bunker builder, collision AABBs, doors, lights, glass, acoustic foam, props, dust particles, silhouette/anomaly controllers
- `src/graphics/inspectViewer.ts` — True 3D Object Inspection renderer (drag-to-rotate 3D prop under white/UV light)
- `src/graphics/bodycamPost.ts` — Realistic bodycam visual shader/overlay effects (grain, vignette, chromatic shift, CMOS glitches, battery/REC HUD)
- `src/player/fpsController.ts` — Pointer-lock first-person movement, AABB circle-sliding collision, crouch/sprint/head-bob, white/UV flashlight controller, raycast interactable targeting
- `src/ui/overlays.ts` — Interactive station overlays: Breaker Panel UI, Tape Forensic Deck UI, CRT Audit Terminal UI, Master Oscilloscope UI, Evidence Box Keypad UI, Evidence & Contradiction Board (`Tab`) + 3-Tier Hint UI, Title Screen, Pause Menu, Ending Screens
- `src/game/GameApp.ts` — Main game loop & orchestrator connecting Three.js world, FPS controller, sound engine, puzzle engine, threat director, and UI
- `src/main.ts` — Entry point
- `index.html` & `src/styles.css` — Sleek diegetic industrial UI styling
- `tests/*.test.ts` — Comprehensive Vitest suite proving solvability, logic integrity, threat rules, and save/load
