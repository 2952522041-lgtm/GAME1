using System.Collections.Generic;
using Sub07.Domain;
using UnityEngine;
using static Sub07.Domain.OpeningStory;

namespace Sub07.Runtime
{
    public sealed partial class StationWorld
    {
        readonly List<(Light lamp, float power, string circuit)> fixturesWithLight = new List<(Light, float, string)>();
        static readonly int Ambient = Shader.PropertyToID("_StationAmbient");
        static readonly int Weather = Shader.PropertyToID("_StationWeather");
        Light beam, headlights;
        StationWeather rain;
        Material sky;
        Transform stalker, seated, driver, windowFigure;
        readonly List<Transform> hips = new List<Transform>(), knees = new List<Transform>(), shoulders = new List<Transform>();
        readonly List<Transform> ankles = new List<Transform>(), elbows = new List<Transform>(), palms = new List<Transform>();
        Transform head, chest;
        Vector3 lastFeet;
        float stride, weight;
        public float Dawn { get; set; }
        public Vector3 Pursuer => Outside ? DriverPoint() : new Vector3((float)s.search.x,0,(float)s.search.z);
        public bool SightBlocked => (Outside || s.search.Active) && Physics.Linecast(
            Pursuer + Vector3.up * 1.42f, player.Eye.transform.position, Physics.DefaultRaycastLayers, QueryTriggerInteraction.Ignore);

        static Color Tint(int hex) => new Color32((byte)(hex>>16), (byte)(hex>>8), (byte)hex, 255);

        Light LightAt(string label, Vector3 position, int color, float range, float intensity)
        {
            var lamp = new GameObject(label,typeof(Light)).GetComponent<Light>();
            lamp.transform.SetParent(Sector.transform, false);
            lamp.transform.position = position;
            lamp.color = Tint(color);
            lamp.range = range;
            lamp.intensity = intensity;
            lamp.type = LightType.Point;
            return lamp;
        }

        void Fixture(string name, float x, float y, float z, int color, float range, float intensity, string circuit = "")
        {
            var lamp = LightAt(name, new Vector3(x,y,z), color, range, intensity);
            fixturesWithLight.Add((lamp, intensity, circuit));
        }

        void InstallLights()
        {
            fixturesWithLight.Clear();
            rain = null;
            headlights = null;
            RenderSettings.fog = true;
            RenderSettings.fogMode = FogMode.ExponentialSquared;
            RenderSettings.fogDensity = Outside ? .045f : .032f;
            RenderSettings.ambientMode = UnityEngine.Rendering.AmbientMode.Flat;
            RenderSettings.ambientLight = Tint(Outside ? 0x627487 : 0x47575a);
            RenderSettings.defaultReflectionMode = UnityEngine.Rendering.DefaultReflectionMode.Custom;
            RenderSettings.reflectionIntensity = .13f;
            if (Outside)
            {
                sky = new Material(Resources.Load<Shader>("Station/Sky"));
                RenderSettings.skybox=sky;
                player.Eye.clearFlags=CameraClearFlags.Skybox;
                Fixture("门廊钠灯", 34.39f,4.2f,1.2f,0xffad56,7,12,"yard");
                Fixture("值班亭日光管", 38.45f,4.25f,1.7f,0xc0dfdb,6,15);
                Fixture("雨棚灯", 24.21f,4.18f,.46f,0xb3c8e8,6,10,"yard");
                Fixture("油棚检修灯",27.38f,3.95f,-6.27f,0xffa55b,5.15f,7,"yard");
                Fixture("网门信号灯",34.4f,4.21f,-8.62f,0x84adcd,5.3f,6.1f,"yard");
                Fixture("台阶照明",20.07f,2.45f,0,0xf39752,4.6f,6);
                headlights = LightAt("车灯",new Vector3(32.4f,2.68f,-4.85f),0xffefd5,17,77);
                headlights.type = LightType.Spot;
                headlights.spotAngle = 46;
                headlights.innerSpotAngle = 21;
                rain = Sector.gameObject.AddComponent<StationWeather>();
                rain.Begin();
            }
            else
            {
                Fixture("值班台日光管",-1.37f,2.41f,1.41f,0xc6e0cd,5.9f,9,Corridor);
                Fixture("荧光屏反光",-2.3f,1.37f,2.38f,0x80ffc9,1.64f,.83f,Corridor);
                Fixture("西段廊灯",4.13f,2.36f,-.21f,0xffcf93,4.99f,8,Corridor);
                Fixture("北阁下方",8.01f,2.36f,.03f,0xb1dbdc,5.1f,9,Corridor);
                Fixture("东段廊灯",14.49f,2.46f,-.29f,0xe4dfbf,5.83f,11,Corridor);
                Fixture("气密主闸",17.95f,2.14f,.11f,0xff9a53,3.5f,3.8f,Exit);
                Fixture("主闸指示灯",18.16f,1.22f,-.6f,0xff3824,1.82f,.94f);
                Fixture("泵井工作灯",9.51f,2.04f,-6.8f,0xffb059,4.6f,8,"pump");
                Fixture("配电盘小灯",10.44f,1.94f,-4.99f,0xb4c9ca,2.7f,3,"pump");
                Fixture("宿舍顶灯",15.28f,2.61f,-5.39f,0xfce4c6,6.3f,12,DormArchive);
                Fixture("档案桌",8.13f,2.34f,6.52f,0xf1e9cd,5.7f,13,DormArchive);
                Fixture("检修灯",14.11f,2.2f,5.89f,0xe5aa7c,5,8,Isolation);
                Fixture("阀道灯",8.45f,2.13f,9.9f,0xc2cec6,4.74f,7,Isolation);
                Fixture("玻璃后",.31f,2.67f,6.8f,0x79ced7,5,8,Isolation);
                Fixture("走道应急灯",.89f,2.16f,9.41f,0x83c7d3,4.71f,5.9f,Isolation);
                Fixture("椅背小灯",-.28f,1.57f,7.73f,0xbbcebc,2.62f,.84f);
                Fixture("北阁检修灯",8.42f,6.86f,1.36f,0xf5b879,4.11f,7.6f);
                Fixture("北阁机器",10.25f,6.13f,-.27f,0x8cc7ad,2.8f,1.4f);
            }
            beam = LightAt("巡灯", Vector3.zero, Outside ? 0xffe1b6 : 0xff9f47, Outside ? 8.6f : 9.3f, Outside ? 36 : 24);
            beam.type = LightType.Spot;
            beam.spotAngle = Outside ? 65 : 49;
            beam.innerSpotAngle = 24;
        }

        void LightRoom()
        {
            bool blackout = s.Blackout;
            float brightness = options.brightness;
            Color ambient = Outside ? Color.Lerp(new Color(.099f,.151f,.208f),new Color(.46f,.44f,.39f),Dawn) :
                blackout ? new Color(.008f,.014f,.019f) : new Color(.066f,.089f,.097f);
            ambient *= brightness;
            Shader.SetGlobalVector(Ambient,new Vector4(ambient.r,ambient.g,ambient.b,blackout ? .12f : brightness));
            Shader.SetGlobalVector(Weather,new Vector4(Outside ? 1 : 0,Dawn,0,0));
            Color air = Outside ? Color.Lerp(Tint(0x324957),Tint(0x997e68),Dawn) : Tint(blackout ? 0x080e12 : 0x182528);
            RenderSettings.fogColor = air;
            player.Eye.backgroundColor = air;
            foreach (var entry in fixturesWithLight)
            {
                var lamp = entry.lamp;
                bool powered = entry.circuit switch
                {
                    "" => true, "yard" => !s.yard.breakerOff, "pump" => !blackout && s.pumpSeconds <= 0,
                    _ => Powered(s, entry.circuit)
                };
                float distance = (lamp.transform.position - player.Eye.transform.position).sqrMagnitude;
                bool show = powered && (surveillance || distance < 14 * 14);
                if (lamp.enabled != show) lamp.enabled = show;
                if (show) lamp.intensity = entry.power * brightness;
            }
            if (headlights)
            {
                float yaw = (float)Driver(s.yard).headlights * Mathf.Rad2Deg;
                headlights.transform.rotation = Quaternion.Euler(6, yaw, 0);
                headlights.intensity = (1 - Dawn) * 77;
            }
        }

        void OnDestroy()
        {
            if (!sky) return;
            if (RenderSettings.skybox == sky) RenderSettings.skybox=null;
            Destroy(sky);
        }

        void InstallWheel()
        {
            if (fixtures.TryGetValue("Mounted cast-iron wheel", out var mount)) wheel = mount.anchor;
        }

        void InstallCast()
        {
            Transform Actor(string name) => fixtures.TryGetValue(name, out var pivot) ? pivot.anchor : null;
            stalker = Actor("stalkerGroup");
            windowFigure = Actor("Observation window figure");
            seated = Actor("Shen Lan behind the grille");
            driver = Actor("SUR-08 raincoat driver");
            hips.Clear();
            knees.Clear();
            shoulders.Clear();
            ankles.Clear();
            elbows.Clear();
            palms.Clear();
            head = chest = null;
            Transform moving = Outside ? driver : stalker;
            if (moving == null) throw new System.InvalidOperationException("Missing station actor");
            foreach (var mark in Sector.pivots)
            {
                if (!mark.limb || !mark.anchor.IsChildOf(moving)) continue;
                switch (mark.label)
                {
                    case "Hip": hips.Add(mark.anchor); break;
                    case "Knee": knees.Add(mark.anchor); break;
                    case "Boot at the ankle": ankles.Add(mark.anchor); break;
                    case "Bent elbow": elbows.Add(mark.anchor); break;
                    case "Work glove": palms.Add(mark.anchor); break;
                    case "Sleeved shoulder": case "Shoulder": shoulders.Add(mark.anchor); break;
                    case "Hunched shoulders": case "Shoulders and coat": chest = mark.anchor; break;
                    case "Bowed head": case "Drawn storm hood": head = mark.anchor; break;
                }
            }
            lastFeet = Pursuer;
            stride = weight = 0;
        }

        Vector3 DriverPoint()
        {
            var pose = Driver(s.yard);
            var p = new Vector3((float)pose.x,1.82f,(float)pose.z);
            // The first stop is specified at the centre of the parked van.
            if (p.z < -3.7f && p.z > -9f)
                p.x = Mathf.Min(p.x, 31.67f + .19f * (-p.z - 6.5f));
            return p;
        }

        void MoveCast(float dt)
        {
            Transform actor = Outside ? driver : stalker;
            var patrol = s.search;
            bool visible = Outside || patrol.Active;
            if (actor.gameObject.activeSelf != visible) actor.gameObject.SetActive(visible);
            beam.enabled = visible;
            if (windowFigure)
            {
                bool apparition = !options.reducedMotion && s.act == 1 && s.elapsed > 4 && s.elapsed < 7.2;
                if (windowFigure.gameObject.activeSelf != apparition) windowFigure.gameObject.SetActive(apparition);
            }
            if (seated && seated.gameObject.activeSelf != (s.act >= 2 && !s.Sealed))
                seated.gameObject.SetActive(s.act >= 2 && !s.Sealed);
            if (rain) rain.Drive(player.Eye.transform.position, (float)s.elapsed, Dawn, options.reducedMotion);
            if (!visible) { lastFeet = Pursuer; return; }
            Vector3 feet = Pursuer;
            float yaw = (float)(Outside ? Driver(s.yard).yaw : System.Math.Atan2(patrol.forwardX, patrol.forwardZ));
            Vector3 direction = new Vector3(Mathf.Sin(yaw),0,Mathf.Cos(yaw));
            float step = Mathf.Min(Vector3.Distance(feet,lastFeet),.22f);
            stride += step * 4.48f;
            if (dt > 0) weight = Mathf.MoveTowards(weight, step > .001f ? 1 : 0, dt * (step > .001f ? 17 : 5));
            lastFeet = feet;
            if (!Outside && patrol.phase == SearchPhase.Arriving)
                feet.y = Mathf.Lerp(2.8f,0,Mathf.SmoothStep(0,1,(float)patrol.age/1.5f));
            // At contact the simulation can put two points in the same place.
            // Keep the performer's head outside the player's camera while the
            // detection meter finishes counting and preserve the simulation pose.
            Vector3 separation = feet - player.Feet;
            if (Mathf.Abs(separation.y)<.7f)
            {
                separation.y=0;
                if (separation.sqrMagnitude<.64f)
                {
                    var normal=separation.sqrMagnitude>.0025f ? separation.normalized : -direction;
                    feet.x=player.Feet.x+normal.x*.8f;
                    feet.z=player.Feet.z+normal.z*.8f;
                }
            }
            float cycle = Mathf.Sin(stride) * weight;
            feet.y += Mathf.Abs(cycle)*.025f;
            var pose = Quaternion.LookRotation(-direction);
            actor.rotation = dt == 0 ? pose : Quaternion.Slerp(actor.rotation,pose,1-Mathf.Exp(-13*dt));
            actor.position = feet;
            for (int i = 0; i < hips.Count; i++)
            {
                float hand = i == 0 ? 1 : -1;
                hips[i].localRotation = Quaternion.Euler(22 * cycle * hand,0,0);
                if (i < knees.Count) knees[i].localRotation = Quaternion.Euler(-32 * Mathf.Max(0,hand*Mathf.Cos(stride)) * weight,0,0);
                if (i < shoulders.Count) shoulders[i].localRotation = Quaternion.Euler(-14 * hand * cycle,0,0);
            }
            if (chest) chest.localRotation = Quaternion.Euler(-4 * weight, -6*cycle, 1.6f*cycle);
            if (head) head.localRotation = Quaternion.Euler(2,9*Mathf.Sin((float)s.elapsed*1.7f),0);
            beam.transform.position = feet + Vector3.up * (Outside ? 1.12f : .95f) + direction * .37f + actor.right * (Outside ? .22f : -.22f);
            beam.transform.rotation = Quaternion.LookRotation(direction + Vector3.down * (.12f + .035f*cycle));
        }
    }
}
