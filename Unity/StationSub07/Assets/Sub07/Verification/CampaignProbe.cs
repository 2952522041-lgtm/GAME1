using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using Sub07.Domain;
using Sub07.Runtime;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.LowLevel;
using UnityEngine.SceneManagement;
using UnityEngine.UI;
using static Sub07.Domain.OpeningStory;

namespace Sub07.Verification
{
    // Standalone acceptance runner. Only consumes actions in a disposable slot.
    // The character walks through real colliders. No granting evidence, teleporting
    // between rooms, invoking story mutations or bypassing the UI for a choice.
    public sealed partial class CampaignProbe : MonoBehaviour
    {
        Keyboard keyboard;
        OpeningGame game;
        OpeningState S => game.State;
        FirstPersonPlayer Player => game.Player;
        OpeningSaveStore store;
        string folder, step;
        int number;
        bool pictures;
        readonly string[] args = Environment.GetCommandLineArgs();
        static float Number(string text) => float.Parse(text, CultureInfo.InvariantCulture);
        static void Require(bool ok, string reason)
        {
            if (!ok) throw new InvalidOperationException(reason);
        }

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        static void Install()
        {
            if (Application.isEditor || !Environment.GetCommandLineArgs().Contains("-sub07-campaign")) return;
            var runner = new GameObject("Campaign verification");
            DontDestroyOnLoad(runner);
            runner.AddComponent<CampaignProbe>();
        }

        IEnumerator Start()
        {
            Application.runInBackground = true;
            InputSystem.settings.backgroundBehavior = InputSettings.BackgroundBehavior.IgnoreFocus;
            var pending = new Stack<IEnumerator>();
            pending.Push(Run());
            while (pending.Count > 0)
            {
                object yielded;
                try
                {
                    if (!pending.Peek().MoveNext()) { pending.Pop(); continue; }
                    yielded = pending.Peek().Current;
                    if (yielded is IEnumerator nested) { pending.Push(nested); continue; }
                }
                catch (Exception error)
                {
                    Debug.LogError($"SUB07_CAMPAIGN_FAIL step={number} {step}\n{Status()}\n{error}");
                    Application.Quit(1);
                    break;
                }
                yield return yielded;
            }
        }

        string Status()
        {
            if (!game) return SceneManager.GetActiveScene().name;
            var q = S.search;
            return FormattableString.Invariant($"at={Player.Feet:F2} t={S.elapsed:F2} act={S.act} call={S.activeDialogueId} lamp={Player.FlashlightOn} uv={Player.Ultraviolet} hiding={S.Hidden} blackout={S.blackoutSeconds:F2} search={q.phase}:{q.age:F2} delay={q.delay:F2} hurt={q.injuries} guard=({q.x:F2},{q.z:F2}) suspicion={S.yard.suspicion:F2} caught={S.yard.catches} ending={S.ending}");
        }

        IEnumerator Run()
        {
            int i = Array.IndexOf(args,"-sub07-smoke-slot");
            Require(i >= 0 && i+1 < args.Length, "Missing isolated slot.");
            Require(Guid.TryParse(args[i+1],out Guid id), "Invalid slot.");
            folder = Path.Combine(Path.GetTempPath(), "Sub07-smoke-" + id.ToString("N"));
            store = new OpeningSaveStore(folder);
            pictures = args.Contains("-sub07-stills");
            traceFrames = !pictures && !args.Contains("-sub07-measure") && !args.Contains("-sub07-film");
            keyboard = InputSystem.AddDevice<Keyboard>();
            var lines = File.ReadAllLines(Path.Combine(folder,"steps.txt"));
            yield return null;
            yield return null;
            foreach (var line in lines)
            {
                step = line.Trim();
                if (step.Length == 0 || step.StartsWith("#")) continue;
                number++;
                Debug.Log("SUB07_STEP " + number + " " + step + " " + Status());
                if (captureError!=null) throw captureError;
                yield return Action(step);
                if (traceFrames && frameMax>0)
                {
                    Debug.Log(FormattableString.Invariant($"SUB07_ACTION step={number} peak_ms={frameMax:F3} count={frameCount} over100={frameStalls} action={step}"));
                    frameMax=0;
                    frameCount=frameStalls=0;
                }
            }
            Require(!filming,"Missing cut command.");
            Require(game && number > 1, "Empty campaign.");
            Audit();
#if DEVELOPMENT_BUILD
            ExportMarkers();
#endif
            Debug.Log("SUB07_CAMPAIGN_PASS steps=" + number + " " + Status());
            Application.Quit(0);
        }

        // JsonUtility may round a timer's last decimal place and deserializes
        // an unset string as "". Compare every persisted field with its proper
        // tolerance and report the field path, including list order.
        static void Compare(object before, object after, string path)
        {
            if (Equals(before,after)) return;
            if (before is string || after is string)
            {
                Require((string)before + "" == (string)after + "",path + " changed.");
                return;
            }
            Require(before!=null && after!=null && before.GetType()==after.GetType(),path + " missing.");
            if (before is double time)
            {
                Require(Math.Abs(time-(double)after)<.000001,$"{path} {time:R} != {(double)after:R}");
                return;
            }
            if (before is IList list)
            {
                var other=(IList)after;
                Require(other.Count==list.Count,path + " changed size.");
                for(int i=0;i<list.Count;i++) Compare(list[i],other[i],path + "[" + i + "]");
                return;
            }
            var type=before.GetType();
            Require(!type.IsEnum && !type.IsPrimitive, $"{path} {before} != {after}");
            foreach (var field in type.GetFields(System.Reflection.BindingFlags.Instance|System.Reflection.BindingFlags.Public))
                Compare(field.GetValue(before),field.GetValue(after),path + "." + field.Name);
        }

        void Audit()
        {
            Require(game.Save(), "Save failed.");
            Require(game.AutosaveFailures==0,"A prior autosave failed before the manual save.");
            Require(store.TryLoad(out var saved,out string message), "Reload failed. " + message);
            Compare(S,saved.story,"story");
            Require(Vector3.Distance(saved.feet,Player.Feet)<.001f, "Position changed on disk.");
            var archive = store.ReadArchive(out message);
            Require(archive.Valid() && string.IsNullOrEmpty(message), "Archive invalid. " + message);
            if (S.Finished)
                Require(archive.runs.Count(r=>r.run==S.runId && r.ending==S.ending)==1, "Missing or duplicate outcome.");
            string cards = string.Join(",",archive.runs.Select(r=>r.ending).Distinct());
            int timeline = StationData.Timeline.Keys.Count(t=>archive.TimelineOpen(t));
            Debug.Log($"SUB07_AUDIT runs={archive.runs.Count} timeline={timeline} cards={cards} run={S.runId} clips={string.Join(",",Recorded(S))} proofs={string.Join(",",Discoveries(S))}");
        }

        static string[] Buttons => FindObjectsByType<Button>(FindObjectsSortMode.None).Select(b=>b.name).ToArray();
        static IEnumerator Press(string text, bool prefix=false)
        {
            yield return null;
            for (int p=0;p<6;p++)
            {
                var visible=Buttons;
                string name = visible.FirstOrDefault(v=>prefix ? v.StartsWith(text,StringComparison.Ordinal) : v==text);
                if (name!=null)
                {
                    PlayerSmoke.Click(name);
                    yield return null;
                    yield break;
                }
                string next=visible.FirstOrDefault(v=>v.StartsWith("下一页"));
                if (next==null) break;
                PlayerSmoke.Click(next);
                yield return null;
            }
            throw new InvalidOperationException("Missing " + text + " among " + string.Join(" / ",Buttons));
        }

        IEnumerator KeyDown(Key key, float seconds = 0)
        {
            InputSystem.QueueStateEvent(keyboard,new KeyboardState(key));
            yield return null;
            if (seconds > 0) yield return Wait(seconds);
            InputSystem.QueueStateEvent(keyboard,default(KeyboardState));
            yield return null;
        }

        IEnumerator Wait(float seconds)
        {
            while (seconds > 0 && game.Exploring)
            {
                game.RouteSeconds = Mathf.Min(.2f,seconds);
                seconds -= game.RouteSeconds.Value;
                yield return null;
            }
            game.RouteSeconds = 0;
        }

        void Face(float yaw, float pitch=0, bool low=false)
        {
            const float scale = .002f * Mathf.Rad2Deg;
            if (!low) Player.Step(Vector2.zero,Vector2.zero,false,false,false,0);
            var mouse = new Vector2(Mathf.DeltaAngle(Player.Yaw,yaw),Player.Pitch-pitch)/scale;
            Player.Step(Vector2.zero,mouse,low,false,false,0);
            Physics.SyncTransforms();
        }

        IEnumerator Walk(float x, float z, string gait)
        {
            Require(game.Exploring && !S.Hidden, "Movement blocked by menu, dialogue or shelter.");
            bool low=gait=="low", run=gait=="run";
            var dest = new Vector3(x,0,z);
            Player.Step(Vector2.zero,Vector2.zero,false,false,false,0);
            if (filming)
            {
                var delta=dest-Player.Feet;
                if (delta.x*delta.x+delta.z*delta.z>.16f)
                    yield return TurnTo(Mathf.Atan2(delta.x,delta.z)*Mathf.Rad2Deg,0,low);
            }
            int stuck=0, catches=S.yard.catches;
            for(int i=0;i<3600;i++)
            {
                Vector3 before = Player.Feet;
                var toward = dest - before;
                toward.y=0;
                if (!game.Exploring || S.yard.catches!=catches || toward.magnitude < .055f)
                {
                    if (game.Exploring && S.yard.catches==catches) Player.Step(Vector2.zero,Vector2.zero,low,false,false,0);
                    yield break;
                }
                float angle = Mathf.Atan2(toward.x,toward.z)*Mathf.Rad2Deg;
                float dt = Mathf.Min(realTime ? Mathf.Clamp(Time.deltaTime,.001f,.065f) : .064f, toward.magnitude/(low?1.12f:run?4.25f:2.45f));
                var mouse = new Vector2(Mathf.DeltaAngle(Player.Yaw,angle),Player.Pitch)/(.002f*Mathf.Rad2Deg);
                Player.Step(Vector2.up,mouse,low,run,false,dt);
                if (!realTime) game.RouteSeconds=dt;
                yield return null;
                if (!realTime) game.RouteSeconds=0;
                stuck=Vector3.Distance(Player.Feet,before)<.004f ? stuck+1 : 0;
                Require(stuck<7, "Cannot walk to " + dest);
            }
            throw new InvalidOperationException("Walk timed out.");
        }

        void Aim(string id, bool low)
        {
            Require(game.Exploring && !S.Hidden,"Cannot look at " + id + " in current mode.");
            Player.Step(Vector2.zero,Vector2.zero,false,false,false,0);
            Face(Player.Yaw,0,low);
            var eye=Player.Eye;
            var candidates = game.World.Targets.Where(t=>t.Id==id && t.enabled && t.Reach.enabled)
                .OrderBy(t=>Vector3.Distance(t.Reach.bounds.center,eye.transform.position));
            foreach (var t in candidates)
            {
                var bounds=t.Reach.bounds;
                foreach (var offset in new[] {Vector3.zero,Vector3.up,Vector3.down,Vector3.forward,Vector3.back,Vector3.left,Vector3.right})
                {
                    var aim=bounds.center + Vector3.Scale(bounds.extents,offset)*.84f;
                    var look=Quaternion.LookRotation(aim-eye.transform.position).eulerAngles;
                    Face(look.y,Mathf.DeltaAngle(0,look.x),low);
                    if (InvestigationTarget.InSight(eye)==t) return;
                }
            }
            throw new InvalidOperationException("Out of reach: " + id + " seen=" +
                InvestigationTarget.InSight(eye)?.Id + " target=" + game.World.Find(id)?.Reach.bounds);
        }

        // The event system can still click on an invisible UI if a render pass
        // is lost. Look for the real REC bar and a lit scene in the boot pose.
        // Only read back textures already captured for the stills suite.
        static void CheckOpeningImage(Texture2D frame)
        {
            float scale=Mathf.Min(frame.width/1280f,frame.height/720f);
            int mx=Mathf.RoundToInt(21*scale), my=frame.height-Mathf.RoundToInt(42*scale);
            int marked=0;
            for(int y=-4;y<=4;y++)
            for(int x=-1;x<=1;x++)
            {
                Color32 c=frame.GetPixel(mx+x,my+y);
                if(c.r>138 && c.g<147 && c.b<123 && c.r>c.g*1.5f) marked++;
            }
            Require(marked>=14,"Captured room lacks the HUD recording light.");
            int bright=0,dark=255;
            for(int j=3;j<=13;j++)
            for(int i=2;i<=22;i++)
            {
                if (i==12 && j==8) continue;
                Color32 c=frame.GetPixel(frame.width*i/24,frame.height*j/16);
                int value=(c.r+2*c.g+c.b)/4;
                bright=Math.Max(bright,value);
                dark=Math.Min(dark,value);
            }
            Require(bright-dark>48,"Captured room lost the scene behind the HUD.");
            Debug.Log($"SUB07_COMPOSITE rec={marked}/27 scene={dark}-{bright} size={frame.width}x{frame.height}");
        }

        IEnumerator Capture(string label)
        {
            if (!pictures) yield break;
            Require(label.All(c=>char.IsLetterOrDigit(c)||c=='-'||c=='_'),"Invalid frame name.");
            yield return new WaitForEndOfFrame();
            var target=FindFirstObjectByType<RouteDisplay>().GetComponent<Camera>().targetTexture;
            Require(target && target.IsCreated(),"Frame capture requires -sub07-offscreen.");
            var old=RenderTexture.active;
            var frame=new Texture2D(target.width,target.height,TextureFormat.RGB24,false);
            try
            {
                RenderTexture.active=target;
                frame.ReadPixels(new Rect(0,0,target.width,target.height),0,0);
                frame.Apply();
                File.WriteAllBytes(Path.Combine(folder,label+".png"),frame.EncodeToPNG());
                if (label=="room") CheckOpeningImage(frame);
            }
            finally { RenderTexture.active=old; Destroy(frame); }
        }

        IEnumerator Review(string id)
        {
            Require(Recorded(S).Contains(id),"Clip not recorded " + id);
            yield return KeyDown(Key.Tab);
            yield return Press("记录仪摘录");
            if (Recorded(S).Length>1) yield return Press(Clip(id).title);
        }

        IEnumerator Action(string line)
        {
            var a=line.Split(new[]{' '},StringSplitOptions.RemoveEmptyEntries);
            string arg = a.Length>1 ? a[1] : "", option=a.Length>2?a[2]:"";
            switch (a[0])
            {
                case "new": case "resume":
                    yield return Press(a[0]=="new"?"开始夜班清场":"继续上次调查");
                    if (Buttons.Contains("开始新调查")) yield return Press("开始新调查");
                    double limit=Time.realtimeSinceStartupAsDouble+30;
                    while (SceneManager.GetActiveScene().name!="CR-01" && Time.realtimeSinceStartupAsDouble<limit)
                        yield return null;
                    game=FindFirstObjectByType<OpeningGame>();
                    Require(game && game.World && game.Player,"Campaign failed to load.");
                    Player.RouteDriven=true;
                    game.RouteSeconds=filming ? (float?)null : 0;
                    SetProfile();
                    yield return null;
                    break;
                case "film": StartFilm(); break;
                case "cut": FinishFilm(); break;
                case "listen": yield return Listen(); break;
                case "hold": yield return new WaitForSeconds(Number(arg)); break;
                case "pan": yield return TurnTo(Number(arg),Number(option),false,Number(a[3])); break;
                case "profile": yield return Profile(arg); break;
                case "splash":
                    int caught = S.yard.catches;
                    for(int i=0;i<120 && game.Exploring && S.yard.catches==caught;i++)
                        yield return Walk(31.48f,i%2==0?-6.35f:-3.22f,"run");
                    Require(S.yard.catches>caught,"Driver never responded to splashing.");
                    break;
                case "walk": yield return Walk(Number(arg),Number(option),a.Length>3?a[3]:""); break;
                case "face": Face(Number(arg),option==""?0:Number(option)); yield return null; break;
                case "look": case "use": case "paper":
                    float from=Player.Yaw, tilt=Player.Pitch;
                    Aim(arg,a.Contains("low"));
                    if (filming)
                    {
                        float yaw=Player.Yaw, pitch=Player.Pitch;
                        Face(from,tilt,a.Contains("low"));
                        yield return TurnTo(yaw,pitch,a.Contains("low"));
                    }
                    yield return null;
                    Require(InvestigationTarget.InSight(Player.Eye)?.Id == arg,"Lost line of sight " + arg);
                    if (a[0]=="look") break;
                    yield return KeyDown(Key.E);
                    if (game.Climbing && pictures)
                    {
                        foreach (float t in new []{.36f,.74f,1.21f})
                        {
                            while (game.Climbing && game.FilmTime<t) yield return null;
                            if (game.Climbing) yield return Capture(arg+"-"+Mathf.RoundToInt(t*100));
                        }
                    }
                    while (game.Climbing) yield return null;
                    if (a[0]=="paper")
                    {
                        if (!a.Contains("front")) yield return Action("flip");
                        if (a.Contains("uv")) yield return KeyDown(Key.U);
                        yield return Press("收起物证");
                        Require(Has(S,arg),"Evidence missing " + arg);
                    }
                    break;
                case "flip":
                    yield return Press("翻到另一面");
                    yield return new WaitForSecondsRealtime(.34f);
                    break;
                case "memo":
                    yield return null;
                    var field=FindFirstObjectByType<InputField>();
                    Require(field && field.isFocused && !game.Exploring,"Memo editor did not take focus.");
                    foreach(char value in line.Substring(5))
                        field.ProcessEvent(new Event { type=EventType.KeyDown,character=value });
                    field.ForceLabelUpdate();
                    yield return null;
                    Require(S.notes==line.Substring(5) && field.text==S.notes, "Typed memo was lost.");
                    break;
                case "click": yield return Press(line.Substring(6)); break;
                case "prefix": yield return Press(line.Substring(7),true); break;
                case "code":
                    foreach(char c in arg) yield return Press(c.ToString());
                    yield return Press("确认");
                    break;
                case "say":
                    foreach(string reply in a.Skip(1))
                    {
                        var choices=Choices(S);
                        var next=choices.FirstOrDefault(c=>c.id==reply);
                        Require(next!=null,"Reply " + reply + " unavailable. Choices " + string.Join(",",choices.Select(c=>c.id)));
                        yield return Press(next.text);
                    }
                    break;
                case "cue":
                    yield return Review(arg);
                    string proof=option=="" ? Clip(arg).proof : option;
                    yield return Press(Evidence(proof).title);
                    Require((S.cuedStatementId==arg)==(proof==Clip(arg).proof),"Unexpected evidence match.");
                    if (S.cuedStatementId==arg) Debug.Log("SUB07_MATCH " + arg + " " + proof);
                    yield return Press("返回调查");
                    break;
                case "withdraw":
                    yield return Review(arg);
                    yield return Press("撤下摘录");
                    Require(string.IsNullOrEmpty(S.cuedStatementId),"Clip still selected.");
                    yield return Press("返回调查");
                    break;
                case "review": yield return Review(arg); break;
                case "key": yield return KeyDown((Key)Enum.Parse(typeof(Key),arg), option==""?0:Number(option)); break;
                case "lamp": if(Player.FlashlightOn!=(arg=="on")) Player.Step(Vector2.zero,Vector2.zero,false,false,true,0);
                    Require(Player.FlashlightOn==(arg=="on"),"Flashlight failed."); break;
                case "wait": yield return Wait(Number(arg)); break;
                case "pause": yield return new WaitForSecondsRealtime(Number(arg)); break;
                case "shot": yield return Capture(arg); break;
                case "watch":
                    Require(game.Screening,"Missing motion at the end of the route.");
                    int index=0;
                    while (game.Screening)
                    {
                        if (pictures && game.FilmTime >= .43f+.77f*index)
                            yield return Capture((S.Finished ? S.ending : S.undergroundEnding)+"-"+index++);
                        else yield return null;
                    }
                    Require(Buttons.Contains("继续到井口")||Buttons.Contains("查看历次案卷"),"Ending card missing.");
                    break;
                case "skip":
                    yield return new WaitForSecondsRealtime(1.56f);
                    yield return KeyDown(Key.Space);
                    Require(Buttons.Contains("继续到井口")||Buttons.Contains("查看历次案卷"),"Ending card missing."); break;
                case "audit": Audit(); break;
                case "expect": case "absent":
                    bool expected=a[0]=="expect";
                    bool found=arg switch
                    {
                        "act" => S.act==int.Parse(option),
                        "call" => S.activeDialogueId==option,
                        "answer" => S.InCall && Choices(S).Any(o=>o.id==option),
                        "proof" => Has(S,option),
                        "complete" => StationData.Evidence.Keys.All(id=>Has(S,id)) &&
                            StationData.Contradictions.Keys.All(id=>Solved(S,id)) &&
                            StationData.Truths.All(pair=>Truth(S,pair.Key)==pair.Value.summary),
                        "back" => S.viewedBacks.Contains(option),
                        "memo" => S.notes==option && FindFirstObjectByType<InputField>()?.text==option,
                        "uv" => S.scanned.Contains(option),
                        "clip" => S.cuedStatementId==option,
                        "ending" => S.ending==option,
                        "exit" => S.undergroundEnding==option,
                        "zone" => Powered(S,option),
                        "text" => FindObjectsByType<Text>(FindObjectsSortMode.None).Any(t=>t.text.Contains(option)),
                        "timed" => S.loft.remaining>0, "bolt" => S.loft.bolt,
                        "sweep" => S.search.Active, "breath" => S.search.breath<1,
                        "diverted" => S.yard.diversionTicks>0,
                        "covered" => Covered(new Observation(OpeningSaveStore.RoomAt(Player.Feet),
                            Player.Feet.x,Player.Feet.z,crouching:Player.IsCrouched)),
                        "alert" => S.yard.suspicion>0,
                        "mounted" => S.mounted,
                        "hidden" => S.Hidden, "off" => !Player.FlashlightOn&&!Player.Ultraviolet,
                        "dark" => S.Blackout, "loft" => S.loft.inside,
                        "hurt" => S.search.injuries>0, "caught" => S.yard.catches>0,
                        "explore" => game.Exploring, "report" => S.yard.Reported,
                        "ui" => Buttons.Contains(option),
                        _ => throw new InvalidOperationException("Unknown assertion " + arg)
                    };
                    Require(found==expected,"Assertion failed: " + line);
                    break;
                default: throw new InvalidOperationException("Unknown step " + a[0]);
            }
        }
    }
}
