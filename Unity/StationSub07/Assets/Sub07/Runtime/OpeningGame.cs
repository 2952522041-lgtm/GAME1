using System;
using System.Linq;
using Sub07.Domain;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.SceneManagement;
using UnityEngine.UI;

namespace Sub07.Runtime
{
    public sealed class OpeningGame : MonoBehaviour
    {
        enum Mode { Explore, Inspect, Radio, File, Recorder, Pause }
        StationCanvas ui;
        OpeningSaveStore store;
        FirstPersonPlayer player;
        OpeningVoice voice;
        InvestigationTarget note;
        OpeningState story;
        Mode mode, afterInspect, beforePause;
        Text prompt;
        bool leaving;
        float nextSave;
        string status = "";
        public OpeningState State => story;

        public void Begin(StationCanvas canvas, OpeningSaveStore storage, OpeningSave resume)
        {
            ui = canvas;
            store = storage;
            player = FirstPersonPlayer.Create(Camera.main);
            voice = gameObject.AddComponent<OpeningVoice>();
            note = FindObjectsByType<InvestigationTarget>(FindObjectsSortMode.None).Single(t => t.Id == OpeningStory.SlotNote);
            story = resume?.story ?? new OpeningState();
            if (resume != null)
                player.RestorePose(resume.feet, resume.yaw, resume.pitch, resume.crouched, resume.flashlightOn);
            if (BootMenu.PerformanceRun)
            {
                // The repeatable performance route starts after the opening calls.
                OpeningStory.UseRadio(story);
                OpeningStory.Choose(story, OpeningStory.Intro, "silence");
                OpeningStory.Choose(story, story.activeDialogueId, OpeningStory.Dialogue(story.activeDialogueId).choices[0].id);
                OpeningStory.Visit(story, "COR-02");
                OpeningStory.Choose(story, story.activeDialogueId, "take_note");
            }
            nextSave = Time.unscaledTime + 8;
            Explore();
            if (BootMenu.PerformanceRun)
                OpeningPerformance.StartRoute(player, new[] { new Vector3(0,0,-2.2f), Vector3.zero,
                    new Vector3(6,0,0), new Vector3(16,0,0) });
        }

        void Enter(Mode next)
        {
            mode = next;
            player.SetExploring(next == Mode.Explore);
            if (next != Mode.Radio) voice.Stop();
        }

        void Explore()
        {
            if (!string.IsNullOrEmpty(story.activeDialogueId)) { Radio(); return; }
            Enter(Mode.Explore);
            ui.Clear();
            var dot = ui.TextAt(ui.Surface, "·", 30);
            dot.rectTransform.sizeDelta = new Vector2(30, 32);
            dot.alignment = TextAnchor.MiddleCenter;
            prompt = ui.TextAt(ui.Surface, "", 21);
            var rect = prompt.rectTransform;
            rect.anchorMin = new Vector2(0,0);
            rect.anchorMax = new Vector2(1,0);
            rect.pivot = new Vector2(.5f, 0);
            rect.sizeDelta = new Vector2(0, 52);
            rect.anchoredPosition = new Vector2(0, 18);
            prompt.alignment = TextAnchor.MiddleCenter;
            var outline = prompt.gameObject.AddComponent<Outline>();
            outline.effectColor = Color.black;
            outline.effectDistance = new Vector2(1.4f, -1.4f);
            UpdateNote();
        }

        void UpdateNote() => note.gameObject.SetActive(story.slotNoteSlid);

        void Update()
        {
            if (leaving || story == null) return;
            var keys = Keyboard.current;
            bool acceptInput = keys != null && !BootMenu.PerformanceRun;
            if (acceptInput && keys.escapeKey.wasPressedThisFrame)
            {
                if (mode == Mode.Inspect) CloseInspection();
                else if (mode == Mode.Pause) Resume();
                else if (mode == Mode.File || mode == Mode.Recorder) Explore();
                else Pause();
                return;
            }
            if (acceptInput && mode == Mode.Radio)
            {
                var choices = OpeningStory.Dialogue(story.activeDialogueId).choices;
                for (int i = 0; i < choices.Length && i < 9; i++)
                    if (keys[(Key)((int)Key.Digit1 + i)].wasPressedThisFrame) { Choose(choices[i].id); break; }
                return;
            }
            if (mode != Mode.Explore) return;
            if (acceptInput && keys.tabKey.wasPressedThisFrame) { FilePanel(); return; }

            bool changed = OpeningStory.Visit(story, OpeningSaveStore.RoomAt(player.Feet));
            if (changed) { UpdateNote(); Save(); }
            if (!string.IsNullOrEmpty(story.activeDialogueId)) { Radio(); return; }
            var target = InvestigationTarget.InSight(player.Eye);
            if (target != null)
            {
                var doc = OpeningStory.Document(target.Id);
                prompt.text = "E   " + (doc?.title ?? "使用广播对讲机");
                if (acceptInput && keys.eKey.wasPressedThisFrame)
                {
                    if (doc != null)
                    {
                        OpeningStory.Collect(story, doc.id);
                        Save();
                        Inspect(doc, Mode.Explore);
                    }
                    else if (OpeningStory.UseRadio(story)) { Save(); Radio(); }
                }
            }
            else
            {
                prompt.text = string.IsNullOrEmpty(status)
                    ? (story.documents.Count == 0 ? "WASD 移动　·　走近桌上的派工单，按 E 检视" : "F 手电　·　C 蹲伏　·　Tab 卷宗　·　Esc 暂停")
                    : status;
            }
            if (Time.unscaledTime >= nextSave) Save();
        }

        void Inspect(OpeningDocument doc, Mode origin)
        {
            Enter(Mode.Inspect);
            afterInspect = origin;
            ui.Clear();
            ui.Surface.gameObject.AddComponent<Image>().color = new Color32(12, 19, 20, 223);
            var paper = PaperInspection.Create(ui.Surface, ui.Font, doc, () =>
            {
                if (OpeningStory.Flip(story, doc.id)) Save();
            });
            ui.DockBottom();
            ui.Action("翻到另一面", paper.TurnOver);
            ui.Action("收起物证", CloseInspection);
        }

        void CloseInspection()
        {
            if (afterInspect == Mode.File) FilePanel();
            else Explore();
        }

        void Radio()
        {
            Enter(Mode.Radio);
            var node = OpeningStory.Dialogue(story.activeDialogueId);
            ui.Panel(node.speakerLabel, node.id.StartsWith("ACT1_CHEN") ? "总控室广播   /   接收中" : "主廊   /   门缝传声");
            foreach (string line in node.lines) ui.Line(line);
            foreach (var choice in node.choices) ui.Action(choice.text, () => Choose(choice.id));
            voice.Play(node.id);
        }

        void Choose(string id)
        {
            if (!OpeningStory.Choose(story, story.activeDialogueId, id)) return;
            Save();
            Explore();
        }

        void FilePanel()
        {
            Enter(Mode.File);
            ui.Panel("现场卷宗", OpeningSaveStore.RoomAt(player.Feet) + "    /    第 " + story.act + " 幕");
            if (story.documents.Count == 0) ui.Line("尚未收取物证。");
            foreach (var id in story.documents)
            {
                var doc = OpeningStory.Document(id);
                ui.Action(doc.title, () => Inspect(doc, Mode.File));
            }
            ui.Action("记录仪摘录", () => Recorder(""));
            ui.Action("返回调查", Explore);
        }

        void Recorder(string feedback)
        {
            Enter(Mode.Recorder);
            ui.Panel("记录仪摘录", "胸前记录仪    /    CAM-04");
            var clip = OpeningStory.Statement;
            if (!story.seenDialogues.Contains(clip.id)) ui.Line("尚未录到可以核对的通话。");
            else
            {
                ui.Line(clip.title, 23);
                ui.Line(string.Join(" ", OpeningStory.Dialogue(clip.id).lines));
                if (story.cuedStatementId == clip.id)
                {
                    ui.Line("已准备外放　" + clip.match, 18);
                    ui.Action("撤下摘录", () => { OpeningStory.Withdraw(story); Save(); Recorder(""); });
                }
                else
                {
                    ui.Line(clip.question, 18);
                    var lineup = OpeningStory.Lineup(story);
                    if (lineup.Length == 0) ui.Line("随身物证不足，稍后再核对。", 18);
                    foreach (string id in lineup)
                        ui.Action(OpeningStory.Document(id).title, () =>
                        {
                            bool matched = OpeningStory.Cue(story, clip.id, id);
                            if (matched) Save();
                            Recorder(matched ? "" : "这件物证对不上这句话。");
                        });
                }
            }
            if (!string.IsNullOrEmpty(feedback)) ui.Line(feedback, 18);
            ui.Action("返回卷宗", FilePanel);
            ui.Action("返回调查", Explore);
        }

        public void Pause()
        {
            if (mode != Mode.Pause) beforePause = mode;
            Enter(Mode.Pause);
            ui.Panel("暂停调查", OpeningSaveStore.RoomAt(player.Feet) + "    /    第 " + story.act + " 幕");
            if (!string.IsNullOrEmpty(status)) ui.Line(status, 18);
            ui.Action("返回调查", Resume);
            ui.Action("立即存档", () => { if (Save()) status = "本轮调查已保存。"; Pause(); });
            ui.Action("返回标题", () => Leave(false));
            ui.Action("退出", () => Leave(true));
        }

        void Resume()
        {
            status = "";
            if (beforePause == Mode.Radio) Radio();
            else Explore();
        }

        bool Save()
        {
            nextSave = Time.unscaledTime + 8;
            if (store == null) return true;
            var snapshot = new OpeningSave
            {
                story = story, feet = player.Feet, yaw = player.Yaw, pitch = player.Pitch, crouched = player.IsCrouched,
                flashlightOn = player.FlashlightOn, roomId = OpeningSaveStore.RoomAt(player.Feet)
            };
            if (store.TrySave(snapshot, out string message)) return true;
            status = message;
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

        void OnApplicationQuit()
        {
            if (!leaving && story != null && player != null) Save();
        }
    }
}
