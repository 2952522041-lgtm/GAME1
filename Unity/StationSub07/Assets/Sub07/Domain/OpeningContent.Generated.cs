// Generated from migration/sub07.reference.json by scripts/export-unity-opening.mjs.
using System.Collections.Generic;

namespace Sub07.Domain
{
    public static partial class OpeningStory
    {
        private static readonly Dictionary<string, OpeningDocument> Documents = new Dictionary<string, OpeningDocument>
        {
            ["DOC-ORDER"] = new OpeningDocument("DOC-ORDER", "许明的夜班派工单", "清源托管 · 2004年11月14日", new[] { "许明，夜班清场一人。天亮交钥匙，领一万五。", "顾先生收走手机，又把“灰夹克”描重了一遍。" }, new[] { "王磊 10/19，赵建国 09/11。两张回执都没人签。" }, "顾先生的派工单上，许明排第三。"),
            ["DOC-SLOT-NOTE"] = new OpeningDocument("DOC-SLOT-NOTE", "焊门底下的纸条", "药袋内衬，折了四折", new[] { "别念出声。喇叭里的陈默正看着你的鞋。", "周海三年前就死在泵房格栅下。去看饭盒。", "他叫你封我的门时，别拉闸。沈岚。" }, new[] { "管子响三下，是我。别让他听见你回敲。" }, "沈岚叫你去格栅下认饭盒。"),
        };

        private static readonly Dictionary<string, OpeningDialogue> Dialogues = new Dictionary<string, OpeningDialogue>
        {
            ["ACT1_CHEN_INTRO"] = new OpeningDialogue("ACT1_CHEN_INTRO", "“周海”", new[] { "许师傅，把记录仪扶正。灰夹克挂破了吧？", "我叫周海。你退那两步，我都看着呢。" }, new[]
            {
                new OpeningChoice("cooperate", "周师傅，从哪儿查？", chenTrustDelta: 5, nextNodeId: "ACT1_CHEN_WELCOME"),
                new OpeningChoice("demand", "谁锁的门？", chenTrustDelta: -8, nextNodeId: "ACT1_CHEN_LOCK"),
                new OpeningChoice("silence", "等他先说。", nextNodeId: "ACT1_CHEN_WATCH"),
            }),
            ["ACT1_CHEN_WELCOME"] = new OpeningDialogue("ACT1_CHEN_WELCOME", "“周海”", new[] { "上一个也叫我周师傅。东南焊门要是响，别应。" }, new[]
            {
                new OpeningChoice("last_key", "上一个把钥匙交在哪儿？", nextNodeId: "ACT1_CHEN_KEY"),
                new OpeningChoice("end", "松开通话键。"),
            }),
            ["ACT1_CHEN_KEY"] = new OpeningDialogue("ACT1_CHEN_KEY", "“周海”", new[] { "桌角那个搪瓷缸。你也把钥匙放进去，我听一声。" }, new[]
            {
                new OpeningChoice("end", "松开通话键。"),
            }),
            ["ACT1_CHEN_LOCK"] = new OpeningDialogue("ACT1_CHEN_LOCK", "“周海”", new[] { "沈岚打坏了我的右手，我拿左手插的栓。", "小许，你又回头看什么？" }, new[]
            {
                new OpeningChoice("end", "松开通话键。"),
            }),
            ["ACT1_CHEN_WATCH"] = new OpeningDialogue("ACT1_CHEN_WATCH", "“周海”", new[] { "不说话？那我就写，二十三点到岗，无异议。" }, new[]
            {
                new OpeningChoice("end", "松开通话键。"),
            }),
            ["ACT1_SHEN_SLOT"] = new OpeningDialogue("ACT1_SHEN_SLOT", "沈岚", new[] { "别念出声。泵房格栅底下有个饭盒。", "自己看上头的名字，再决定听谁的。" }, new[]
            {
                new OpeningChoice("knock_back", "回敲三下。", shenTrustDelta: 6, unlocksEvidence: "DOC-SLOT-NOTE", nextNodeId: "ACT1_SHEN_ANSWER"),
                new OpeningChoice("take_note", "踩住纸条，收好。", unlocksEvidence: "DOC-SLOT-NOTE"),
            }),
            ["ACT1_SHEN_ANSWER"] = new OpeningDialogue("ACT1_SHEN_ANSWER", "沈岚", new[] { "第一个也回敲了三下。第二个只敲了两下。" }, new[]
            {
                new OpeningChoice("cover_slot", "用鞋跟挡一挡，等她收回手。", shenTrustDelta: 3, nextNodeId: "ACT1_SHEN_SLEEVE"),
                new OpeningChoice("end", "离开门缝。"),
            }),
            ["ACT1_SHEN_SLEEVE"] = new OpeningDialogue("ACT1_SHEN_SLEEVE", "沈岚", new[] { "好了。往边上让一点，我袖口挂在焊缝上了。" }, new[]
            {
                new OpeningChoice("end", "等布松了再挪脚。"),
            }),
        };

        public static readonly OpeningStatement Statement = new OpeningStatement(
            "ACT1_CHEN_INTRO", "他看得见我", "谁在下井前特意记下了我的衣着？", "DOC-ORDER", "派工单上描重的三个字，广播里的人一开口就认出来了。");
    }
}
