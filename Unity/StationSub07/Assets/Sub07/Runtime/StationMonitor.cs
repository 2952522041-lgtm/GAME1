using System;
using System.Collections.Generic;
using System.Linq;
using Sub07.Domain;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.UI;
using static Sub07.Domain.OpeningStory;

namespace Sub07.Runtime
{
    public sealed partial class OpeningGame
    {
        const int TapeLayer = 9;
        static readonly (string date, string damaged, string caption)[] Reels =
        {
            ("2001-11-14 23:11:48", "格栅边有一点白。再往下看，全是雪花。", "一只哮喘吸入器滚到格栅边。三秒后，泵房黑了。"),
            ("2001-11-14 23:18:09", "观察窗那一截，画面断了。", "一截袖口擦过观察窗。铜扣少了一颗，线头还在。"),
            ("2004-10-19 02:36:14", "这一段只剩白道。钟还在走。", "黄帽子被人领进隔离室。走廊空了，北阁的铁板才合上。"),
            ("2004-11-14 23:00:05", "", "灰夹克过了主闸。三秒后，门栓从外头插上。")
        };
        readonly Dictionary<string,StationPivot> props = new Dictionary<string,StationPivot>();
        StationSector reel;
        Camera feed;
        RenderTexture field;
        Material filter;
        RawImage picture;
        Text fieldDate, fieldInfo, fieldToggle;
        readonly Text[] buttons = new Text[4];
        int input;
        float pan, nextField, playhead;
        bool playback;
        int originalMask;
        internal Camera MonitorCamera => feed;

        bool Interrupted()
        {
            if (!Powered(story,Corridor)) return true;
            if (!story.search.Active) return false;
            var point = world.Pursuer;
            return story.search.phase == SearchPhase.Hunting || point.sqrMagnitude < 30.25f ||
                (point-player.Feet).sqrMagnitude < 30.25f;
        }

        void OpenScreen()
        {
            if (Interrupted()) { Notice(!Powered(story,Corridor) ? "监视器黑着。检查配电盘第一路。" : "脚步太近了。先躲起来。"); return; }
            Enter(Mode.Monitor);
            world.SetSurveillance(true);
            var mount = new GameObject("值班台监控",typeof(Camera));
            mount.transform.SetParent(transform,false);
            feed = mount.GetComponent<Camera>();
            feed.enabled = false;
            feed.allowHDR = false;
            feed.clearFlags = CameraClearFlags.SolidColor;
            feed.backgroundColor = Color.black;
            feed.nearClipPlane = .06f;
            feed.farClipPlane = 38;
            originalMask = player.Eye.cullingMask;
            player.Eye.cullingMask &= ~(1<<TapeLayer);
            field = new RenderTexture(480,360,24,RenderTextureFormat.ARGB32) {name = "值班台信号"};
            field.Create();
            feed.targetTexture = field;
            feed.aspect = 4f/3;
            filter = new Material(Resources.Load<Shader>("Station/Feed"));
            ui.Panel("值班监控台", "CR-01   /   1—4 切换画面     ·     A / D 旋转镜头",820);
            var mountRect = StationCanvas.Block(ui.Content,"玻璃",Color.black).rectTransform;
            mountRect.gameObject.AddComponent<LayoutElement>().preferredHeight = 342;
            picture = new GameObject("画面",typeof(RectTransform),typeof(RawImage),typeof(Button)).GetComponent<RawImage>();
            picture.rectTransform.SetParent(mountRect,false);
            picture.rectTransform.sizeDelta = new Vector2(456,342);
            picture.material = filter;
            picture.texture = field;
            picture.GetComponent<Button>().onClick.AddListener(SwapField);
            fieldDate = ui.Stamp(picture.rectTransform,"",14,new Vector2(0,1),new Vector2(16,-8),
                new Vector2(430,26),TextAnchor.MiddleLeft,StationCanvas.Paper,true);
            fieldInfo = ui.Line("",17,StationCanvas.Mint);
            ui.BeginRow();
            for (int i=0; i<4; i++)
            {
                int channel = i;
                buttons[i] = ui.Action("CAM-0"+(i+1),()=>SelectField(channel)).GetComponentInChildren<Text>();
            }
            ui.EndRow();
            ui.BeginRow();
            fieldToggle = ui.Action("查看录像",SwapField).GetComponentInChildren<Text>();
            ui.Action("返回调查",Explore);
            ui.EndRow();
            playback = false;
            SelectField(0);
        }

        void SwapField()
        {
            playback = !playback;
            fieldToggle.text = playback ? "切回实时" : "查看录像";
            SelectField(0);
        }

        void SelectField(int index)
        {
            input = index;
            playhead = pan = nextField = 0;
            for (int i=0;i<buttons.Length;i++)
            {
                buttons[i].text = (playback ? "录像 0" : "CAM-0") + (i+1);
                buttons[i].color = i == input ? StationCanvas.Accent : StationCanvas.Paper;
            }
            if (reel) reel.gameObject.SetActive(playback && RecordingClear(story,index));
            fieldInfo.text = playback ?
                (RecordingClear(story,index) ? Reels[index].caption : Reels[index].damaged) :
                StationData.Cameras["CAM-0"+(index+1)].title + "     ·     实时     /     点击画面调出录像";
            sound.Play(StationCue.Switch);
            RenderField();
        }

        void UpdateScreen(Keyboard keys)
        {
            float dt = Time.deltaTime;
            // Monitoring is a live device. Menus and inspection freeze simulation.
            var obs = new Observation(Room,player.Feet.x,player.Feet.z,crouching:true,blocked:world.SightBlocked);
            var events = Tick(story,obs,dt);
            world.Advance(dt);
            sound.Drive(story,events,obs,dt,false);
            if (Interrupted() || story.Finished || story.InCall)
            {
                Notice("画面切断了。主廊有动静。");
                Explore();
                return;
            }
            if (keys!=null)
            {
                for (int i=0; i<4; i++)
                    if (keys[(Key)((int)Key.Digit1+i)].wasPressedThisFrame) SelectField(i);
                if (!playback)
                {
                    float shift = (keys.aKey.isPressed || keys.leftArrowKey.isPressed ? -1 : 0) +
                                  (keys.dKey.isPressed || keys.rightArrowKey.isPressed ? 1 : 0);
                    pan = Mathf.Clamp(pan + dt * shift * .58f,-.32f,.32f);
                }
            }
            playhead = (playhead + dt) % 4.6f;
            if (Time.unscaledTime >= nextField) RenderField();
        }

        static Vector3 FromWeb(float[] point) => new Vector3(point[0],point[1],-point[2]);

        void RenderField()
        {
            nextField = Time.unscaledTime + 1f/12;
            bool damaged = playback && !RecordingClear(story,input);
            float signalTime = menus.Options.reducedMotion ? 0 : (float)story.elapsed;
            filter.SetVector("_State",new Vector4(signalTime,damaged?1:0,playback && input == 0 && playhead > 3 ? 1:0,playback?1:0));
            if (playback)
            {
                fieldDate.text = "录像 0"+(input+1)+"     "+Reels[input].date;
                if (damaged) return;
                if (!reel) LoadReel();
                PoseReel();
                feed.cullingMask = 1 << TapeLayer;
            }
            else
            {
                var camera = StationData.Cameras["CAM-0"+(input+1)];
                fieldDate.text = camera.code + "     " + new DateTime(2004,11,14,23,2,0).AddSeconds(story.elapsed).ToString("yyyy-MM-dd HH:mm:ss");
                feed.cullingMask = ~(1<<TapeLayer) & ~(1<<5) & ~(1<<StationGrip.Layer);
                feed.fieldOfView = camera.fov;
                feed.transform.position = FromWeb(camera.eye);
                feed.transform.LookAt(FromWeb(camera.aim));
                feed.transform.Rotate(Vector3.up,pan * Mathf.Rad2Deg,Space.World);
            }
            feed.Render();
        }

        void LoadReel()
        {
            using var elapsedTrace = new StationTrace("reel");
            reel = Instantiate(Resources.Load<GameObject>("Station/Reel"),transform).GetComponent<StationSector>();
            foreach (Transform part in reel.GetComponentsInChildren<Transform>(true)) part.gameObject.layer = TapeLayer;
            foreach (var renderer in reel.GetComponentsInChildren<MeshRenderer>(true))
                renderer.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
            foreach (var mark in reel.pivots)
                if (!mark.limb) props[mark.label] = mark;
        }

        void PoseReel()
        {
            Transform Prop(string key) => props[key].anchor;
            void View(Vector3 eye, Vector3 focus, int fieldOfView)
            {
                feed.transform.position = eye;
                feed.transform.LookAt(focus);
                feed.fieldOfView = fieldOfView;
            }
            void Walk(string name, Vector3 at, float yaw, float portion)
            {
                var actor = Prop(name);
                actor.position = at;
                actor.rotation = Quaternion.Euler(0,yaw,0);
                foreach (var bone in reel.pivots)
                {
                    if (!bone.limb || !bone.anchor.IsChildOf(actor)) continue;
                    float phase = Mathf.Sin(portion*19) * (bone.at.x < props[name].at.x ? -1 : 1);
                    float angle = bone.label switch
                    {
                        "Hip" => -22 * phase, "Knee" => 24 * Mathf.Max(0,-phase), "Sleeved shoulder" => 14 * phase, _=>0
                    };
                    bone.anchor.localRotation = Quaternion.Euler(angle,0,0);
                }
            }
            float t = playhead;
            Prop("Recorded worker").gameObject.SetActive(input >= 2);
            Prop("Recorded escort").gameObject.SetActive(input == 2);
            Prop("Recorded hat").gameObject.SetActive(input == 2);
            switch (input)
            {
                case 0:
                    View(new Vector3(5.65f,2.86f,-3.14f),new Vector3(9.32f,.036f,-6.585f),5);
                    float roll = Mathf.SmoothStep(0,1,t/2.78f);
                    var bottle = Prop("Recorded inhaler");
                    // Roll the canister on the apron, then onto the raised concrete lip.
                    float curb = .024f*Mathf.SmoothStep(0,1,(roll-.29f)/.15f);
                    bottle.position = props["Recorded inhaler"].at + new Vector3(.51f*roll,.005f+curb+.006f*Mathf.Abs(Mathf.Sin(roll*15)),-.12f*roll);
                    bottle.rotation = Quaternion.Euler(0,-332*roll,0);
                    break;
                case 1:
                    View(new Vector3(-3.86f,2.83f,10.52f),new Vector3(.54f,1.56f,4.17f),8);
                    Prop("Recorded sleeve").position = props["Recorded sleeve"].at + Vector3.right * Mathf.SmoothStep(0,1.68f,(t-.18f)/3.6f);
                    Prop("Recorded sleeve").rotation = Quaternion.Euler(0,0,9*Mathf.Sin(t*1.6f));
                    break;
                case 2:
                    View(new Vector3(17,2.25f,.65f),new Vector3(9.5f,1.65f,1.23f),54);
                    float walk = Mathf.SmoothStep(0,1,(t-.05f)/2.8f);
                    Walk("Recorded worker",new Vector3(14.14f,0,-.61f+4.15f*walk),0,walk);
                    Walk("Recorded escort",new Vector3(13.81f,0,-.02f+4.16f*walk),0,walk);
                    Prop("Loft trapdoor hinge").localRotation = Quaternion.Euler(Mathf.SmoothStep(-74,0,(t-2.9f)/.85f),0,0);
                    Prop("Recorded surface hinge").localRotation = Quaternion.identity;
                    break;
                default:
                    View(new Vector3(14.67f,2.38f,-1.58f),new Vector3(18.73f,1.15f,0),49);
                    float arrival = Mathf.SmoothStep(0,1,(t-.05f)/2.45f);
                    Walk("Recorded worker",new Vector3(19.75f-3.9f*arrival,0,-.43f-.22f*arrival),-90,arrival);
                    Prop("Recorded surface hinge").localRotation = Quaternion.Euler(0,Mathf.SmoothStep(-80,0,(t-1.95f)/.98f),0);
                    Prop("Keeper at the far jamb").localPosition = new Vector3(-.22f,1.41f,-1.94f-Mathf.SmoothStep(0,.29f,(t-3)/.18f));
                    break;
            }
        }

        void CloseScreen()
        {
            if (!feed && !field && !reel && !filter) return;
            if (world && world.Sector && player) world.SetSurveillance(false);
            if (player && player.Eye) player.Eye.cullingMask = originalMask;
            if (feed) { feed.targetTexture = null; Destroy(feed.gameObject); }
            if (field) { field.Release(); Destroy(field); }
            if (filter) Destroy(filter);
            if (reel) Destroy(reel.gameObject);
            props.Clear();
            feed = null;
            field = null;
            reel = null;
            filter = null;
        }
    }
}
