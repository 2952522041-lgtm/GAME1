# SUB-07: NIGHT CLEARANCE (七号封存站：夜班清场) — V2 Master Story Bible & Architecture Spec

> 这份原案记录了地下四幕的早期设计。当前版本包括北阁和地表第五幕，共有七种结局。关于现场摘录、证人追问、报警与归档的现行规则，请看[调查系统与编剧说明（含剧透）](docs/INVESTIGATION.md)。

## 1. Core Creative Pivot (Zero Jargon, Zero Supernatural, Maximum Human Dread)
- **Title**: 《七号封存站：夜班清场 / SUB-07: NIGHT CLEARANCE》
- **Genre**: Grounded 3D First-Person Psychological & Survival Crime-Scene Horror (Three.js PBR WebGL + Procedural 3D Spatial Audio)
- **Zero Technical Jargon**: Completely removed all acoustic engineering formulas (no Hz, no phase angles, no RMS, no bandpass frequencies, no kW calculations). Every puzzle uses **everyday human logic, physical observation, forensic contradictions, and survival choices**.
- **Zero Supernatural**: 100% grounded human atrocity — an illegal sensory-deprivation & drug-tolerance black site ("白纸计划") sealed after a 2001 cover-up massacre, where TWO living survivors from that night are STILL trapped in opposite sealed wings, and an outside handler ("顾先生") periodically lures expendable night-shift contractors down here with supplies and silent murder.
- **Visual & Horror Mandate**: Real 3D PBR bunker (NO paper cutouts, NO cheap PNG jumpscares), rich visceral crime-scene storytelling (dried & fresh blood drag trails, UV luminol tracks, fingernail scratches on steel doorframes, 5 ration bowls on a 4-person table, cracked bloody yellow contractor hard hat, skeletal/mummified remains of the real Zhou Hai beneath the pump grate, Polaroid crime-scene snapshots with glass reflections, live CCTV cameras, observation-window looming silhouette, and an Act 3 full-station blackout + stalker patrol evasion encounter!).

## 2. Protagonist & The Two Living Antagonists (Rashomon Standoff)
- **Player**: **许明 (Xu Ming)** — Ordinary night-shift freelance electrical/decommissioning contractor hired for ¥15,000 cash ("断电、核对资产、天亮前撤出，严禁带手机"). Wears a chest bodycam (`CAM-04`).
- **Voice A — "周海" (actually 陈默 / CHEN MO, real identity hidden!)**:
  - Controls the **PA Intercom & CCTV Monitors** from the sealed North Maintenance Loft above `CR-01`.
  - Calm, polite, raspy smoker's cough. Actively watches you on cameras and comments on what you wear and touch.
  - **His Story**: Claims he is the old electrician **周海**, and that the woman trapped behind the south-east welded door is **沈岚** (the night guard), who went mad in 2001, murdered everyone, broke his right arm with a crowbar (forcing him to use his left hand), and killed last month's contractor **王磊**. Urges you to **seal the Isolation Duct (`SEAL_SHEN`)** and retrieve the missing hydraulic valve wheel so he can release the main exit lock.
  - **His Fatal Lies (Human Forensics)**:
    1. Real **周海** had severe asthma, NEVER smoked, and was strictly right-handed — AND his real remains (asthma inhaler, engraved steel lunchbox, smashed mechanical watch stopped at **23:12**) are hidden right under the floor grate in `PWR-03` Pump Room!
    2. Real **陈默** (the black-site's live-experiment handler) was a heavy smoker with a permanent right-hand scar who wrote with his **left hand**.
    3. Last month's contractor **王磊** (2004-10-19) left a frantic cassette tape (`TAPE-WANG`, speed-distorted from running; slowed to `0.5x` reveals the truth!): Wang Lei OBEYED "Zhou Hai", sealed Shen Lan's duct, walked into `ISO-06` to grab the wheel — and "Zhou Hai" locked him inside, gassed him with sedative mist, and took notes behind the glass! Outside handler **顾先生** keeps paying Chen Mo supplies via monthly "night-shift contractors" to keep Project "白纸" alive!
- **Person B — 沈岚 (SHEN LAN, real former Night Security Guard)**:
  - Trapped behind the welded steel door / ventilation shaft (`DUCT-07`). Cannot access the PA broadcast.
  - Communicates via **triple pipe knocks**, **sliding bloody handwritten notes under the corridor door slot**, and an **old wall intercom handset** near `ISO-06`/`DUCT-07`.
  - **Her Story**: Warns you immediately that the man on the speakers is NOT Zhou Hai — Zhou Hai died in 2001, the speaker is **陈默**, and he already murdered two prior contractors! Tells you to check `PWR-03` grate, `DOR-04` dorm, and `ARC-05` tape to prove it, then **seal Chen Mo's North Loft (`SEAL_CHEN`)** and unlock her side so she can hand over the real exit wheel and stop Chen Mo.
  - **Her Dark Secret (Hidden 3rd-Truth Twist!)**:
    - She is NOT an innocent hero! A Polaroid surveillance print (`PHOTO-2001`, found in `ARC-05` secret cabinet) shows in the observation-glass reflection that at `23:18` on 2001-11-14, **沈岚 herself dragged a screaming female test subject ("04号白纸") back into the bolted chair in `ISO-06`** and locked the restraints! She was the black site's enforcer who only turned on Chen Mo when the outside sponsors ordered a full staff purge.
    - Inside the hidden crawlspace locker in `DUCT-07` (unlocked via clue from `王磊`'s diary + `DOR-04` calendar), you can find BOTH **the complete black-site ledger naming both Chen Mo, Shen Lan & outside sponsor 顾先生 (`DOC-LEDGER`)** AND **王磊's hidden backup hydraulic valve wheel (`ITEM-WHEEL-BACKUP`)** — letting you outsmart & seal BOTH killers underground in the Hidden True Ending!

## 3. Four-Act Escalating Horror Structure
- **Act 1 — 《反锁与偷窥》 (Lockdown & Surveillance)**:
  - Player spawns in `CR-01` (`(0, 1.65, 2.2)`). On inspecting the entry checklist (`DOC-ORDER`) or approaching `COR-02`, `EXIT-00` slams shut with metallic boom; hydraulic wheel is missing.
  - Intercom crackles alive: "周海" greets you, casually names your gray jacket & chest camera (`DIALOGUE_ACT1_INTRO` — branching reply!).
  - Entering `COR-02`, overhead pipes knock 3 times and a **bloodstained note (`DOC-SLOT-NOTE`)** slides visibly out from under the welded `DUCT-07` door slot!
- **Act 2 — 《不该存在的尸骨与血痕》 (Fresh Blood in a 3-Year Sealed Tomb)**:
  - Power management in `PWR-03`: Old diesel generator can safely power **at most 2 zones simultaneously** (4 intuitive zones: `ZONE_CORRIDOR` 主廊与总控照明, `ZONE_DORM_ARC` 宿舍与档案监控室, `ZONE_ISO` 隔离室门锁与通风, `ZONE_EXIT_VALVE` 气密主闸解锁栓). Turning on 3+ zones trips the generator after 5 seconds into pitch darkness and spikes noise!
  - In `PWR-03`, player uncovers **real 周海's remains (`ITEM-ZHOU-REMAINS`)** under the pump grate (asthma inhaler, engraved lunchbox, stopped watch `23:12`) — immediately triggering a chilling intercom call where fake "周海" warmly asks how the pump room is!
  - In `DOR-04` (Dorm & Med Corner): 5 half-eaten 2004-10 ration bowls on a 4-person table, **王磊's cracked bloody yellow hard hat (`ITEM-HARDHAT`)**, **Staff Medical & Handwriting Log (`DOC-MEDICAL`)**, and a locked steel personal locker (code `1114` from wall calendar circled date + Zhou Hai's bunk note) holding **周海's Family Letter (`DOC-LETTER`)** & **Archive Storage Key (`ITEM-ARC-KEY`)**.
  - UV Flashlight (`U`) reveals **fresh dragging bloodstains** leading from `COR-02` straight into `ISO-06` and hidden blood handprints on the observation glass!
- **Act 3 — 《断电惊魂：暗处的人下来了》 (Blackout & Living Stalker Encounter)**:
  - In `ARC-05` (Surveillance & Tape Archive): Player plays **王磊's hidden cassette (`TAPE-WANG`)** on the simple tape deck (`正常 / 慢放 / 倒放` -> `慢放` exposes Wang Lei's terrified dying warning!) AND discovers **2001 Polaroid Crime Photo (`DOC-PHOTO`)** + **Chen Mo's Experiment Log (`DOC-EXP-LOG`)** + **Emergency Valve Wheel (`ITEM-WHEEL-MAIN`)** inside the locked evidence cabinet (code `0419` from Wang Lei's hard hat badge & log, OR unlocked via `ITEM-ARC-KEY`).
  - **SCRIPTED HORROR CLIMAX**: The instant you decode `TAPE-WANG` (or confront "周海" on the intercom with the remains proof), **Chen Mo drops the polite act**:
    > *“……你把王磊那盘带子翻出来了？可惜了，本来想让你体面点睡过去的。”*
  - **TOTAL STATION BLACKOUT + RED EMERGENCY STROBE!** The observation glass silhouette looms right up to the window and vanishes; heavy crowbar scraping + deliberate heavy footsteps enter `COR-02`!
  - **Survival Stealth Sequence (~25 seconds, fair & heart-pounding)**: A real 3D dark-clad **Stalker Figure with a sweeping amber work-lamp & crowbar** patrols `COR-02` looking for you!
    - Counterplay: Turn OFF your flashlight (`F`), crouch (`C`), stay out of his lamp cone / behind desks, pillars, or inside side rooms (`ARC-05` / `DOR-04` / `PWR-03`) until he bangs furiously on a steel door and retreats up the shaft to reset the breaker!
    - Getting caught in his lamp beam / grabbing distance triggers a visceral struggle hit (first catch: injured escape with cracked lens + heavy breathing; second catch or refusing to hide: **Ending 4 — 《第七具无名尸》**).
- **Act 4 — 《双闸罗生门 · 最终抉择》 (Final Confrontation & 4 Endings)**:
  - Power restored -> Enter `ISO-06` (Sensory Deprivation Isolation Chamber: deep frantic fingernail gouges inside the steel doorframe, bloody leather restraint straps on bolted chair, hidden message scratched under the chair `DOC-SCRATCH` revealing `DUCT-07` loose maintenance panel) and `DUCT-07` (Maintenance Crawlspace & Dual-Bulkhead Control Junction).
  - Inside `DUCT-07`:
    1. **Dual-Bulkhead Lock Valve (`bulkhead_control`)**: Physically choose:
       - `SEAL_SHEN` (Follow fake "Zhou Hai" / Chen Mo's instructions -> leads to **Ending 2: 《放虎归山 · 下一张白纸》** when you try to exit!)
       - `SEAL_CHEN` (Trust Shen Lan -> she opens her hatch, hands you the bypass release & helps you escape -> **Ending 1: 《破晓逃生》**, True Survival Ending!)
       - `SEAL_BOTH` (Requires discovering BOTH Chen Mo's fraud + Shen Lan's `DOC-PHOTO` reflection guilt + `DOC-LEDGER` + Wang Lei's hidden backup wheel `ITEM-WHEEL-BACKUP` in `DUCT-07` crawlspace -> seals BOTH murderers underground while Chen Mo violently hammers the bulkhead and you escape alone with complete evidence to bring down the outside sponsors -> **Ending 3: 《全员清算 · 隐藏真结局》**!)
    2. **Final Intercom Confrontation (`intercom`)**: Before or after locking the bulkheads, you can confront Chen Mo AND speak to Shen Lan directly via branching dialogue using your discovered contradictions!
    3. Mount the hydraulic wheel on `EXIT-00` (with `ZONE_EXIT_VALVE` powered!) and turn the heavy steel wheel under frantic pounding & flickering red alarm lights to trigger your earned cinematic ending!

## 4. Exact Non-Overlapping 7-Room 3D Bunker Layout
Floor `y = 0`, ceiling `3.2m` (corridor `3.0m`, `ISO-06` `3.6m`, `DUCT-07` `2.6m` claustrophobic low ceiling!).
Player radius `0.35m`, all doorways `>= 1.55m` wide.

1. **`CR-01` 值班总控室 (Control Room)**: `x: [-5, 5], z: [-4, 4]` (Spawn `(0, 1.65, 2.2)` facing `-Z` toward `ISO-06` observation glass).
   - North observation window (`z = -4, x: [-3.2, 3.2], y: [0.95, 2.55]`) looking directly into `ISO-06`!
   - East doorway (`x = 5, z: [-0.8, 0.8]`) to `COR-02`.
   - Props: Wall **Intercom Unit (`intercom_cr01`)**, live 3-screen **CCTV Surveillance Desk (`cctv_desk`)**, Entry Work Order Clipboard (`DOC-ORDER`), Swivel Chair, Observation Window with UV bloody palm-print anomaly.
2. **`ISO-06` 感官剥夺隔离室 (Isolation Chamber)**: `x: [-5, 5], z: [-11, -4]`, height `3.6m`.
   - Shares observation glass wall (`z = -4`) with `CR-01`.
   - Entry armored door at `x = 5, z: [-10.8, -9.2]` from `DUCT-07` access corridor (requires `ZONE_ISO` powered!).
   - Props: Dark acoustic padded/stained walls, bolted iron Restraint Chair with bloody leather straps, deep fingernail gouges carved into the inside of the steel doorway, hidden carved message beneath chair (`DOC-SCRATCH`), dried & UV-fresh drag blood pool leading from door to chair!
3. **`COR-02` 中央主廊与地表气密闸 (Central Corridor & Blast Exit)**: `x: [5, 19], z: [-2.2, 2.2]`, height `3.0m`.
   - West doorway (`x = 5, z: [-0.8, 0.8]`) -> `CR-01`.
   - South doorway #1 (`z = 2.2, x: [7.0, 8.6]`) -> `PWR-03`.
   - South doorway #2 (`z = 2.2, x: [13.2, 14.8]`) -> `DOR-04`.
   - North doorway #1 (`z = -2.2, x: [7.0, 8.6]`) -> `ARC-05`.
   - North doorway #2 (`z = -2.2, x: [13.2, 14.8]`) -> `DUCT-07` (welded door slot at `z = -2.2` before unlock / passable to maintenance junction!).
   - East end (`x = 19, z: [-1.2, 1.2]`): Massive **Surface Blast Exit Door (`exit_door`)** with empty hydraulic valve spindle (needs wheel mounted + `ZONE_EXIT_VALVE` powered!).
   - Props: Leaking pipe + reflective puddle, UV-glowing fresh blood drag trail, **Slot Note (`DOC-SLOT-NOTE`)** sliding out from north door seam!
4. **`PWR-03` 配电与旧泵房 (Power & Pump Bay)**: `x: [5, 12], z: [2.2, 9.2]`, height `3.2m`.
   - Doorway north (`z = 2.2, x: [7.0, 8.6]`) to `COR-02`.
   - Props: Roaring old diesel generator / transformer, **4-Zone Breaker Panel (`breaker_panel`)** (max 2 zones safe!), flooded sump pit with heavy floor grate hiding **Real 周海's Remains (`ITEM-ZHOU-REMAINS`)** (asthma inhaler, dented steel lunchbox, smashed watch stopped at `23:12`), Maintenance Notice (`DOC-PUMP-LOG`).
5. **`DOR-04` 值班宿舍与医务角 (Staff Dorm & Med Corner)**: `x: [12, 19], z: [2.2, 9.2]`, height `3.2m`.
   - Doorway north (`z = 2.2, x: [13.2, 14.8]`) to `COR-02`.
   - Props: 2 rusted double bunk beds with rumpled stained sheets, wooden dining table with **5 half-eaten ration bowls & 2004-10 tin cans** (visual storytelling shock!), **Wang Lei's Cracked Bloody Yellow Hard Hat (`ITEM-HARDHAT`)** tossed under a bunk, wall calendar with `11月14日` circled in red, med cabinet with sedative vials & **Medical/Handwriting Log (`DOC-MEDICAL`)**, locked steel personal locker (`dorm_locker`, code `1114`) containing **Zhou Hai's Family Letter (`DOC-LETTER`)** & **Archive Key (`ITEM-ARC-KEY`)**.
6. **`ARC-05` 监控与磁带档案室 (Surveillance & Tape Archive)**: `x: [5, 12], z: [-9.0, -2.2]`, height `3.2m`.
   - Doorway south (`z = -2.2, x: [7.0, 8.6]`) to `COR-02`.
   - Props: Steel filing cabinets, **Simple Cassette Tape Deck (`tape_deck`, Normal / 0.5x Slow / Reverse — requires `ZONE_DORM_ARC`)**, **Wang Lei's Hidden Cassette (`TAPE-WANG`)** tucked beneath desk, **2001 Old Shift Tape (`TAPE-2001`)**, **Chen Mo's Experiment Log (`DOC-EXP-LOG`)**, locked evidence cabinet (`archive_cabinet`, unlocked by `ITEM-ARC-KEY` or code `0419`) holding **2001 Polaroid Crime Photo (`DOC-PHOTO` — shows Shen Lan in the glass reflection!)** and the **Main Hydraulic Valve Wheel (`ITEM-WHEEL-MAIN`)** (or clue to its location in `ISO-06`!). Let's place `ITEM-WHEEL-MAIN` inside `ISO-06` hidden behind the bolted chair (making entering the horrifying `ISO-06` mandatory!) and `ITEM-WHEEL-BACKUP` inside `DUCT-07`'s hidden crawlspace stash!
7. **`DUCT-07` 地下检修暗室与双闸枢纽 (Maintenance Crawlspace & Dual-Bulkhead Junction)**:
   - Low-ceiling claustrophobic concrete tunnel (`height = 2.6m`): East wing `x: [12, 15.5], z: [-11, -2.2]` + North connector `x: [5, 12], z: [-11, -9.0]` (connects `COR-02` at `z = -2.2, x: [13.2, 14.8]` to `ISO-06` armored door at `x = 5, z: [-10.8, -9.2]`).
   - Props: Pipes, dripping rust, Shen Lan's **Wall Handset Intercom (`intercom_duct`)** next to a barred viewport where you can barely see eyes/hand silhouette in the dark, **Dual-Bulkhead Lock Lever Panel (`bulkhead_control`)** (`SEAL_SHEN` / `SEAL_CHEN` / `SEAL_BOTH`), and a hidden loose wall panel (`secret_stash`, opened after inspecting `DOC-SCRATCH` in `ISO-06`!) concealing **The Complete Black-Site Ledger (`DOC-LEDGER`)** and **Wang Lei's Backup Valve Wheel (`ITEM-WHEEL-BACKUP`)**!

## 5. Clean Modular V2 Architecture (`src/`)
- `src/types.ts` — Clean V2 shared contracts (Rooms, Zones, Acts, Dialogues, Evidence, Contradictions, Stalker/Horror state, Endings, GameState)
- `src/data/storyData.ts` — Full V2 Story Bible data: characters, 10+ richly written documents/Polaroids/remains, 2 dramatic cassette tapes, branching intercom & handset dialogues, 5 intuitive human contradictions, 5 stages of optional 3-tier hints
- `src/systems/storyEngine.ts` — Pure deterministic V2 game engine: 4-Act progression, 2-zone power limit, locker/cabinet locks, tape Normal/Slow/Reverse decode, UV blood & photo inspection unlocks, contradiction verification, dialogue choice resolution (with immediate anger/blackout triggers!), bulkhead locking (`SEAL_SHEN`/`SEAL_CHEN`/`SEAL_BOTH`), wheel mounting & 4 ending resolvers
- `src/systems/horrorDirector.ts` — Pure deterministic horror & stalker AI director: tracks noise, flashlight visibility, proximity to the patrolling Act 3/4 Stalker in `COR-02`, triggers blackout sequence, window silhouette, pipe knocks, door banging, injury/capture -> `ending_killed_underground`
- `src/systems/saveSystem.ts` — Safe versioned (`v2`) localStorage save/load/reset
- `src/graphics/textures.ts` — Visceral crime-scene PBR textures (blood drag trails, UV luminol smears, fingernail scratches, Polaroid crime photos with reflection, handwritten Chinese letters/diaries, medical charts, cracked hard hat, 2004 ration cans, CCTV screens)
- `src/graphics/inspectViewer.ts` — Tactile 3D physical prop inspector (Polaroids, bloody notes, diaries, smashed watch/inhaler/hard hat, cassettes, heavy cast-iron hydraulic wheel, UV light reveal)
- `src/graphics/worldBuilder.ts` — Full 7-room 3D bunker with visceral horror storytelling, animated sliding door-slot note, live CCTV feeds, observation-glass looming figure, and real 3D patrolling Stalker figure with sweeping amber work-lamp!
- `src/graphics/bodycamPost.ts` — Low-light bodycam optics, injured cracked-lens vignette, terror heartbeat/adrenaline pulse, and 4 tailored ending film treatments
- `src/audio/soundEngine.ts` — 100% procedural 3D Web Audio: intercom squelch/static/smoker's cough/breathing, optional filtered Web Speech TTS toggle, triple pipe knocks, metallic crowbar scrape, heavy door pounding, full-station blackout generator spin-down, realistic voice-cadence slow/reverse tape playback, and room-aware convolution reverb (dead acoustic vacuum in `ISO-06`!)
- `src/player/fpsController.ts` — Grounded FPS controller with Pointer Lock + drag-look fallback, crouch stealth, hiding detection, white & 365nm UV flashlight
- `src/ui/overlays.ts` — Cinema-grade diegetic HUD, live branching Intercom Dialogue Box (`1/2/3` choices), simple 4-Zone Generator Panel, simple Tape Deck, Crime-Scene Case & Suspect Dossier (`Tab`), Lock Keypads, Dual-Bulkhead Control UI, and 4 dramatic Ending Screens
- `src/game/GameApp.ts` & `src/main.ts` — Full V2 orchestrator
- `tests/story_v2.test.ts` — Exhaustive automated tests proving all 4 Acts, all dialogue branches, all 5 contradictions, stalker stealth/capture, and all 4 Endings work with zero deadlocks!
