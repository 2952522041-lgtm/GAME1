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
        float filmTime;
        bool filmPlayed;
        int mark;
        StationMotion.Shot shot;
        Quaternion originalLook;
        Vector3 originalEye;
        Text endCaption, skip;
        Image fade;
        internal bool Climbing => mode == Mode.Ladder;
        internal bool Screening => mode == Mode.Ending;
        internal float FilmTime => filmTime;
        string CurrentEnding => story.Finished ? story.ending : story.undergroundEnding;

        void SetUpShot(string id)
        {
            shot = StationMotion.Library.Track(id);
            mark = 0;
            filmTime = 0;
            originalLook = player.Eye.transform.localRotation;
            originalEye = player.Eye.transform.localPosition;
            ui.Clear();
            StationShade.Add(ui.Surface);
            fade = StationCanvas.Block(ui.Surface,"过场",Color.black);
            StationCanvas.Fill(fade.rectTransform);
        }

        void RestoreView()
        {
            player.Eye.transform.localPosition = originalEye;
            player.Eye.transform.localRotation = originalLook;
            player.Eye.fieldOfView = 68;
            shot = null;
        }

        static bool Skip(Keyboard keys) => keys != null &&
            (keys.spaceKey.wasPressedThisFrame || keys.escapeKey.wasPressedThisFrame);

        void StartLadder(bool up)
        {
            if (up) sound.Play(StationCue.Ladder);
            if (menus.Options.reducedMotion)
            {
                CommitAction(up ? "头顶有一本活页夹。记住下梯的位置。" : null);
                return;
            }
            // The motor and save file are already at the destination. Only the
            // lens travels. A reload during the climb always lands on solid floor.
            Enter(Mode.Ladder);
            Lamps();
            world.Sync(true);
            Autosave();
            world.LadderView(true);
            SetUpShot(up ? "up" : "down");
            UpdateLadder(null);
        }

        void UpdateLadder(Keyboard keys)
        {
            filmTime += Time.unscaledDeltaTime;
            var pose = shot.Evaluate(filmTime,out var look);
            player.Eye.transform.SetPositionAndRotation(pose.eye,look);
            float phase = Mathf.Clamp01(filmTime/shot.seconds);
            if (mark<2 && phase>(mark+1)*.32f) { sound.Play(StationCue.Ladder); mark++; }
            fade.color = new Color(0,0,0,1-Mathf.SmoothStep(0,1,Mathf.Min(phase,1-phase)*7));
            if (phase<1 && !Skip(keys)) return;
            RestoreView();
            world.LadderView(false);
            if (story.loft.inside && Time.unscaledTime >= statusUntil) Notice("活页夹在上面。记住下梯的位置。");
            Explore();
        }

        void EndPresentation()
        {
            if (filmPlayed || menus.Options.reducedMotion)
            {
                EndCard();
                return;
            }
            Enter(Mode.Ending);
            SetUpShot(CurrentEnding);
            world.Stage(shot.id);
            endCaption = ui.Stamp(ui.Surface,"",ui.Large?28:23,new Vector2(.5f,0),new Vector2(0,55),
                new Vector2(1020,102),TextAnchor.MiddleCenter,StationCanvas.Paper,true);
            skip = ui.Stamp(ui.Surface,"",16,new Vector2(1,0),new Vector2(-32,16),new Vector2(320,38),
                TextAnchor.MiddleRight,StationCanvas.Muted,true);
            UpdateEnding(null);
        }

        void UpdateEnding(Keyboard keys)
        {
            filmTime += Time.unscaledDeltaTime;
            float t = Mathf.Clamp01(filmTime/shot.seconds);
            var frame = shot.Evaluate(filmTime,out var look);
            world.Present(shot.id,frame,look,filmTime);
            sound.Movie(frame);
            while (mark<shot.marks.Length && filmTime>=shot.marks[mark].time)
                sound.Cue(shot.marks[mark++].name);
            var lines = StationData.Endings[shot.id].lines;
            endCaption.text = lines[Mathf.Min(lines.Length - 1,(int)(t*lines.Length))];
            float edge = Mathf.Max(1-filmTime*4,(t-.946f)/.054f,frame.cut,frame.powerDown*.92f);
            fade.color = new Color(0,0,0,Mathf.Clamp01(edge));
            bool ready = filmTime >= StationMotion.Library.skip;
            if (ready) skip.text = "空格    跳过";
            if (t < 1 && !(ready && Skip(keys))) return;
            bool dawn = shot.id == "act5_dawn_witness" || shot.id == "act5_full_reckoning";
            filmPlayed = true;
            RestoreView();
            world.Dawn = dawn ? 1 : 0;
            world.EndShot();
            sound.Cut();
            EndCard();
        }

        void EndCard()
        {
            writes?.Finish();
            PollWrites();
            Enter(Mode.Card);
            ui.Panel(StationData.Endings[CurrentEnding].title,showExitCard ? "地下卷宗    /    井口" : "夜班清场    /    本轮结束",944);
            var lines = showExitCard ? StationData.Endings[CurrentEnding].lines : EndingLines(story);
            foreach (var line in lines) ui.Line(line,19);
            ui.Rule();
            ui.Line("随身证据  " + Discoveries(story).Length + "    ·    录音摘录  " + Recorded(story).Length +
                    "    ·    已核实矛盾  " + StationData.Contradictions.Keys.Count(id => Solved(story,id)),17,StationCanvas.Mint);
            if (Time.unscaledTime < statusUntil) ui.Line(status,16,StationCanvas.Alert);
            if (showExitCard)
            {
                ui.Action("继续到井口", () =>
                {
                    showExitCard = filmPlayed = false;
                    Autosave();
                    Explore();
                });
            }
            else ui.Action("查看历次案卷", () => { Enter(Mode.Options); menus.Archive(EndCard); });
            ui.BeginRow();
            ui.Action("返回标题", () => Leave(false));
            ui.Action("退出", () => Leave(true));
            ui.EndRow();
        }
    }
}
