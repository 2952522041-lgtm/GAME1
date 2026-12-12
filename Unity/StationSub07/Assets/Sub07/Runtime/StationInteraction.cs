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
        string lockId, digits = "", deckMode = "normal";
        Text entry, lockFeedback;
        bool reverse;

        string PromptForTarget(InvestigationTarget target) => target.Id switch
        {
            "pump_grate" => "抬起泵井格栅",
            "ITEM-ZHOU-REMAINS" => "检查格栅下的旧饭盒",
            "exit_door" when !story.mounted && (story.mainWheel || story.stashOpened) => "装上手轮",
            "door_iso" => "查看隔离门",
            "loft_hatch_up" => "攀上北阁铁梯",
            "loft_hatch_down" => "沿梯子下到主廊",
            "loft_pa_rig" => "检查北阁广播与录音设备",
            "loft_grille" => "隔着铁网说话",
            "blood_trail" when player.Ultraviolet => "用紫外灯检查地上的拖痕",
            "DOC-LETTER" => "取出柜里的信",
            "DOC-PHOTO" => "取出柜里的拍立得",
            "act5_gate_phone" when story.yard.Reported => "查看接警回执",
            _ => target.Caption ?? Document(target.Id)?.title ?? Tape(target.Id)?.label ?? "查看"
        };

        void Use(InvestigationTarget target)
        {
            string id = target.Id;
            var doc = Document(id);
            if (doc != null)
            {
                if (!Has(story,id) && !Collect(story,id)) { Notice("还够不到。"); return; }
                Autosave();
                Inspect(doc, Mode.Explore);
                return;
            }
            if (Tape(id) != null)
            {
                if (TakeTape(story,id))
                {
                    world.Sync();
                    Autosave();
                    sound.Play(StationCue.Click);
                    deckMode = "normal";
                    reverse = false;
                    Playback(id,false);
                }
                return;
            }
            switch (id)
            {
                case "hide_cr_desk": case "hide_dorm_bunk": case "hide_pwr_tank": case "hide_arc_cabinet":
                    Shelter(target.Pivot);
                    break;
                case "intercom_cr01": CallPA(); break;
                case "intercom_shen":
                    string node = story.seenDialogues.Contains(Handset) ? "ACT4_FINAL_STANDOFF_SHEN" : Handset;
                    if (UseRadio(story,node)) CommitAction();
                    else Notice(story.act < 4 ? "铁管里传来一声敲击，听筒还没有接通。" : "听筒里只有风声。");
                    break;
                case "loft_grille":
                    if (UseRadio(story,"ACT4_CHEN_LOFT")) CommitAction();
                    else Notice("铁网后面有一截线，顺着墙往上走。");
                    break;
                case "cctv_desk": OpenScreen(); break;
                case "blood_trail":
                    if (story.bloodTrail) { Notice(Evidence("CLUE-BLOOD-TRAIL-UV").detail); break; }
                    if (!TraceBlood(story,player.Ultraviolet)) { Notice("旧胶印下面还有一层痕迹。按 U 切换紫外灯。"); break; }
                    sound.Play(StationCue.Ping);
                    CommitAction(Evidence("CLUE-BLOOD-TRAIL-UV").detail);
                    break;
                case "breaker_panel": Breakers(); break;
                case "pump_grate":
                    story.pumpOpened = true;
                    sound.Play(StationCue.Metal);
                    if (Collect(story,"ITEM-ZHOU-REMAINS"))
                    {
                        world.Sync();
                        Autosave();
                        Inspect(Document("ITEM-ZHOU-REMAINS"),Mode.Explore);
                    }
                    break;
                case "dorm_locker": case "archive_cabinet": case "act5_gate_cabinet":
                    Keypad(id);
                    break;
                case "ITEM-ARC-KEY": Notice("铁钥匙已经收好了。钥匙牌上刻着 ARC-05。"); break;
                case "tape_deck": Deck(false); break;
                case "bulkhead_control": Seals(); break;
                case "door_iso": Notice("隔离门没电。配电盘第三路管着这道锁。"); break;
                case "ITEM-WHEEL-MAIN":
                    story.mainWheel = true;
                    sound.Play(StationCue.Metal);
                    CommitAction("拿到主闸手轮。轮心里塞着一团油布。");
                    break;
                case "secret_stash":
                    if (!OpenStash(story)) { Notice("墙上修补过一块。铁皮背后好像还有一道扣。"); break; }
                    world.Sync();
                    sound.Play(StationCue.Metal);
                    Autosave();
                    Inspect(Document("DOC-LEDGER"),Mode.Explore);
                    break;
                case "ITEM-WHEEL-BACKUP": Notice("备用手轮和总账一起收好了。"); break;
                case "loft_hatch_release":
                    if (ReleaseHatch(story)) { sound.Play(StationCue.Switch); CommitAction("检修扣松了。等铁梯空出来再爬。"); }
                    else Notice(story.loft.released ? "检修扣已经拉开。" : "上面有人压着梯板。现在打不开。");
                    break;
                case "loft_hatch_up":
                    if (!Climb(story)) { Notice(story.act < 4 ? "有人在上面。先去查清广播里的人是谁。" :
                        story.search.Active ? "铁梯在响。等他离开梯口再上去。" : "梯板扣着。找旁边墙上的检修拉扣。"); break; }
                    player.RestorePose(new Vector3(6.95f,5.18f,.72f),90,8,false,true);
                    StartLadder(true);
                    break;
                case "loft_hatch_down":
                    if (Descend(story)) { BackToHall(); StartLadder(false); }
                    break;
                case "loft_bolt":
                    if (DropBolt(story)) { sound.Play(StationCue.Metal); CommitAction("铁栓能替你争取几秒。"); }
                    else Notice(story.loft.bolt ? "铁栓已经插上了。" : "现在用不着插栓。");
                    break;
                case "loft_pa_rig": Rig(); break;
                case "ITEM-BLUE-TICKET": case "ITEM-GATE-KEY":
                    if (!TakeHook(story)) break;
                    sound.Play(StationCue.Metal);
                    CommitAction("铁丝上拴着一把铜钥匙和一张蓝票。两样都收好了。");
                    break;
                case "exit_door":
                    if (Mount(story)) { sound.Play(StationCue.Metal); CommitAction("手轮卡进了方轴。"); }
                    else Notice(!story.mounted ? "方轴空着。需要找到手轮。" : !story.Sealed ?
                        "联锁没松。先去检修道决定落哪一道闸。" : "液压泵没有动静。检查配电盘第四路。");
                    break;
                case "act5_shen_rain":
                    if (MeetShen(story)) CommitAction();
                    break;
                case "act5_yard_breaker": case "act5_fuel_drums":
                    if (Divert(story,id=="act5_yard_breaker" ? "yard_breaker" : "fuel_drums"))
                    {
                        sound.Play(StationCue.Metal);
                        CommitAction("司机转向声音传来的地方。");
                    }
                    else Notice("他已经注意过这里了。");
                    break;
                case "act5_gate_junction":
                    if (Reconnect(story)) { sound.Play(StationCue.Switch); CommitAction("线接上了。亭里响起了电话铃。"); }
                    else Notice("电话线已经接好。");
                    break;
                case "ITEM-PLAYER-PHONE":
                    if (TakePhone(story)) CommitAction("手机回到手里。按 P 查看。");
                    break;
                case "act5_gate_phone": Landline(); break;
                case "act5_ridge_signal": Mobile(); break;
                case "act5_barrier":
                    if (ReachBarrier(story)) CommitAction();
                    else Notice("网门外的山路还停着车。先想办法把地址报给 110。");
                    break;
                default: Notice("这里没有新的线索。"); break;
            }
        }

        void Shelter(StationPivot spot)
        {
            if (!Hide(story,spot.id)) return;
            hideExit = player.Feet;
            exitYaw = player.Yaw;
            exitPitch = player.Pitch;
            player.Shelter(spot.seat,spot.look);
            sound.Play(StationCue.Paper);
            CommitAction();
        }

        void ReturnFromHide() => player.RestorePose(hideExit,exitYaw,exitPitch,true,false);

        void LeaveShelter()
        {
            if (!LeaveHide(story)) return;
            ReturnFromHide();
            CommitAction();
        }

        void BackToHall()
        {
            player.RestorePose(new Vector3(5.86f,0,.55f),90,0,false,false);
            sound.Play(StationCue.Ladder);
            world.Sync(true);
        }

        void CallPA()
        {
            if (UseRadio(story)) CommitAction();
            else Notice(story.loft.unplugged ? "广播线已经拔下。梯脚的铁网还能传声。" : "通话键按下去，没有回音。");
        }

        void Breakers()
        {
            if (story.Blackout) { Notice("整块盘都没电了。"); return; }
            Enter(Mode.Device);
            ui.Panel("配电盘", "PWR-03    /    四路分配    ·    同时供电上限 2 路");
            ui.Line(Overloaded(story) ? "过载。离开面板后若连续五秒超过两路，保险会跳开。" :
                "拉动拨杆切换供电。离开面板后计时继续。",18,Overloaded(story) ? StationCanvas.Alert : StationCanvas.Mint);
            foreach (var zone in StationData.Zones.Values)
            {
                ui.Action(zone.code + "    " + zone.name + "       " + (Powered(story,zone.id) ? "●  已通电" : "○  已断开"), () =>
                {
                    if (!ToggleZone(story,zone.id)) return;
                    sound.Play(StationCue.Switch);
                    world.Sync();
                    Autosave();
                    Breakers();
                });
                ui.Line(zone.description,16,StationCanvas.Muted);
            }
            ui.Action("返回调查",Explore);
        }

        void Keypad(string id)
        {
            Enter(Mode.Keypad);
            lockId = id;
            digits = "";
            bool dorm = id == "dorm_locker", archive = id == "archive_cabinet";
            ui.Panel(dorm ? "宿舍铁柜" : archive ? "档案柜" : "三号铁柜", "四位密码    /    键盘或点按", 602);
            ui.Line(dorm ? "铁门上写着“那一夜，月日在前”。" : archive ? "锁眼磨得发亮，还能用铁钥匙开。" :
                "车班表    09 / 11  赵建国收车    ·    10 / 19  王磊下井\n赵的月，王的日。每样两位，前头添零。",18,StationCanvas.Muted);
            entry = ui.Line("—   —   —   —",27,StationCanvas.Accent);
            entry.alignment = TextAnchor.MiddleCenter;
            entry.gameObject.AddComponent<LayoutElement>().preferredHeight = 51;
            for (int i=0; i<3; i++)
            {
                ui.BeginRow(40);
                for (int j=0; j<3; j++)
                {
                    string value = (i*3+j+1).ToString();
                    ui.Action(value,()=>Digit(value));
                }
                ui.EndRow();
            }
            ui.BeginRow(40);
            ui.Action("退格",()=>Digit(""));
            ui.Action("0",()=>Digit("0"));
            ui.Action("确认",()=>Unlock(digits));
            ui.EndRow();
            if (archive && story.dormUnlocked || !archive && !dorm && Has(story,"ITEM-GATE-KEY"))
                ui.Action(archive ? "用铁钥匙开柜" : "用铜钥匙开柜",()=>Unlock(null));
            lockFeedback = ui.Line("输入四位后按确认或回车。",17,StationCanvas.Mint);
            ui.Action("返回调查",Explore);
        }

        void Digit(string value)
        {
            if (value.Length == 0) digits = digits.Length > 0 ? digits.Substring(0,digits.Length-1) : "";
            else if (digits.Length < 4) digits += value;
            entry.text = string.Join("   ",digits.PadRight(4,'—').ToCharArray());
            sound.Play(StationCue.Click);
        }

        void CodeInput(Keyboard keys)
        {
            if (keys.backspaceKey.wasPressedThisFrame) { Digit(""); return; }
            if (keys.enterKey.wasPressedThisFrame || keys.numpadEnterKey.wasPressedThisFrame) { Unlock(digits); return; }
            for (int n=0;n<=9;n++)
            {
                var top = n==0 ? Key.Digit0 : (Key)((int)Key.Digit1+n-1);
                var pad = n==0 ? Key.Numpad0 : (Key)((int)Key.Numpad1+n-1);
                if (keys[top].wasPressedThisFrame || keys[pad].wasPressedThisFrame) { Digit(n.ToString()); return; }
            }
        }

        void Unlock(string code)
        {
            if (mode != Mode.Keypad) return;
            bool ok = lockId switch
            {
                "dorm_locker" => UnlockDorm(story,code),
                "archive_cabinet" => UnlockArchive(story,code),
                _ => UnlockGate(story,code)
            };
            if (!ok)
            {
                digits = "";
                entry.text = "—   —   —   —";
                sound.Play(StationCue.Error);
                lockFeedback.text = "锁舌没动。再试一次。";
                lockFeedback.color = StationCanvas.Alert;
                return;
            }
            sound.Play(StationCue.Metal);
            if (lockId == "act5_gate_cabinet")
            {
                world.Sync();
                Autosave();
                Inspect(Document("DOC-GU-STUB"),Mode.Explore);
            }
            else CommitAction(lockId == "dorm_locker" ? "收好档案柜铁钥匙。柜子里还有一封信。" : "柜门开了。里面有张小照片。");
        }

        void Deck(bool loft)
        {
            if (!loft && !Powered(story,DormArchive)) { Notice("磁带机没电。泵房的第二路管着这张桌子。"); return; }
            Enter(Mode.Device);
            ui.Panel("磁带机",loft ? "北阁    /    监听设备" : "档案桌    /    双向磁带机");
            var tapes = story.tapes.Where(t => (t == "TAPE-ZHAO") == loft).ToArray();
            if (tapes.Length == 0) ui.Line("磁带仓空着。检查桌面、桌沿和柜子旁的架子。");
            foreach (var tape in tapes)
                ui.Action(Tape(tape).label, () => { reverse = false; deckMode = "normal"; Playback(tape,false); });
            ui.Action("返回调查",Explore);
        }

        void Playback(string id, bool fromFile, string feedback = "")
        {
            Enter(Mode.Device);
            var tape = Tape(id);
            bool loft = id == "TAPE-ZHAO";
            bool playable = !fromFile && (loft ? story.loft.inside : Powered(story,DormArchive));
            bool decoded = story.decoded.Contains(id);
            ui.Panel(tape.label,"磁带   /   " + (decoded ? "已辨认" : "未辨认"));
            ui.WithObject(id);
            if (decoded)
            {
                ui.Line(tape.decodedTranscript,22);
                ui.Action("回听录音", () => voice.Speak(tape.decodedTranscript,true,true));
            }
            else
            {
                ui.Line(tape.normalTranscript);
                ui.Line(tape.hintText,18,StationCanvas.Mint);
                if (playable)
                {
                    ui.BeginRow();
                    ui.Action(deckMode == "normal" ? "带速    原速" : "带速    慢放", () =>
                    {
                        deckMode = deckMode == "normal" ? "slow" : "normal";
                        Playback(id,false);
                    });
                    ui.Action(reverse ? "方向    倒放" : "方向    正放", () => { reverse = !reverse; Playback(id,false); });
                    ui.EndRow();
                    ui.Action("播放磁带", () =>
                    {
                        sound.Play(StationCue.Tape);
                        if (Decode(story,id,deckMode,reverse))
                        {
                            world.Sync();
                            Autosave();
                            Playback(id,false);
                            voice.Speak(tape.decodedTranscript,true,true);
                        }
                        else
                        {
                            Playback(id,false,"只有断断续续的噪音，换个带速或方向试试。");
                            voice.Speak(tape.normalTranscript,true,true);
                        }
                    });
                }
                else ui.Line(loft ? "需要北阁的监听设备。" : "档案室的磁带机可以辨认这盘带子。",18,StationCanvas.Muted);
            }
            if (!string.IsNullOrEmpty(feedback)) ui.Line(feedback,18,StationCanvas.Alert);
            if (fromFile) ui.Action("返回卷宗",ReturnToFile);
            else ui.Action(story.InCall ? "听广播" : "收起磁带", () =>
            {
                if (story.activeDialogueId == Unmasked) sound.Play(StationCue.Trip);
                Explore();
            });
        }

        void Rig()
        {
            Enter(Mode.Device);
            ui.Panel("北阁监视桌","LOFT-08    /    广播线路");
            if (story.loft.unplugged) ui.Line("通往总控室的线已经拔下。梯口的铁网还能传声。");
            else ui.Action("拔掉广播线", () =>
            {
                if (Unplug(story)) { sound.Play(StationCue.Switch); CommitAction("广播一下子静了。"); }
            });
            ui.Action("监听九月的磁带",()=>Deck(true));
            ui.Action("返回调查",Explore);
        }

        void Seals()
        {
            if (story.Sealed) { Notice("联锁已经落下。出口手轮可以接上方轴。"); return; }
            if (story.act < 4) { Notice("控制台上的红灯亮着。广播里的身份还没查清。"); return; }
            Enter(Mode.Device);
            ui.Panel("双闸控制台", "DUCT-07    /    机械联锁");
            ui.Line("落闸后无法复位。现在仍可以回去找证据。");
            ui.Action("封住北阁，放沈岚出去", () => ConfirmSeal(SealChen));
            ui.Action("封住沈岚一侧，听广播指挥", () => ConfirmSeal(SealShen));
            if (CanSealBoth(story)) ui.Action("同时落下两道闸", () => ConfirmSeal(SealBoth));
            else ui.Line("两边的说法还缺少相互独立的证据。",18,StationCanvas.Muted);
            ui.Action("返回调查",Explore);
        }

        void ConfirmSeal(string seal)
        {
            ui.Panel("确认落闸", "机械联锁   /   不能撤回");
            ui.Line(seal == SealBoth ? "两道闸一起落下。接下来的路要自己走。" :
                seal == SealChen ? "北阁将封死。留给沈岚的是通向井口的那一侧。" :
                "检修道将封死。北阁那边的人还能去主廊。");
            ui.Action("回到控制台",Seals);
            ui.Action("压下手柄", () =>
            {
                if (!Seal(story,seal)) return;
                sound.Play(StationCue.Trip);
                CommitAction();
            });
        }

        void Landline()
        {
            if (!story.yard.line) { Notice("听筒里没有拨号音。检查值班亭外墙。"); return; }
            if (PickUpLandline(story)) { CommitAction(); return; }
            if (story.yard.Reported) { Receipt(); return; }
            if (!story.yard.answered) { Notice("先接听来电。"); return; }
            PrepareCall("gate_phone");
        }

        void PhonePanel()
        {
            if (story.yard.Reported) { Receipt(); return; }
            if (DistanceTo(Observe(false),"ridge_signal") <= 1.8) { Mobile(); return; }
            Enter(Mode.Device);
            ui.Panel("许明的手机", "无信号    /    本机");
            ui.WithObject("ITEM-PLAYER-PHONE");
            ui.Line("屋檐下打不出去。界桩靠着北边山脊，那里高一些。");
            ui.Action("收起手机",Explore);
        }

        void Mobile()
        {
            if (!story.yard.phone) { Notice("这里有信号。先找回自己的手机。"); return; }
            if (story.yard.Reported) Receipt();
            else PrepareCall("ridge_signal");
        }

        void PrepareCall(string source)
        {
            Enter(Mode.Device);
            ui.Panel("拨打 110",source == "gate_phone" ? "值班亭座机" : "界桩    /    手机");
            var clip = Clip(story.cuedStatementId);
            ui.Line(clip == null ? "向接警员报出地址。记录仪里还没有选好外放的片段。" :
                "报出地址后外放    " + clip.title,21,StationCanvas.Mint);
            ui.Line("接警后不能再替换摘录。",17,StationCanvas.Accent);
            ui.Action("返回调查",Explore);
            ui.Action("检查记录仪", () => Recorder());
            ui.Action("确认报警", () =>
            {
                if (!Report(story,source)) return;
                sound.Play(StationCue.Ping);
                Autosave();
                Receipt();
            });
        }

        void Receipt()
        {
            Enter(Mode.Device);
            ui.Panel("接警记录", story.yard.police == "gate_phone" ? "值班亭座机    /    110" : "山脊手机    /    110");
            ui.Line("山口的地址已经记下。别挂在路中间，去网门边等。");
            var clip = Clip(story.cuedStatementId);
            if (clip != null) ui.Line(clip.dispatch,19,StationCanvas.Mint);
            else ui.Line("接警台只收到了地址。",19,StationCanvas.Muted);
            ui.Action("返回调查",Explore);
        }
    }
}
