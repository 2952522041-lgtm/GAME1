using System;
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
        OpeningChoice[] responses = Array.Empty<OpeningChoice>();
        int responseStart, filePage;
        bool ringing;
        Text uvButton;

        void Inspect(OpeningDocument doc, Mode origin)
        {
            using var elapsedTrace = new StationTrace("inspect");
            Enter(Mode.Inspect);
            afterInspect = origin;
            ui.Clear();
            ui.Surface.gameObject.AddComponent<Image>().color = new Color32(7, 12, 13, 221);
            paper = PaperInspection.Create(ui.Surface, ui.Font, doc, () =>
            {
                if (Flip(story, doc.id)) Autosave();
            });
            paper.ReducedMotion = menus.Options.reducedMotion;
            paper.OnScan = back =>
            {
                if (Scan(story, doc.id, back)) { sound.Play(StationCue.Ping); Autosave(); }
            };
            ui.Stamp(ui.Surface, "物证检视   /   拖动翻面    ·    滚轮缩放    ·    U 紫外灯",
                17, new Vector2(.5f,0), new Vector2(0,78),new Vector2(900,29), TextAnchor.MiddleCenter,StationCanvas.Muted);
            ui.DockBottom();
            ui.Action("翻到另一面", () => { paper.TurnOver(); sound.Play(StationCue.Paper); });
            uvButton = ui.Action("开启紫外灯", ToggleUV).GetComponentInChildren<Text>();
            ui.Action("收起物证", CloseInspection);
            sound.Play(StationCue.Paper);
        }

        void ToggleUV()
        {
            if (!paper) return;
            paper.ToggleUV();
            uvButton.text = paper.Lit ? "关闭紫外灯" : "开启紫外灯";
            sound.Play(StationCue.Switch);
        }

        void CloseInspection()
        {
            paper = null;
            sound.Play(StationCue.Paper);
            if (afterInspect == Mode.File) FilePanel(filePage);
            else Explore();
        }

        void Radio(int page = 0, bool speak = true)
        {
            using var elapsedTrace = new StationTrace("dialogue");
            Enter(Mode.Radio);
            var node = Dialogue(story.activeDialogueId);
            responses = Choices(story);
            ringing = node.speaker == "GU" && !story.yard.answered;
            if (ringing)
            {
                ui.Panel("电话响了", story.yard.call == "gate_phone" ? "山口值班亭    /    座机" : "许明的手机    /    来电");
                ui.Line("铃声一阵一阵。号码没有存进通讯录。");
                ui.Action("接听来电", Answer, "1");
                sound.Play(StationCue.Ring);
                return;
            }
            string channel = node.channel switch
            {
                "pa_intercom" => "广播对讲机", "slot_whisper" => "门缝传声",
                "duct_handset" => "检修道听筒", "telephone" => "电话通话", _ => RoomName(Room)
            };
            ui.Panel(node.speakerLabel, channel + "    /    REC   ·   " + (story.OnSurface ? "地表" : "井下"), 894);
            foreach (string line in node.lines) ui.Line(line,22);
            ui.Rule();
            const int limit = 5;
            responseStart = page * limit;
            for (int i = responseStart; i < Math.Min(responseStart+limit,responses.Length); i++)
            {
                var option = responses[i];
                ui.Action(option.text, () => Reply(option.id), (i - responseStart + 1).ToString("00"));
            }
            if (responses.Length > limit)
                Pagination(page, responses.Length, limit, index => Radio(index,false));
            if (speak) voice.Play(node.id);
        }

        void Answer()
        {
            if (AnswerGu(story)) { Autosave(); Radio(); }
        }

        void RadioInput(Keyboard keys)
        {
            if (ringing)
            {
                if (keys.digit1Key.wasPressedThisFrame || keys.eKey.wasPressedThisFrame) Answer();
                return;
            }
            for (int i = 0; i < 5 && responseStart+i < responses.Length; i++)
                if (keys[(Key)((int)Key.Digit1+i)].wasPressedThisFrame)
                {
                    Reply(responses[responseStart+i].id);
                    return;
                }
        }

        void Reply(string id)
        {
            if (!OpeningStory.Choose(story, story.activeDialogueId, id)) return;
            if (story.activeDialogueId == Unmasked) sound.Play(StationCue.Trip);
            else sound.Play(StationCue.Click);
            CommitAction();
        }

        void Pagination(int page, int count, int size, Action<int> go)
        {
            if (count <= size) return;
            int pages = (count+size-1)/size;
            ui.BeginRow(39);
            ui.Action("上一页", () => go((page+pages-1)%pages));
            ui.Action("下一页     " + (page+1) + " / " + pages, () => go((page+1)%pages));
            ui.EndRow();
        }

        void FilePanel() => FilePanel(0);

        void FilePanel(int page)
        {
            Enter(Mode.File);
            filePage = page;
            var proof = Discoveries(story);
            ui.Panel("现场卷宗", StationLine);
            ui.Line("本轮证物   " + proof.Length + "     /     记录仪   " + Recorded(story).Length +
                "     /     已核实矛盾   " + StationData.Contradictions.Keys.Count(id => Solved(story,id)),18,StationCanvas.Mint);
            const int perPage = 4;
            if (proof.Length == 0) ui.Line("尚未收取物证。");
            foreach (var id in proof.Skip(page*perPage).Take(perPage))
            {
                var doc = Document(id);
                ui.Action(Evidence(id).title, () =>
                {
                    if (doc != null) Inspect(doc, Mode.File);
                    else if (Tape(id) != null) Playback(id, true);
                    else EvidencePage(id);
                });
            }
            Pagination(page,proof.Length,perPage,FilePanel);
            ui.Rule();
            ui.BeginRow();
            ui.Action("记录仪摘录", () => Recorder());
            ui.Action("物证对照", () => ComparePage());
            ui.Action("人物档案", () => People());
            ui.EndRow();
            ui.BeginRow();
            ui.Action("时间轴", () => menus.Timeline(FilePanel,story));
            ui.Action("调查备忘", Notes);
            ui.Action("分级提示", () => Hints());
            ui.EndRow();
            ui.Action("返回调查", Explore);
        }

        void ReturnToFile() => FilePanel(filePage);

        void EvidencePage(string id)
        {
            var evidence = Evidence(id);
            ui.Panel(evidence.title, "物证记录   /   " + RoomName(evidence.roomId));
            if (id=="ITEM-BLUE-TICKET" || id=="ITEM-PLAYER-PHONE" || id=="ITEM-GATE-KEY")
                ui.WithObject(id=="ITEM-GATE-KEY"?"ITEM-BLUE-TICKET":id);
            ui.Line(evidence.detail);
            ui.Action("返回卷宗", ReturnToFile);
        }

        void Notes()
        {
            ui.Panel("调查备忘", "本轮自用记录    /    最多 2,048 字");
            var field = ui.Notes(story.notes, text => story.notes = text);
            ui.Action("保存并返回", () => { Autosave(); FilePanel(); });
            field.ActivateInputField();
        }

        void ComparePage(string chosen = null, int page = 0, string result = null)
        {
            string[] proof = Discoveries(story).Where(id => id != chosen && CaseArchive.Physical(id)).ToArray();
            ui.Panel("物证对照", "现场卷宗   /   两件物证互证");
            ui.Line(result ?? (chosen == null ? "选一件物证，再找另一件相互印证。" : "已选    " + Evidence(chosen).title),19,StationCanvas.Mint);
            const int limit = 5;
            foreach (var id in proof.Skip(page*limit).Take(limit))
                ui.Action(Evidence(id).title, () =>
                {
                    if (chosen == null) { ComparePage(id); return; }
                    var match = Compare(story, chosen, id);
                    if (match != null) sound.Play(StationCue.Ping);
                    ComparePage(null,0,match == null ? "这两件东西之间还缺一环。" : match.title + "   ·   " + match.conclusion);
                });
            Pagination(page,proof.Length,limit, p => ComparePage(chosen,p));
            ui.BeginRow();
            ui.Action("已核实矛盾与待查问题", Findings);
            if (chosen != null) ui.Action("重选", () => ComparePage());
            ui.Action("返回卷宗", FilePanel);
            ui.EndRow();
        }

        void Findings()
        {
            ui.Panel("线索板", "现场卷宗   /   本轮调查");
            var links = StationData.Contradictions.Values.Where(link => Solved(story,link.id)).ToArray();
            if (links.Length == 0) ui.Line("还没有两份证据能驳倒同一句话。",19,StationCanvas.Muted);
            foreach (var link in links)
            {
                ui.Action(link.title, () =>
                {
                    ui.Panel(link.title,"已核实矛盾");
                    string b = Has(story,link.evidenceB) ? link.evidenceB : link.alternateEvidenceB;
                    ui.Line(Evidence(link.evidenceA).title + "   ×   " + Evidence(b).title,18,StationCanvas.Mint);
                    ui.Line(link.conclusion);
                    ui.Action("返回线索板", Findings);
                });
            }
            foreach (var key in StationData.Truths.Keys)
            {
                var question = Truth(story,key);
                if (question != null) ui.Line(question,17,StationCanvas.Accent);
            }
            ui.Action("返回卷宗", FilePanel);
        }

        void People(int index = 0)
        {
            var people = StationData.Characters.Values.ToArray();
            var person = people[index];
            string title = person.id switch
            {
                "CHEN" when story.act >= 3 => "陈默",
                "SHEN" when story.seenDialogues.Contains("ACT1_SHEN_SLOT") || story.act >= 4 => "沈岚",
                "ZHOU" when Has(story,"CLUE-ZHOU-DEAD") => "周海",
                "WANG" when Has(story,"TAPE-WANG") || Has(story,"ITEM-HARDHAT") => "王磊",
                _ => person.name
            };
            ui.Panel(title, "人物档案   /   " + person.role);
            ui.Line(person.claimedStatus);
            ui.Line(person.knownTraits);
            ui.Line(person.portraitHint,18,StationCanvas.Muted);
            if (person.id == "CHEN" || person.id == "SHEN")
            {
                int value = person.id == "CHEN" ? story.chenTrust : story.shenTrust;
                ui.Line("通话信任度    " + value.ToString("+0;-0;0"),19,StationCanvas.Mint);
            }
            foreach (var link in StationData.Contradictions.Values.Where(o=>o.exposesCharacter==person.id && Solved(story,o.id)))
                ui.Line(link.conclusion,17,StationCanvas.Accent);
            Pagination(index,people.Length,1,People);
            ui.Action("返回卷宗",FilePanel);
        }

        void Hints(int page = 0)
        {
            var hints = StationData.Hints.Values.Where(h => h.act <= story.act).OrderByDescending(h => h.act).ToArray();
            ui.Panel("分级提示", "现场卷宗    /    每次只揭开一层");
            const int size = 6;
            foreach (var h in hints.Skip(page*size).Take(size))
                ui.Action(h.title, () => Hint(h), HintLevel(story,h.id)+"/3");
            Pagination(page,hints.Length,size,Hints);
            ui.Action("返回卷宗", FilePanel);
        }

        void Hint(HintSpec h)
        {
            int level = HintLevel(story,h.id);
            ui.Panel(h.title,"分级提示   /   已看 " + level + " 层");
            var text = new[] { h.tier1, h.tier2, h.tier3 };
            for (int i=0; i<level; i++) ui.Line(text[i],20,i==2 ? StationCanvas.Accent : StationCanvas.Paper);
            if (level < 3) ui.Action(new[] { "给我一点方向", "再具体一些", "揭开最后一层" }[level], () =>
            {
                if (NextHint(story,h.id)) { Autosave(); Hint(h); }
            });
            ui.Action("返回提示", () => Hints());
            ui.Action("返回调查", Explore);
        }

        void Recorder(int page = 0)
        {
            Enter(Mode.Recorder);
            var clips = Recorded(story);
            if (clips.Length == 1) { Review(clips[0]); return; }
            ui.Panel("记录仪摘录", "胸前记录仪   /   可回听 " + clips.Length + " 段");
            if (clips.Length == 0) ui.Line("尚未录到可以核对的通话。");
            const int size = 6;
            foreach (var id in clips.Skip(page*size).Take(size))
                ui.Action(Clip(id).title, () => Review(id),story.cuedStatementId==id ? "已选" : "·");
            Pagination(page,clips.Length,size,Recorder);
            ui.BeginRow();
            ui.Action("返回卷宗", FilePanel);
            ui.Action("返回调查", Explore);
            ui.EndRow();
        }

        void Review(string id, string feedback = "")
        {
            var clip = Clip(id);
            voice.Stop();
            ui.Panel(clip.title, "记录仪摘录    /    " + Dialogue(id).speakerLabel,900);
            string question = PromptFor(id);
            if (question != null) ui.Line("许明    " + question,18,StationCanvas.Muted);
            ui.Line(string.Join(" ",Dialogue(id).lines));
            if (story.yard.Reported)
                ui.Line(story.cuedStatementId == id ? "已交给接警台。" : "报警记录已经封存。",18,StationCanvas.Mint);
            else if (story.cuedStatementId == id)
            {
                ui.Line("已准备外放    " + clip.match,18,StationCanvas.Mint);
                ui.Action("撤下摘录", () => { if (Withdraw(story)) Autosave(); Review(id); });
            }
            else
            {
                ui.Line(clip.question,18,StationCanvas.Mint);
                var lineup = Lineup(story,id);
                if (lineup.Length == 0) ui.Line("随身物证不足，稍后再核对。",18);
                foreach (string proof in lineup)
                    ui.Action(Evidence(proof).title, () =>
                    {
                        bool matched = Cue(story,id,proof);
                        if (matched) { Autosave(); sound.Play(StationCue.Ping); }
                        Review(id, matched ? "" : "这件物证对不上这句话。");
                    });
            }
            if (feedback.Length > 0) ui.Line(feedback,18,StationCanvas.Alert);
            ui.BeginRow();
            ui.Action("回听原话", () => voice.Play(id));
            if (Recorded(story).Length > 1) ui.Action("其他摘录", () => Recorder());
            ui.Action("返回卷宗", FilePanel);
            ui.Action("返回调查", Explore);
            ui.EndRow();
        }
    }
}
