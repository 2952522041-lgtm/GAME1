using System;
using System.Linq;
using System.Collections;
using Sub07.Domain;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.SceneManagement;
using UnityEngine.UI;
using static Sub07.Domain.OpeningStory;

namespace Sub07.Runtime
{
    public sealed partial class OpeningGame : MonoBehaviour
    {
        enum Mode { Explore, Inspect, Radio, File, Recorder, Pause, Device, Keypad, Monitor, Options, Ladder, Ending, Card }
        StationCanvas ui;
        StationGrip grip;
        OpeningSaveStore store;
        StationWrites writes;
        FirstPersonPlayer player;
        OpeningVoice voice;
        StationWorld world;
        StationMenus menus;
        StationAudio sound;
        OpeningState story;
        Mode mode, afterInspect, beforePause;
        Text prompt, heading, readout, warning, meter, objective;
        PaperInspection paper;
        bool leaving, showExitCard, manualTour, suppressCrank;
        float nextSave, statusUntil, nextPaint;
        string status = "", lastTarget = "";
        Vector3 hideExit;
        float exitYaw, exitPitch;
        public OpeningState State => story;
        internal FirstPersonPlayer Player => player;
        internal StationWorld World => world;
        internal bool Exploring => mode == Mode.Explore;
        internal int AutosaveFailures => writes?.Failures ?? 0;
        internal float? RouteSeconds { get; set; }

        public void Begin(StationCanvas canvas, OpeningSaveStore storage, OpeningSave resume)
        {
            using var elapsedTrace = new StationTrace("start-session");
            ui = canvas;
            store = storage;
            if (store!=null) writes=new StationWrites(store);
            manualTour = BootMenu.PerformanceRun;
            story = resume?.story ?? new OpeningState();
            player = FirstPersonPlayer.Create(Camera.main);
            voice = gameObject.AddComponent<OpeningVoice>();
            menus = new StationMenus(ui, store, ApplySettings);
            ApplySettings();
            if (resume != null)
            {
                player.RestorePose(resume.feet, resume.yaw, resume.pitch, resume.crouched, resume.flashlightOn);
                player.SetLamp(resume.flashlightOn, resume.ultraviolet);
                hideExit = resume.hideExit;
                exitYaw = resume.exitYaw;
                exitPitch = resume.exitPitch;
                showExitCard = resume.showExitCard;
            }
            if (manualTour)
            {
                UseRadio(story);
                OpeningStory.Choose(story, Intro, "silence");
                OpeningStory.Choose(story, story.activeDialogueId, Dialogue(story.activeDialogueId).choices[0].id);
                Visit(story, "COR-02");
                OpeningStory.Choose(story, story.activeDialogueId, "take_note");
            }
            world = gameObject.AddComponent<StationWorld>();
            world.Init(player, story, menus.Options);
            grip=player.gameObject.AddComponent<StationGrip>();
            grip.Load(player);
            grip.Steady(menus.Options.reducedMotion);
            if (story.Hidden)
            {
                var spot = world.Find(story.search.hide);
                player.Shelter(spot.Pivot.seat, resume.yaw, resume.pitch);
                story.search.holding = false;
            }
            sound = gameObject.AddComponent<StationAudio>();
            sound.Begin(player,world);
            _ = StationMotion.Library;
            if (!story.Finished && !manualTour) StartCoroutine(WarmStation());
            nextSave = Time.unscaledTime + 8;
            Explore();
            if (manualTour)
                OpeningPerformance.StartRoute(player, new[] { new Vector3(0,0,-2.2f), Vector3.zero,
                    new Vector3(6,0,0), new Vector3(16,0,0) });
        }

        // Keep bulky optional sets off the title-to-play path. The synchronous
        // loads in the viewers remain valid if a player beats the prefetch.
        IEnumerator WarmStation()
        {
            if (!Application.isEditor && Array.IndexOf(Environment.GetCommandLineArgs(), "-sub07-no-prefetch")>=0)
                yield break;
            yield return null;
            yield return Resources.LoadAsync<GameObject>("Station/Exhibits");
            if (story.OnSurface || story.Finished) yield break;
            yield return Resources.LoadAsync<GameObject>("Station/Reel");
            // Only a player who survived the blackout can approach the surface.
            while (story.act < 4 && !story.Finished) yield return null;
            if (!story.Finished && !story.OnSurface)
                yield return Resources.LoadAsync<GameObject>("Station/Yard");
        }

        void ApplySettings()
        {
            player.Apply(menus.Options);
            if (grip) grip.Steady(menus.Options.reducedMotion);
            voice.SpeechEnabled = menus.Options.speech && !menus.Options.mute;
            if (world) world.Sync(true);
        }

        void Enter(Mode next)
        {
            if (mode == Mode.Monitor && next != Mode.Monitor) CloseScreen();
            if (next != Mode.Radio) voice.Stop();
            if (next != Mode.Explore)
            {
                story.search.holding = false;
                suppressCrank = true;
            }
            mode = next;
            ui.Navigation(next != Mode.Keypad);
            player.SetExploring(next == Mode.Explore);
            sound.Freeze(next == Mode.Pause || next == Mode.Options);
        }

        internal static string RoomName(string room) => room switch
        {
            "CR-01" => "值班总控室", "COR-02" => "中央主廊", "PWR-03" => "配电与旧泵房",
            "DOR-04" => "宿舍与医务角", "ARC-05" => "监控档案室", "ISO-06" => "隔离室",
            "DUCT-07" => "地下检修道", "LOFT-08" => "北阁监控夹层", "SUR-08" => "井口院落",
            "GATE-09" => "山口值班亭", _ => "封存站"
        };

        string Room => OpeningSaveStore.RoomAt(player.Feet);
        string Location => Room + "    /    " + RoomName(Room);
        string StationLine => Location + "     ·     第 " + story.act + " 幕";

        void Notice(string message, float hold = 3.6f)
        {
            status = message;
            statusUntil = Time.unscaledTime + hold;
            nextPaint = 0;
        }

        void CommitAction(string notice = null)
        {
            using var elapsedTrace = new StationTrace("commit");
            if (!string.IsNullOrEmpty(notice)) Notice(notice);
            Lamps();
            if (story.OnSurface != world.Outside)
            {
                player.RestorePose(new Vector3(19.51f,0,0),90,-14,false,false);
                showExitCard = true;
                world.Load();
            }
            // Only a current save or archive warning belongs on an ending card.
            if (showExitCard || story.Finished) statusUntil = 0;
            world.Sync();
            Autosave();
            Explore();
        }

        void Lamps()
        {
            if (story.lightsOut || story.battery <= 0)
            {
                player.SetLamp(false,false);
                story.lightsOut = false;
            }
            player.SpeedFactor = story.search.injuries > 0 && !story.OnSurface ? .83f : 1;
        }

        void Explore()
        {
            Lamps();
            if (story.Finished || showExitCard) { EndPresentation(); return; }
            if (story.InCall) { Radio(); return; }
            Enter(Mode.Explore);
            Hud();
        }

        void Hud()
        {
            using var elapsedTrace = new StationTrace("hud");
            ui.Clear();
            StationShade.Add(ui.Surface);
            int font = ui.Large ? 25 : 21;
            var top = new Vector2(0,1);
            var right = Vector2.one;
            var bottom = new Vector2(.5f,0);
            heading = ui.Stamp(ui.Surface,"",18,top,new Vector2(33,-24),new Vector2(560,36),TextAnchor.MiddleLeft,StationCanvas.Paper,true);
            readout = ui.Stamp(ui.Surface,"",17,right,new Vector2(-34,-25),new Vector2(540,34),TextAnchor.MiddleRight,StationCanvas.Mint,true);
            objective = ui.Stamp(ui.Surface,"",ui.Large ? 21 : 17,top,new Vector2(33,-62),new Vector2(770,40),TextAnchor.UpperLeft,StationCanvas.Muted,true);
            warning = ui.Stamp(ui.Surface,"",font,bottom,new Vector2(0,99),new Vector2(1040,56),TextAnchor.MiddleCenter,StationCanvas.Alert,true);
            meter = ui.Stamp(ui.Surface,"",18,bottom,new Vector2(0,73),new Vector2(990,32),TextAnchor.MiddleCenter,StationCanvas.Accent,true);
            prompt = ui.Stamp(ui.Surface,"",font,bottom,new Vector2(0,24),new Vector2(1100,52),TextAnchor.MiddleCenter,StationCanvas.Paper,true);
            ui.Stamp(ui.Surface,"·",32,new Vector2(.5f,.5f),Vector2.zero,new Vector2(34,34),TextAnchor.MiddleCenter,StationCanvas.Paper,true);
            var corner = StationCanvas.Block(ui.Surface,"REC",new Color32(219,94,64,235)).rectTransform;
            corner.anchorMin = corner.anchorMax = top;
            corner.anchoredPosition = new Vector2(21,-42);
            corner.sizeDelta = new Vector2(5,15);
            nextPaint = 0;
            Paint(InvestigationTarget.InSight(player.Eye));
        }

        string Objective()
        {
            if (story.act == 1) return story.documents.Count == 0 ? "走近值班桌，查看派工单" : "向东穿过主廊，留意焊门的底缝";
            if (story.act == 2)
            {
                if (!Has(story,"CLUE-ZHOU-DEAD")) return "沿着拖痕，去旧泵房核对交班记录";
                if (!Has(story,"CLUE-CHEN-LEFT-HAND")) return "宿舍医务角留着一本职工簿。两面都要检查";
                return "拿证据追问广播里的人，或去档案室听磁带";
            }
            if (story.Blackout) return "先关手电。避开巡灯，找桌底、床底或空铁柜";
            if (story.loft.inside) return "查看监视桌、交接条和设备。沿原梯返回主廊";
            if (story.OnSurface)
            {
                if (story.yard.shen == "waiting") return "到井口雨棚下，听听脚步声";
                if (story.yard.Reported || story.seal == SealBoth) return "山路网门在面包车后方。也可以继续调查值班亭";
                if (story.yard.phone) return "P 查看手机。北侧界桩附近有信号";
                if (story.yard.line) return "走进山口值班亭，检查桌上的电话";
                return "找山口值班亭。检查外墙接线盒和室内铁柜";
            }
            if (!story.Sealed) return "北阁梯在主廊西段。检修道深处有双闸控制台";
            if (!story.mainWheel && !story.stashOpened) return "给隔离室通电，寻找主闸手轮";
            if (!Powered(story,Exit)) return "返回泵房，给地表主闸送电";
            return "去主廊最东端，操作气密主闸";
        }

        void Paint(InvestigationTarget target)
        {
            string key = target ? target.Id : "";
            if (lastTarget == key && Time.unscaledTime < nextPaint) return;
            lastTarget = key;
            nextPaint = Time.unscaledTime + .09f;
            heading.text = StationLine;
            var lamp = player.FlashlightOn ? "白光" : player.Ultraviolet ? "365 nm" : "关灯";
            readout.text = "REC   " + TimeSpan.FromSeconds(story.elapsed).ToString(@"mm\:ss") +
                "     /     " + lamp + "   " + Mathf.RoundToInt((float)story.battery) + "%";
            objective.text = Objective();
            bool danger = story.blackoutSeconds > 0 || story.search.Active || story.yard.suspicion > 0;
            string action = target ? "E    " + PromptForTarget(target) : "";
            if (story.Hidden) action = "按住空格屏息    ·    松开换气    ·    E 离开藏身处";
            else if (target && target.Id == "exit_door" && CanCrank(story)) action = "按住 E    转动手轮";
            if (action.Length == 0)
                action = !player.RouteDriven && Application.isFocused && Cursor.lockState != CursorLockMode.Locked ?
                    "单击画面恢复视角" : "F 手电    ·    U 紫外灯    ·    C 蹲伏    ·    Tab 卷宗    ·    Esc 暂停";
            prompt.text = action;
            prompt.color = target || story.Hidden ? StationCanvas.Accent : StationCanvas.Paper;
            float suspicion = (float)(story.OnSurface ? story.yard.suspicion : story.search.detected);
            string alert = danger ? (story.OnSurface ? "车灯" : "巡灯") + "    " + Mathf.CeilToInt(suspicion) + "%" : "";
            if (story.Blackout) alert += "     停电    " + Mathf.CeilToInt((float)story.blackoutSeconds) + " 秒";
            if (story.loft.remaining > 0) alert = "他快回来了    " + Mathf.CeilToInt((float)story.loft.remaining) + " 秒";
            if (Overloaded(story)) alert = "电路过载    " + Math.Max(0,5-story.overloadSeconds).ToString("F1") + " 秒";
            if (story.crank > 0 && !story.OnSurface) alert = "手轮    " + Mathf.FloorToInt((float)story.crank * 100) + "%";
            if (story.Hidden) alert += story.search.exhausted ? "    喘息中，松开空格" : "    余气 " + story.search.breath.ToString("F1") + " 秒";
            if (story.search.injuries > 0 && !story.OnSurface) alert += "    负伤";
            if (story.OnSurface && Covered(Observe(false))) alert += "    已隐蔽";
            meter.text = alert;
            warning.text = Time.unscaledTime < statusUntil ? status : "";
        }

        Observation Observe(bool hold)
        {
            var v = player.transform.forward;
            return new Observation(Room, player.Feet.x, player.Feet.z, v.x, v.z, player.Moving, player.Sprinting,
                player.IsCrouched, player.FlashlightOn, player.Ultraviolet, hold, world.SightBlocked);
        }

        void Update()
        {
            if (leaving || story == null || !world || !sound) return;
            PollWrites();
            var keys = manualTour ? null : Keyboard.current;
            if (mode == Mode.Ladder) { UpdateLadder(keys); return; }
            if (mode == Mode.Ending) { UpdateEnding(keys); return; }
            if (keys != null && keys.escapeKey.wasPressedThisFrame)
            {
                if (ui.Typing) { UnityEngine.EventSystems.EventSystem.current.SetSelectedGameObject(null); return; }
                if (mode == Mode.Inspect) CloseInspection();
                else if (mode == Mode.Pause) Resume();
                else if (mode == Mode.Options) Pause();
                else if (mode == Mode.Radio || mode == Mode.Card) Pause();
                else if (mode != Mode.Explore) Explore();
                else if (story.Hidden) LeaveShelter();
                else Pause();
                return;
            }
            if (mode != Mode.Explore)
            {
                ui.Navigate(keys);
                if (mode == Mode.Monitor) UpdateScreen(keys);
                if (keys == null) return;
                if (mode == Mode.Inspect && keys.uKey.wasPressedThisFrame) ToggleUV();
                else if (mode == Mode.Radio) RadioInput(keys);
                else if (mode == Mode.Keypad) CodeInput(keys);
                else if (mode == Mode.Device && keys.pKey.wasPressedThisFrame && story.yard.phone) Explore();
                return;
            }
            if (keys != null && keys.tabKey.wasPressedThisFrame) { FilePanel(); return; }
            if (keys != null && keys.pKey.wasPressedThisFrame && story.yard.phone) { PhonePanel(); return; }
            if (manualTour) { world.Advance(Time.deltaTime); Paint(InvestigationTarget.InSight(player.Eye)); return; }
            if (Visit(story, Room))
            {
                world.Sync();
                Autosave();
                if (story.InCall) { Radio(); return; }
            }
            bool interact = keys != null && keys.eKey.wasPressedThisFrame;
            if (keys == null || !keys.eKey.isPressed) suppressCrank = false;
            if (story.Hidden && (interact || keys != null && keys.cKey.wasPressedThisFrame))
            {
                LeaveShelter();
                return;
            }
            var target = story.Hidden ? null : InvestigationTarget.InSight(player.Eye);
            bool winding = target && target.Id == "exit_door" && CanCrank(story);
            if (interact && target && !winding) { grip.Kick(-2.6f,.8f); Use(target); return; }
            if (interact && winding) grip.Kick(-1.8f,4.2f);
            bool crank = winding && keys != null && keys.eKey.isPressed && !suppressCrank;
            if (Advance(RouteSeconds ?? Time.deltaTime, keys != null && keys.spaceKey.isPressed, crank)) return;
            Paint(target);
            if (Time.unscaledTime >= nextSave) Autosave();
        }

        internal bool Advance(float seconds, bool hold, bool crank)
        {
            if (mode != Mode.Explore) return false;
            var input = Observe(hold);
            var events = Tick(story, input, seconds);
            Lamps();
            world.Advance(seconds);
            sound.Drive(story, events, input, seconds, crank);
            if ((events & NightEvent.Slip) != 0)
            {
                BackToHall();
                Notice("梯板在脚下弹开。北阁里又有了脚步声。");
            }
            if ((events & NightEvent.Overload) != 0) Notice("保险跳开了。先断掉不需要的线路。");
            if ((events & NightEvent.Knock) != 0) Notice("侧室门口传来两声轻响。");
            if ((events & NightEvent.Gasp) != 0) Notice("你没忍住，吸了一大口气。", 1.2f);
            if ((events & NightEvent.Pipes) != 0) Notice("有人敲响另一头的管子。巡灯转了过去。");
            if ((events & NightEvent.Restored) != 0) Notice("主廊灯又亮了。配电盘上其余三路都断着。");
            if ((events & NightEvent.Warning) != 0) Notice("铁梯在响。该走了。");
            if ((events & NightEvent.Alert) != 0) Notice("司机停住了。关灯，蹲到遮挡物后。");
            if ((events & (NightEvent.Caught | NightEvent.Hurt | NightEvent.Slip)) != 0) grip.Kick(4.8f,-3.6f);
            if ((events & NightEvent.Caught) != 0)
            {
                player.RestorePose(new Vector3(26.8f,1.82f,2.7f),90,0,true,false);
                Notice("你滚进了排水沟。再被司机抓到就走不了了。");
            }
            if ((events & NightEvent.Hurt) != 0)
            {
                if (player.Hiding) ReturnFromHide();
                player.SetLamp(false,false);
                Notice("你挣脱了。腿受了伤，不能再被抓住。");
            }
            if (story.Finished || story.InCall || Crank(story,crank,seconds))
            {
                if (player.Hiding && !story.Hidden) ReturnFromHide();
                CommitAction();
                return true;
            }
            if ((events & (NightEvent.Slip | NightEvent.Restored | NightEvent.Caught | NightEvent.Hurt)) != 0) Autosave();
            return false;
        }

        void OnApplicationFocus(bool focused)
        {
            // A background desktop window must not cost a player their last
            // breath or count down the ladder while they are switching apps.
            if (!focused && !Application.isEditor && player && !player.RouteDriven && !manualTour)
                PauseOnFocusLoss();
        }

        internal void PauseOnFocusLoss()
        {
            if (leaving || story==null || !sound || mode!=Mode.Explore) return;
            Pause();
        }

        public void Pause()
        {
            if (mode != Mode.Pause && mode != Mode.Options) beforePause = mode;
            Enter(Mode.Pause);
            ui.Panel("暂停调查", StationLine, 660);
            if (Time.unscaledTime < statusUntil) ui.Line(status, 18, StationCanvas.Accent);
            ui.Action("返回调查", Resume);
            ui.Action("立即存档", () => { if (Save()) Notice("本轮调查已保存。"); Pause(); });
            ui.BeginRow();
            ui.Action("调查操作", () => { Enter(Mode.Options); menus.Help(Pause); });
            ui.Action("设置", () => { Enter(Mode.Options); menus.Preferences(Pause); });
            ui.EndRow();
            ui.Action("返回标题", () => Leave(false));
            ui.Action("退出", () => Leave(true));
        }

        void Resume()
        {
            statusUntil = 0;
            if (beforePause == Mode.Radio && story.InCall) Radio();
            else Explore();
        }

        OpeningSave Snapshot()
        {
            nextSave = Time.unscaledTime + 8;
            return new OpeningSave
            {
                story = story, feet = player.Feet, yaw = player.Yaw, pitch = player.Pitch, crouched = player.IsCrouched,
                flashlightOn = player.FlashlightOn, ultraviolet = player.Ultraviolet, roomId = Room, showExitCard = showExitCard,
                hideExit = hideExit, exitYaw = exitYaw, exitPitch = exitPitch
            };
        }

        void PollWrites()
        {
            var warning = writes?.TakeWarning();
            if (warning!=null) Notice(warning,12);
        }

        void Autosave()
        {
            using var trace = new StationTrace("checkpoint");
            writes?.Schedule(Snapshot());
        }

        internal bool Save()
        {
            using var trace = new StationTrace("manual-save");
            var error = writes?.SaveNow(Snapshot());
            if (error==null) return true;
            Notice(error,12);
            return false;
        }

        void Leave(bool quit)
        {
            if (leaving) return;
            if (!Save())
            {
                Pause();
                ui.Action(quit ? "放弃本次更改并退出" : "放弃本次更改并返回标题", () => FinishLeaving(quit));
                return;
            }
            FinishLeaving(quit);
        }

        void FinishLeaving(bool quit)
        {
            leaving = true;
            if (quit) BootMenu.Quit();
            else SceneManager.LoadSceneAsync("Boot");
        }

        void OnDestroy()
        {
            writes?.Finish();
            CloseScreen();
        }

        void OnApplicationQuit()
        {
            if (!leaving && story != null && player != null) Save();
        }
    }
}
