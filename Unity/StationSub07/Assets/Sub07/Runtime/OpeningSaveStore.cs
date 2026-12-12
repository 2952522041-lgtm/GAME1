using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using Sub07.Domain;
using UnityEngine;

namespace Sub07.Runtime
{
    [Serializable]
    public sealed class OpeningSave
    {
        public OpeningState story;
        public Vector3 feet;
        public float yaw;
        public float pitch;
        public bool crouched;
        public bool flashlightOn;
        public string roomId;
    }

    public sealed class OpeningSaveStore
    {
        public const string FileName = "opening-v1.json";
        const int Version = 1;
        const string FutureMessage = "这是较新版本的进度，请使用对应版本继续。";
        const string OversizedMessage = "进度文件过大，已保留原文件。";
        static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
        readonly string directory;
        readonly string path;
        string BackupPath => path + ".bak";

        [Serializable]
        sealed class Envelope
        {
            public int version;
            public string payload;
            public string sha256;
        }

        enum Slot { Missing, Ready, Corrupt, Future, Oversized }

        public OpeningSaveStore(string directory)
        {
            this.directory = directory;
            path = Path.Combine(directory, FileName);
        }

        public static string RoomAt(Vector3 feet) => feet.x < 5f ? "CR-01" : "COR-02";

        public bool TryLoad(out OpeningSave save, out string message)
        {
            save = null;
            message = "";
            try
            {
                var main = Read(path, out save);
                if (main == Slot.Ready) return true;
                if (main == Slot.Future)
                {
                    message = FutureMessage;
                    return false;
                }
                var backup = Read(BackupPath, out save);
                if (backup == Slot.Ready)
                {
                    message = "已从上次有效备份恢复进度。";
                    return true;
                }
                if (backup == Slot.Future) message = FutureMessage;
                else if (main == Slot.Oversized || backup == Slot.Oversized) message = OversizedMessage;
                else if (main == Slot.Corrupt || backup == Slot.Corrupt)
                    message = "进度和备份中均无可读取的调查记录。";
                return false;
            }
            catch (Exception error) when (IsFileError(error))
            {
                message = "读取调查进度失败：" + error.Message;
                return false;
            }
        }

        public bool TrySave(OpeningSave save, out string message)
        {
            if (!Valid(save))
            {
                message = "调查状态或玩家位置无效，无法保存。";
                return false;
            }
            string temporary = null;
            try
            {
                Directory.CreateDirectory(directory);
                using (new FileStream(path + ".lock", FileMode.OpenOrCreate, FileAccess.Write, FileShare.None))
                {
                    var main = Read(path, out _);
                    var backup = Read(BackupPath, out _);
                    if (main == Slot.Future || backup == Slot.Future)
                    {
                        message = FutureMessage;
                        return false;
                    }
                    if (main == Slot.Oversized || backup == Slot.Oversized)
                    {
                        message = OversizedMessage;
                        return false;
                    }
                    var payload = JsonUtility.ToJson(save);
                    var file = new Envelope { version = Version, payload = payload, sha256 = Hash(payload) };
                    var bytes = Utf8.GetBytes(JsonUtility.ToJson(file));
                    temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
                    using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    {
                        stream.Write(bytes, 0, bytes.Length);
                        stream.Flush(true);
                    }
                    if (Read(temporary, out _) != Slot.Ready)
                        throw new IOException("临时文件校验失败。");

                    if (main == Slot.Missing) File.Move(temporary, path);
                    else File.Replace(temporary, path, main == Slot.Ready ? BackupPath : null);
                    temporary = null;
                }
                message = "调查进度已保存。";
                return true;
            }
            catch (Exception error) when (IsFileError(error))
            {
                message = "保存调查进度失败：" + error.Message;
                return false;
            }
            finally
            {
                if (temporary != null)
                {
                    try { File.Delete(temporary); }
                    catch (Exception error) when (IsFileError(error)) { }
                }
            }
        }

        static Slot Read(string filename, out OpeningSave save)
        {
            save = null;
            try
            {
                // A reader must allow an atomic replacement by a concurrent writer.
                using (var file = new FileStream(filename, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete))
                using (var reader = new StreamReader(file, Utf8, true))
                {
                    if (file.Length > 2 * 1024 * 1024)
                        return Slot.Oversized;
                    var envelope = JsonUtility.FromJson<Envelope>(reader.ReadToEnd());
                    if (envelope == null) return Slot.Corrupt;
                    if (envelope.version > Version) return Slot.Future;
                    if (envelope.version != Version || string.IsNullOrEmpty(envelope.payload) ||
                        !string.Equals(envelope.sha256, Hash(envelope.payload), StringComparison.Ordinal))
                        return Slot.Corrupt;
                    var data = JsonUtility.FromJson<OpeningSave>(envelope.payload);
                    if (!Valid(data)) return Slot.Corrupt;
                    save = data;
                    return Slot.Ready;
                }
            }
            catch (FileNotFoundException) { return Slot.Missing; }
            catch (DirectoryNotFoundException) { return Slot.Missing; }
            catch (ArgumentException) { return Slot.Corrupt; }
        }

        static bool Valid(OpeningSave save)
        {
            if (save == null || !OpeningStory.IsValid(save.story)) return false;
            Vector3 feet = save.feet;
            return Finite(feet.x) && Finite(feet.y) && Finite(feet.z) &&
                Finite(save.yaw) && Finite(save.pitch) && Mathf.Abs(save.pitch) <= 90 &&
                feet.x >= -5 && feet.x <= 19 && feet.y >= -.1f && feet.y <= 2.2f &&
                Mathf.Abs(feet.z) <= (feet.x < 5 ? 4 : 2.2f) && save.roomId == RoomAt(feet);
        }

        static bool Finite(float value) => !float.IsNaN(value) && !float.IsInfinity(value);
        static bool IsFileError(Exception error) => error is IOException || error is UnauthorizedAccessException;

        static string Hash(string payload)
        {
            using (var hash = SHA256.Create())
                return Convert.ToBase64String(hash.ComputeHash(Utf8.GetBytes(payload)));
        }
    }
}
