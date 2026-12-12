using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using UnityEngine;

namespace Sub07.Runtime
{
    internal sealed class VerifiedFile<T> where T : class
    {
        readonly int version;
        readonly Func<T, bool> validate;
        readonly Func<string, T> legacy;
        readonly bool protectCorrupt;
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

        public VerifiedFile(string directory, string name, int version, Func<T, bool> validate,
            Func<string, T> legacy = null, bool protectCorrupt = false)
        {
            this.directory = directory;
            this.version = version;
            this.validate = validate;
            this.legacy = legacy;
            this.protectCorrupt = protectCorrupt;
            path = Path.Combine(directory, name);
        }

        public bool TryLoad(out T save, out string message)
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

        public bool TrySave(T save, out string message)
        {
            using var elapsedTrace = new StationTrace("write-file");
            if (!validate(save))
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
                    if (protectCorrupt && main != Slot.Ready && backup != Slot.Ready &&
                        (main == Slot.Corrupt || backup == Slot.Corrupt))
                    {
                        message = "没有有效备份，已保留原文件。";
                        return false;
                    }
                    if (main == Slot.Oversized || backup == Slot.Oversized)
                    {
                        message = OversizedMessage;
                        return false;
                    }
                    var payload = JsonUtility.ToJson(save);
                    var file = new Envelope { version = this.version, payload = payload, sha256 = Hash(payload) };
                    var bytes = Utf8.GetBytes(JsonUtility.ToJson(file));
                    temporary = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
                    using (new StationTrace("flush-disk"))
                    using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    {
                        stream.Write(bytes, 0, bytes.Length);
                        stream.Flush(true);
                    }
                    if (Read(temporary, out _) != Slot.Ready)
                        throw new IOException("临时文件校验失败。");

                    if (main == Slot.Missing) File.Move(temporary, path);
                    else using (new StationTrace("replace-file")) File.Replace(temporary, path, main == Slot.Ready ? BackupPath : null);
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

        Slot Read(string filename, out T save)
        {
            using var elapsedTrace = new StationTrace("read-file");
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
                    if (envelope.version > version) return Slot.Future;
                    if ((envelope.version != version && (legacy == null || envelope.version != 1)) || string.IsNullOrEmpty(envelope.payload) ||
                        !string.Equals(envelope.sha256, Hash(envelope.payload), StringComparison.Ordinal))
                        return Slot.Corrupt;
                    var data = envelope.version == version ? JsonUtility.FromJson<T>(envelope.payload) : legacy(envelope.payload);
                    if (data == null || !validate(data)) return Slot.Corrupt;
                    save = data;
                    return Slot.Ready;
                }
            }
            catch (FileNotFoundException) { return Slot.Missing; }
            catch (DirectoryNotFoundException) { return Slot.Missing; }
            catch (ArgumentException) { return Slot.Corrupt; }
        }

        static bool IsFileError(Exception error) => error is IOException || error is UnauthorizedAccessException;

        static string Hash(string payload)
        {
            using (var hash = SHA256.Create())
                return Convert.ToBase64String(hash.ComputeHash(Utf8.GetBytes(payload)));
        }
    }
}
