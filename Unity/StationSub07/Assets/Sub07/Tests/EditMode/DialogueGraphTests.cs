using System;
using System.Collections.Generic;
using System.Linq;
using NUnit.Framework;
using Sub07.Domain;
using static Sub07.Domain.OpeningStory;

namespace Sub07.Tests
{
    // Rebuild a fresh, legal investigation for every choice. No assignments to
    // trust, act, active dialogue, proof lists or the surface call are allowed.
    // Physical reach, input and line-of-sight are covered in the Player separately.
    public sealed class DialogueGraphTests
    {
        readonly HashSet<string> edges = new HashSet<string>();
        readonly HashSet<string> explored = new HashSet<string>();
        readonly HashSet<string> seen = new HashSet<string>();

        static void Require(bool ok,string action)
        {
            if (!ok) throw new InvalidOperationException("Cannot prepare "+action);
        }

        static void Say(OpeningState s, params string[] path)
        {
            foreach (var reply in path)
                Require(Choose(s,s.activeDialogueId,reply),s.activeDialogueId+" / "+reply);
        }

        static OpeningState AtPump(string response="cooperate")
        {
            var s=new OpeningState();
            Require(Collect(s,Order) && Flip(s,Order) && UseRadio(s),"the dispatch");
            Say(s,response,"end");
            Require(Visit(s,"COR-02"),"slot");
            Say(s,"take_note");
            Require(UnlockDorm(s,"1114") && UnlockArchive(s,null),"lockers");
            Require(TraceBlood(s,true),"UV trail");
            foreach (var id in new[]{"ITEM-HARDHAT","DOC-LETTER","DOC-MEDICAL","DOC-PUMP-LOG","DOC-EXP-LOG","DOC-PHOTO"})
                Examine(s,id);
            Require(Collect(s,"ITEM-ZHOU-REMAINS"),"pump");
            return s;
        }

        static void Examine(OpeningState s,string id)
        {
            Require(Collect(s,id) && Flip(s,id),id);
            Scan(s,id,true);
            Scan(s,id,false);
        }

        static OpeningState AtHandset()
        {
            var s=AtPump();
            Say(s,"play_dumb","end");
            ToggleZone(s,DormArchive);
            Require(TakeTape(s,"TAPE-2001") && Decode(s,"TAPE-2001","normal",true),"old tape");
            Require(TakeTape(s,"TAPE-WANG") && Decode(s,"TAPE-WANG","slow",false),"Wang tape");
            Say(s,"hide");
            Require(Hide(s,"hide_cr_desk"),"desk");
            Tick(s,new Observation("CR-01",-1.69,2.87),28);
            Require(LeaveHide(s) && ReleaseHatch(s) && Climb(s),"ladder");
            foreach (var id in new[]{"DOC-ZHAO-NOTES","DOC-LOFT-LOG","DOC-GU-DISPATCH"}) Examine(s,id);
            Require(TakeHook(s) && TakeTape(s,"TAPE-ZHAO") && Decode(s,"TAPE-ZHAO","slow",false),"loft");
            Require(Descend(s),"lower landing");
            ToggleZone(s,Isolation);
            Require(UseRadio(s,Handset),"handset");
            return s;
        }

        static OpeningState BeforeSeal(string response)
        {
            var s=AtHandset();
            Say(s,response,"end");
            Examine(s,"DOC-SCRATCH");
            Require(OpenStash(s),"stash");
            return s;
        }

        static OpeningState AtLanding(string response)
        {
            var s=BeforeSeal(response);
            Require(Seal(s,SealChen),"seal");
            Say(s,"end");
            ToggleZone(s,Isolation);
            ToggleZone(s,Exit);
            Require(Mount(s) && Crank(s,true,3.5) && MeetShen(s),"meeting");
            return s;
        }

        static OpeningState OnPhone()
        {
            var s=AtLanding("trust");
            Say(s,"show_photo","take_key");
            Require(UnlockGate(s,"0919") && TakePhone(s) && AnswerGu(s),"call");
            return s;
        }

        void Walk(Func<OpeningState> fresh, params string[] path)
        {
            var s=fresh();
            Say(s,path);
            if (!s.InCall) return;
            string id=s.activeDialogueId;
            var choices=Choices(s);
            Assert.IsNotEmpty(choices,"Dead end at "+id);
            Assert.True(IsValid(s),"Invalid save on "+id);
            seen.Add(id);
            foreach (var choice in choices)
            {
                // Revisit shared nodes when a different stance or trust score
                // exposes a new edge. Never rely on an array index as an ID.
                string key=id+"/"+choice.id;
                var next=fresh();
                Say(next,path);
                Assert.True(Choose(next,id,choice.id),key);
                Assert.True(IsValid(next),"Cannot save after "+key);
                Assert.False(Choose(next,id,choice.id),"Stale input repeated "+key);
                if (choice.nextNodeId!=null)
                    Assert.AreEqual(choice.nextNodeId,next.activeDialogueId,key);
                if (choice.triggersBlackout) Assert.True(next.Blackout,key);
                edges.Add(key);
                if (next.InCall && explored.Add(key+"/"+ShenStance(next)))
                    Walk(fresh,path.Concat(new[]{choice.id}).ToArray());
            }
        }

        [Test]
        public void EveryAuthoredLineAndChoiceIsReachableAndResumable()
        {
            explored.Clear();
            seen.Clear();
            edges.Clear();
            Walk(()=> { var s=new OpeningState(); UseRadio(s); return s; });
            Walk(()=> {
                var s=new OpeningState();
                UseRadio(s);
                Say(s,"silence","end");
                Visit(s,"COR-02");
                return s;
            });
            Walk(()=>AtPump());
            Walk(()=>AtPump("demand"));
            Walk(AtHandset);
            foreach (string id in new[]{"ACT4_FINAL_STANDOFF_CHEN","ACT4_FINAL_STANDOFF_SHEN"})
                Walk(()=> { var s=BeforeSeal("confront"); Require(UseRadio(s,id),id); return s; });
            foreach (string id in new[]{SealChen,SealShen,SealBoth})
                Walk(()=> { var s=BeforeSeal("trust"); Require(Seal(s,id),id); return s; });
            foreach (string reply in new[]{"trust","ask_2001","confront"})
                Walk(()=>AtLanding(reply));
            Walk(OnPhone);
            var expected=StationData.Dialogues.Values.SelectMany(n=>n.choices.Select(c=>n.id+"/"+c.id)).ToList();
            expected.Add("ACT4_FINAL_STANDOFF_CHEN/ask_loft");
            expected.Add("ACT4_FINAL_STANDOFF_SHEN/ask_loft");
            var missing=expected.Except(edges).ToArray();
            Assert.IsEmpty(missing,string.Join(", ",missing));
            CollectionAssert.AreEquivalent(expected,edges);
            CollectionAssert.AreEquivalent(StationData.Dialogues.Keys,seen);
        }
    }
}
