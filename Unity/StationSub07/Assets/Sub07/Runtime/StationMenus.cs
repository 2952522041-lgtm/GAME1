using System;
using System.Linq;
using UnityEngine;
using UnityEngine.Events;
using Sub07.Domain;

namespace Sub07.Runtime
{
    internal sealed class StationMenus
    {
        readonly StationCanvas ui;
        readonly OpeningSaveStore store;
        readonly Action changed;
        public StationSettings Options { get; }

        public StationMenus(StationCanvas canvas, OpeningSaveStore storage, Action onChange = null)
        {
            ui = canvas;
            store = storage;
            Options = store?.ReadSettings() ?? new StationSettings();
            Apply();
            changed = onChange;
        }

        void Apply()
        {
            AudioListener.volume = Options.mute ? 0 : Options.volume;
            ui.Large = Options.largeCaptions;
            changed?.Invoke();
        }

        static string Switch(bool on) => on ? "开" : "关";

        public void Preferences(UnityAction back, string message = "")
        {
            var prefs = Options;
            void Amended()
            {
                Apply();
                string hint = "";
                if (store != null && !store.WriteSettings(prefs, out string error)) hint = error;
                Preferences(back, hint);
            }
            void Adjust(string label, float value, float min, float max, float step, Action<float> set)
            {
                ui.BeginRow();
                ui.Action("－  " + label, () => { set(Mathf.Max(min, value - step)); Amended(); });
                ui.Action(label + "   " + Mathf.RoundToInt(value * 100) + "%    ＋", () => { set(Mathf.Min(max, value + step)); Amended(); });
                ui.EndRow();
            }
            ui.Panel("设置", "SUB-07    /    控制、声音与画面");
            Adjust("鼠标灵敏度", prefs.sensitivity, .25f, 3, .125f, v => prefs.sensitivity = v);
            Adjust("亮度", prefs.brightness, .80f, 1.35f, .05f, v => prefs.brightness = v);
            Adjust("总音量", prefs.volume, 0, 1, .05f, v => prefs.volume = v);
            ui.BeginRow();
            ui.Action("静音    " + Switch(prefs.mute), () => { prefs.mute = !prefs.mute; Amended(); });
            ui.Action("本机配音    " + Switch(prefs.speech), () => { prefs.speech = !prefs.speech; Amended(); });
            ui.EndRow();
            ui.BeginRow();
            ui.Action("减弱晃动    " + Switch(prefs.reducedMotion), () => { prefs.reducedMotion = !prefs.reducedMotion; Amended(); });
            ui.Action("大号字幕    " + Switch(prefs.largeCaptions), () => { prefs.largeCaptions = !prefs.largeCaptions; Amended(); });
            ui.EndRow();
            ui.Action(prefs.shadows ? "画质    标准  ·  使用手电阴影" : "画质    流畅  ·  手电阴影已关", () => { prefs.shadows = !prefs.shadows; Amended(); });
            ui.Line("配音依赖 Windows 中文语音包。字幕始终开启。", 17, StationCanvas.Muted);
            if (!string.IsNullOrEmpty(message)) ui.Line(message, 17, StationCanvas.Alert);
            ui.Action("返回", back);
        }

        public void Archive(UnityAction back)
        {
            string message = "";
            var history = store?.ReadArchive(out message) ?? new CaseArchive();
            var cards = StationData.Gallery.Values.OrderBy(g => g.order).ToArray();
            void Details(GalleryEntry card)
            {
                bool unlocked = history.Contains(card.id);
                ui.Panel(unlocked ? card.title : card.lockedTitle, "留存记录   /   " + (unlocked ? card.badge : "未归档"));
                ui.Line(unlocked ? card.summary : card.lockedHint);
                if (unlocked)
                {
                    var last = history.runs.Last(r => r.ending == card.id);
                    ui.Line("最近一次   ·   " + last.evidence.Length + " 件证物   /   " + last.contradictions.Length + " 条矛盾", 18, StationCanvas.Mint);
                    if (!string.IsNullOrEmpty(last.reported)) ui.Line("接警台留存    " + OpeningStory.Clip(last.reported).title);
                }
                ui.Action("返回案卷", () => Archive(back));
            }
            ui.Panel("历次案卷", "SUB-07    /    结局归档    " + cards.Count(g => history.Contains(g.id)) + " / 7");
            if (!string.IsNullOrEmpty(message)) ui.Line(message, 17, StationCanvas.Alert);
            foreach (var card in cards)
            {
                bool open = history.Contains(card.id);
                ui.Action(open ? card.title : card.lockedTitle, () => Details(card), open ? "录" : "·");
            }
            ui.BeginRow();
            ui.Action("跨周目时间轴", () => Timeline(() => Archive(back)));
            ui.Action("返回", back);
            ui.EndRow();
        }

        public void Timeline(UnityAction back, OpeningState live = null, int index = 0)
        {
            // Read-only archive browsing on the title. An open investigation is confined
            // to its own evidence and never inherits a previous caller's testimony.
            var history = live == null ? store?.ReadArchive(out _) ?? new CaseArchive() : new CaseArchive();
            var evidence = live == null ? null : OpeningStory.Discoveries(live);
            var entries = StationData.Timeline.Values.ToArray();
            var item = entries[index];
            bool open = history.TimelineOpen(item.id, evidence);
            ui.Panel(open ? item.title : "缺少记录", (live == null ? "历次案卷" : "现场卷宗") + "   /   时间轴    " + (index+1) + " / " + entries.Length);
            ui.Line(open ? item.timestamp : "日期未核实", 19, StationCanvas.Mint);
            ui.Line(open ? item.summary : "还没有能说明这段时间发生了什么的证物。");
            ui.BeginRow();
            ui.Action("上一条", () => Timeline(back, live, (index + entries.Length - 1) % entries.Length));
            ui.Action("下一条", () => Timeline(back, live, (index + 1) % entries.Length));
            ui.EndRow();
            ui.Action("返回", back);
        }

        public void Help(UnityAction back)
        {
            ui.Panel("调查操作", "SUB-07    /    新人交接",920);
            ui.Line("鼠标环视，WASD 移动。按住 Shift 跑，按住 C 或 Ctrl 蹲下。");
            ui.Line("对准物件按 E。转动手轮时持续按住 E。");
            ui.Line("F 开关手电，U 切换紫外灯。检视时两面都能用紫外灯检查。");
            ui.Line("拖动物件翻面，滚轮缩放。按 Tab 查看卷宗或切换菜单焦点。");
            ui.Rule();
            ui.Line("搜查时先关灯，对准藏点按 E 躲入。再按一次离开。");
            ui.Line("藏好后按住空格屏息，松开换气。");
            ui.Line("按数字回应通话。拿回手机后按 P。空格可跳过演出。");
            ui.Line("Esc 关闭面板或暂停。进度会自动保存，暂停菜单也能手动存档。");
            ui.Line("不知从何查起时，打开现场卷宗，选择「分级提示」。", 18, StationCanvas.Mint);
            ui.Action("返回", back);
        }
    }
}
