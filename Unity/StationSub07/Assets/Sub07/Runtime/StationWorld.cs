using System;
using System.Collections.Generic;
using Sub07.Domain;
using UnityEngine;
using static Sub07.Domain.OpeningStory;

namespace Sub07.Runtime
{
    public sealed partial class StationWorld : MonoBehaviour
    {
        readonly List<InvestigationTarget> objects = new List<InvestigationTarget>();
        readonly Dictionary<string, StationPivot> fixtures = new Dictionary<string, StationPivot>();
        readonly List<StationPivot> breakers = new List<StationPivot>();
        readonly List<StationPivot> interlocks = new List<StationPivot>();
        readonly Dictionary<string, GameObject> rooms = new Dictionary<string, GameObject>();
        public IEnumerable<InvestigationTarget> Targets => objects;
        public StationSector Sector { get; private set; }
        public bool Outside { get; private set; }
        public InvestigationTarget Find(string id) => objects.Find(o => o.Id == id);
        BoxCollider isolation;
        string lastRoom;
        Transform wheel;
        FirstPersonPlayer player;
        StationSettings options;
        StationLens lens;
        bool background;
        OpeningState s;
        bool gateOpen;
        bool surveillance;

        public void Init(FirstPersonPlayer actor, OpeningState state, StationSettings prefs, bool forTitle = false)
        {
            player = actor;
            s = state;
            options = prefs;
            background = forTitle;
            player.Eye.nearClipPlane = .035f;
            player.Eye.farClipPlane = 75;
            lens = gameObject.AddComponent<StationLens>();
            lens.Begin(player.Eye);
            player.Eye.clearFlags = CameraClearFlags.SolidColor;
            Load();
        }

        public void Load()
        {
            using var elapsedTrace = new StationTrace("world");
            if (Sector)
            {
                if (s.OnSurface == Outside) return;
                Sector.gameObject.SetActive(false);
                Destroy(Sector.gameObject);
            }
            Outside = s.OnSurface;
            string key = "Station/" + (Outside ? "Yard" : "Bunker");
            GameObject prefab;
            using (new StationTrace(key)) prefab = Resources.Load<GameObject>(key);
            if (!prefab) throw new InvalidOperationException("Station import missing: " + key);
            using (new StationTrace("instantiate-world")) Sector = Instantiate(prefab, transform).GetComponent<StationSector>();
            Sector.name = Outside ? "SUR-08  /  GATE-09" : "SUB-07  /  地下站";
            objects.Clear();
            rooms.Clear();
            fixtures.Clear();
            breakers.Clear();
            interlocks.Clear();
            lastRoom = null;
            isolation = null;
            wheel = null;
            gateOpen = false;
            foreach (var mark in Sector.pivots)
            {
                if (!string.IsNullOrEmpty(mark.id))
                {
                    var t = mark.anchor.gameObject.AddComponent<InvestigationTarget>();
                    // Move recessed pickups into the visible mouth of their opened
                    // compartment. The exported back plane and floor stay solid.
                    if (mark.id == "DOC-LEDGER" || mark.id == "ITEM-WHEEL-BACKUP")
                        mark.anchor.position += Vector3.back * .39f;
                    if (mark.id == "ITEM-ZHOU-REMAINS") mark.anchor.position += Vector3.up * .17f;
                    if (mark.id == "TAPE-WANG") mark.anchor.position += new Vector3(0,.386f,-.12f);
                    t.Configure(mark);
                    objects.Add(t);
                }
                else if (mark.actor || mark.fixture)
                {
                    if (mark.label == "Throw lever")
                    {
                        string owner = Sector.pivots[mark.parent].id;
                        if (owner == "breaker_panel") breakers.Add(mark);
                        if (owner == "bulkhead_control") interlocks.Add(mark);
                    }
                    else fixtures[mark.label] = mark;
                }
                else if (!string.IsNullOrEmpty(mark.room) && StationData.Rooms.ContainsKey(mark.room) && !rooms.ContainsKey(mark.room))
                    rooms.Add(mark.room, mark.anchor.gameObject);
            }
            if (!background) Solids();
            InstallLights();
            InstallCast();
            PrepareStage();
            if (!Outside)
            {
                InstallWheel();
                Sector.gameObject.AddComponent<StationDisplays>().Init(this,s);
            }
            Sync(true);
            Physics.SyncTransforms();
        }

        static bool BlocksSight(string id) => id.EndsWith("wall", StringComparison.OrdinalIgnoreCase) ||
            id == "door_iso" || id == "exit_door" || id == "Perimeter mesh" || id == "Window bay" ||
            id == "Porch return" || id == "Pipe chase" || id == "Van body";

        BoxCollider Box(string label, Vector3 position, Vector3 size, bool visibleToRay, float pitch = 0)
        {
            var part = new GameObject(label);
            part.transform.SetParent(Sector.transform, false);
            part.transform.SetPositionAndRotation(position, Quaternion.Euler(pitch, 0, 0));
            if (!visibleToRay) part.layer = 2;
            var solid = part.AddComponent<BoxCollider>();
            solid.size = size;
            return solid;
        }

        void Solids()
        {
            foreach (var b in Sector.barriers)
            {
                float floor = b.label == "Exit retaining wall" ? 0 : b.floor;
                float height = b.label == "Open sump" || b.label.EndsWith("walkway edge", StringComparison.Ordinal) ? .62f :
                    b.label == "Exit retaining wall" ? 3.6f : 2.52f;
                var pos = new Vector3((b.minX+b.maxX) * .5f, floor + height * .5f, (b.minZ+b.maxZ) * .5f);
                var size = new Vector3(b.maxX-b.minX, height, b.maxZ-b.minZ);
                var solid = Box(b.label, pos, size, BlocksSight(b.label));
                if (b.label == "door_iso") isolation = solid;
            }
            if (!Outside)
            {
                Box("Lower slab", new Vector3(7,-.12f,.9f), new Vector3(24,.24f,20.2f), true);
                Box("Loft deck", new Vector3(8.35f,5.08f,1.1f), new Vector3(6.5f,.20f,5.4f), true);
                // Low casings remain solid for a crouching capsule. Entering a real
                // shelter deliberately places the eye below the desktop or mattress.
                Box("Desk front", new Vector3(-2.26f, .41f, 3.10f), new Vector3(4.22f, .82f, 1.10f), false);
                Box("Bunk", new Vector3(18.07f,.36f,-4.60f), new Vector3(1.17f,.72f,2.11f), false);
                Box("Archive locker", new Vector3(5.56f,1.02f,3.19f), new Vector3(.82f,2.04f,1.16f), false);
                return;
            }
            Box("Sill", new Vector3(19.4f,-.08f,0), new Vector3(.8f,.16f,2.76f), true);
            Box("Inner shutter", new Vector3(19.01f,1.32f,0), new Vector3(.04f,2.64f,2.76f), true);
            // Match the fourteen risers of the exported adit, including the last tread at 1.82 m.
            const float run = 3f / 14;
            for (int i = 0; i < 14; i++)
            {
                float top = .13f * (i+1);
                Box("Tread " + (i+1), new Vector3(19.8f+(i+.5f)*run,top/2,0),new Vector3(run, top, 2.76f),true);
            }
            Box("Yard deck", new Vector3(31.9f,1.72f,0), new Vector3(18.2f,.2f,20),true);
            for (int side = -1; side <= 1; side += 2)
                Box("Shaft shoulder",new Vector3(20.9f,1.72f,side*5.69f),new Vector3(3.8f,.2f,8.62f),true);
        }

        public void SetSurveillance(bool on)
        {
            surveillance = on;
            lastRoom = null;
            Cull();
        }

        void Cull()
        {
            if (Outside) return;
            var here = OpeningSaveStore.RoomAt(player.Feet);
            if (lastRoom == here) return;
            lastRoom = here;
            foreach (var pair in rooms)
            {
                var id = pair.Key;
                bool show = surveillance || id == here || id == "COR-02" ||
                    (here == "COR-02" && id != "LOFT-08") ||
                    (here == "CR-01" && id == "ISO-06") ||
                    (here == "ISO-06" && (id == "CR-01" || id == "DUCT-07")) ||
                    (here == "DUCT-07" && (id == "ISO-06" || id == "DOR-04")) ||
                    (here == "DOR-04" && id == "DUCT-07") ||
                    (here == "ARC-05" && id == "PWR-03") || (here == "PWR-03" && id == "ARC-05");
                if (pair.Value.activeSelf != show) pair.Value.SetActive(show);
            }
        }

        bool ShowTarget(InvestigationTarget item)
        {
            switch (item.Id)
            {
                case SlotNote: return s.slotNoteSlid;
                case "DOC-LETTER": case "ITEM-ARC-KEY": return s.dormUnlocked;
                case "DOC-PHOTO": return s.archiveUnlocked;
                case "DOC-LEDGER": case "ITEM-WHEEL-BACKUP": return s.stashOpened;
                case "ITEM-WHEEL-MAIN": return !s.mainWheel;
                case "ITEM-GATE-KEY": case "ITEM-BLUE-TICKET": return !s.loft.brassKey;
                case "ITEM-PLAYER-PHONE": return s.yard.cabinet && !s.yard.phone;
                case "DOC-GU-STUB": return s.yard.cabinet;
                case "ITEM-ZHOU-REMAINS": return s.pumpOpened;
                case "act5_shen_rain": return item.Pivot.label == "Stairwell bell pull" || s.yard.shen == "waiting";
                case "TAPE-WANG": case "TAPE-2001": case "TAPE-ZHAO": return !s.tapes.Contains(item.Id);
                default: return true;
            }
        }

        public void Sync(bool immediate = false)
        {
            if (s.OnSurface != Outside) { Load(); return; }
            foreach (var item in objects)
            {
                bool shown = ShowTarget(item);
                if (item.gameObject.activeSelf != shown) item.gameObject.SetActive(shown);
                bool clickable = item.Id switch
                {
                    "dorm_locker" => !s.dormUnlocked,
                    "archive_cabinet" => !s.archiveUnlocked,
                    "act5_gate_cabinet" => !s.yard.cabinet,
                    "act5_shen_rain" => s.yard.shen == "waiting",
                    "pump_grate" => !s.pumpOpened,
                    "secret_stash" => !s.stashOpened,
                    _ => true
                };
                item.Reach.enabled = !background && clickable;
            }
            if (wheel) wheel.gameObject.SetActive(s.mounted);
            Cull();
            PoseDoors(immediate);
            LightRoom();
            MoveCast(immediate ? 0 : Time.deltaTime);
        }

        void PoseDoors(bool immediate)
        {
            float dt = immediate || options.reducedMotion ? 1 : 1 - Mathf.Exp(-Time.deltaTime * 9);
            void Turn(Transform t, float degrees, bool alongX = false) =>
                t.localRotation = Quaternion.Slerp(t.localRotation, Quaternion.Euler(alongX ? degrees : 0, alongX ? 0 : degrees, 0), dt);
            foreach (var target in objects)
            {
                var t = target.transform;
                var pivot = target.Pivot;
                switch (target.Id)
                {
                    case "door_iso":
                        // Never close on an actor crossing the sill. The egress release
                        // is mechanical on the inside in case of a subsequent overload.
                        var feet = player.Feet;
                        bool held = feet.x < 5.6f && feet.z > 4;
                        gateOpen = Powered(s, Isolation) || held;
                        if (isolation) isolation.enabled = !gateOpen;
                        target.Reach.enabled = !background && !gateOpen;
                        t.position = Vector3.Lerp(t.position, pivot.at + Vector3.up * (gateOpen ? 2.57f : 0), dt);
                        break;
                    case "dorm_locker":
                        Turn(t, s.dormUnlocked ? (pivot.at.x > 16.5f ? 102 : -102) : 0);
                        break;
                    case "archive_cabinet":
                        Turn(t, s.archiveUnlocked ? (pivot.at.z > 7.1f ? 100 : -100) : 0);
                        break;
                    case "pump_grate": Turn(t,s.pumpOpened ? -101 : 0,true); break;
                    case "secret_stash":
                        t.position = Vector3.Lerp(t.position,pivot.at + Vector3.right * (s.stashOpened ? 1.69f : 0),dt);
                        break;
                }
            }
            if (fixtures.TryGetValue("Compartment 3 hinge", out var door)) Turn(door.anchor,s.yard.cabinet ? 110 : 0);
            if (fixtures.TryGetValue("Loose copper end", out var line))
                line.anchor.localRotation = Quaternion.Euler(s.yard.line ? -110 : 0,0,0);
            if (fixtures.TryGetValue("Hinged shaft cover", out var lid)) Turn(lid.anchor, s.loft.inside ? -104 : 0,true);
            if (fixtures.TryGetValue("Loft trapdoor hinge", out var flap)) Turn(flap.anchor, s.loft.inside ? -104 : 0,true);
            if (fixtures.TryGetValue("Sliding iron bolt", out var bolt))
                bolt.anchor.position = Vector3.Lerp(bolt.anchor.position,bolt.at + Vector3.left * (s.loft.bolt ? .16f : 0),dt);
            for (int i=0; i<breakers.Count; i++)
                Turn(breakers[i].anchor, ((s.zones >> i) & 1) == (i == 0 ? 1 : 0) ? 0 : (i == 0 ? -86 : 86),true);
            for (int i=0; i<interlocks.Count; i++)
                Turn(interlocks[i].anchor, s.seal == SealBoth || s.seal == (i == 0 ? SealChen : SealShen) ? 80 : 0,true);
            if (wheel) wheel.localRotation = Quaternion.Euler((float)s.crank*1080,0,0);
        }

        public void Advance(float dt)
        {
            Cull();
            PoseDoors(false);
            LightRoom();
            MoveCast(dt);
        }
    }
}
