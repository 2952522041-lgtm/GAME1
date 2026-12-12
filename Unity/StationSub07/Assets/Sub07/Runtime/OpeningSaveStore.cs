using System;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Sub07.Domain;
using UnityEngine;

namespace Sub07.Runtime
{
    [Serializable]
    public sealed class OpeningSave
    {
        public OpeningState story;
        public Vector3 feet;
        public float yaw, pitch;
        public bool crouched, flashlightOn, ultraviolet;
        public string roomId;
        public Vector3 hideExit;
        public float exitYaw, exitPitch;
        public bool showExitCard;
    }

    [Serializable]
    public sealed class StationSettings
    {
        public float sensitivity = 1, volume = .65f, brightness = 1;
        public bool mute, reducedMotion, largeCaptions, shadows;
        public bool speech = true;

        public bool Valid() => sensitivity >= .25f && sensitivity <= 3 && volume >= 0 && volume <= 1 &&
            brightness >= .8f && brightness <= 1.35f;
    }

    // The main thread owns the live story. Each write receives its own value
    // snapshot, and there is only one writer per session. A new action cannot
    // overtake its predecessor or drop an intermediate ending from the gallery.
    internal sealed class StationWrites
    {
        readonly OpeningSaveStore store;
        Task latest=Task.CompletedTask;
        string warning;
        int queued;
        int failures;

        internal int Failures => Volatile.Read(ref failures);
        void Failed(string issue)
        {
            Interlocked.Increment(ref failures);
            Interlocked.Exchange(ref warning,issue);
        }

        public StationWrites(OpeningSaveStore store) { this.store=store; }

        internal string TakeWarning() => Interlocked.Exchange(ref warning,null);

        internal void Finish() => latest.GetAwaiter().GetResult();

        internal void Schedule(OpeningSave snapshot)
        {
            if (!OpeningSaveStore.Valid(snapshot))
            {
                Failed("调查状态或玩家位置无效，无法保存。");
                return;
            }
            // Bound the backlog even if a failing volume is extremely slow.
            if (Volatile.Read(ref queued)>=12) Finish();
            var copy=JsonUtility.FromJson<OpeningSave>(JsonUtility.ToJson(snapshot));
            Interlocked.Increment(ref queued);
            latest=latest.ContinueWith(_ =>
            {
                try
                {
                    string problem=Write(copy);
                    if (problem!=null) Failed(problem);
                }
                catch (Exception error)
                {
                    Failed("自动存档失败，"+error.Message);
                }
                finally { Interlocked.Decrement(ref queued); }
            }, CancellationToken.None, TaskContinuationOptions.None, TaskScheduler.Default);
        }

        internal string SaveNow(OpeningSave snapshot)
        {
            Finish();
            TakeWarning();
            return Write(snapshot);
        }

        string Write(OpeningSave snapshot)
        {
            if (!store.TrySave(snapshot, out string message)) return message;
            if ((snapshot.story.Finished || snapshot.showExitCard) && !store.Record(snapshot.story, out string archive))
                return "单局已保存。归档失败，" + archive;
            return null;
        }
    }

    public sealed class OpeningSaveStore
    {
        // Retain the original slot name. The envelope, not the filename, identifies the schema.
        public const string FileName = "opening-v1.json";
        readonly VerifiedFile<OpeningSave> progress;
        readonly VerifiedFile<CaseArchive> archive;
        readonly VerifiedFile<StationSettings> settings;

        public OpeningSaveStore(string directory)
        {
            progress = new VerifiedFile<OpeningSave>(directory, FileName, 2, Valid, ReadOpening);
            archive = new VerifiedFile<CaseArchive>(directory, "archive.json", 1, a => a != null && a.Valid(), protectCorrupt: true);
            settings = new VerifiedFile<StationSettings>(directory, "settings.json", 1, a => a != null && a.Valid(), protectCorrupt: true);
        }

        public bool TryLoad(out OpeningSave save, out string message) => progress.TryLoad(out save, out message);
        public bool TrySave(OpeningSave save, out string message) => progress.TrySave(save, out message);

        public CaseArchive ReadArchive(out string message) =>
            archive.TryLoad(out var result, out message) ? result : new CaseArchive();

        public bool Record(OpeningState s, out string message)
        {
            var cases = ReadArchive(out message);
            if (!cases.Record(s)) return string.IsNullOrEmpty(message);
            return archive.TrySave(cases, out message);
        }

        public StationSettings ReadSettings() =>
            settings.TryLoad(out var result, out _) ? result : new StationSettings();

        public bool WriteSettings(StationSettings data, out string message) => settings.TrySave(data, out message);

        static OpeningSave ReadOpening(string payload)
        {
            // Version 1 contained only the first two rooms. Copy only its original fields,
            // so the new timers, battery and lamp settings start with constructor defaults.
            var save = JsonUtility.FromJson<OpeningSave>(payload);
            var old = save?.story;
            if (old == null || old.act < 1 || old.act > 2 || old.documents == null || old.seenDialogues == null ||
                old.documents.Any(id => id != OpeningStory.Order && id != OpeningStory.SlotNote) ||
                old.seenDialogues.Any(id => id != "ACT2_ORDER_BACK" && OpeningStory.Dialogue(id)?.act != 1) ||
                (save.roomId != "CR-01" && save.roomId != "COR-02")) return null;
            save.story = new OpeningState
            {
                act = old.act, chenTrust = old.chenTrust, shenTrust = old.shenTrust, slotNoteSlid = old.slotNoteSlid,
                activeDialogueId = old.activeDialogueId, cuedStatementId = old.cuedStatementId,
                documents = old.documents, viewedBacks = old.viewedBacks, seenDialogues = old.seenDialogues
            };
            return save;
        }

        public static string RoomAt(Vector3 feet)
        {
            float x = feet.x, z = feet.z;
            if (!Finite(x) || !Finite(feet.y) || !Finite(z) || feet.y < -.1f) return null;
            if (feet.y >= 4.5f)
                return feet.y <= 6 && x >= 5.1f && x <= 11.6f && z >= -1.6f && z <= 3.8f ? "LOFT-08" : null;
            if (x >= 19)
            {
                if (x >= 35 && x <= 41 && z >= -2.5f && z <= 4.5f) return "GATE-09";
                return x <= 35 && Mathf.Abs(z) <= 10 ? "SUR-08" : null;
            }
            if (feet.y > 2.2f || x < -5) return null;
            if (x < 5) return z >= -4 && z <= 4 ? "CR-01" : z >= 4 && z <= 11 ? "ISO-06" : null;
            if (Mathf.Abs(z) <= 2.2f) return "COR-02";
            if (z < -2.2f && z >= -9.2f) return x < 12 ? "PWR-03" : "DOR-04";
            if (z > 2.2f && z <= 11 && x <= 15.5f) return x <= 12 && z <= 9 ? "ARC-05" : "DUCT-07";
            return null;
        }

        internal static bool Valid(OpeningSave save)
        {
            var s = save?.story;
            if (!OpeningStory.IsValid(s) || !Guid.TryParse(s.runId, out _) || !Finite(save.yaw) ||
                !Finite(save.pitch) || Mathf.Abs(save.pitch) > 90 || (save.flashlightOn && save.ultraviolet)) return false;
            string room = RoomAt(save.feet);
            if (room == null || room != save.roomId || (room == "LOFT-08") != s.loft.inside ||
                (room == "SUR-08" || room == "GATE-09") != s.OnSurface || (save.showExitCard && !s.OnSurface)) return false;
            return !s.Hidden || (RoomAt(save.hideExit) == room && Finite(save.exitYaw) && Finite(save.exitPitch));
        }

        static bool Finite(float value) => !float.IsNaN(value) && !float.IsInfinity(value);
    }
}
