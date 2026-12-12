using System;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using Sub07.Domain;
using UnityEngine;

namespace Sub07.Runtime
{
    // Voices are provided by the player's Windows language packs. Subtitles work independently.
    public sealed class OpeningVoice : MonoBehaviour
    {
        private AudioSource source;
        internal AudioSource Playback => source;
        private AudioLowPassFilter lowPass;
        private AudioHighPassFilter highPass;
        private Task<Speech> pending;

        public bool SpeechEnabled { get; set; } = true;

        public void Play(string nodeId)
        {
            var node = OpeningStory.Dialogue(nodeId);
            if (node == null) return;
            Speak(string.Join(" ", node.lines), node.speaker != "SHEN", node.speaker == "CHEN" || node.speaker == "GU");
        }

        public void Speak(string text, bool male, bool radioSpeaker)
        {
            Stop();
            if (!SpeechEnabled || string.IsNullOrEmpty(text)) return;
#if UNITY_STANDALONE_WIN || UNITY_EDITOR_WIN

            if (source == null)
            {
                // Keep these filters on a dedicated source, away from ambience and footstep audio.
                var radio = new GameObject("Opening speech");
                radio.transform.SetParent(transform, false);
                source = radio.AddComponent<AudioSource>();
                source.playOnAwake = false;
                source.spatialBlend = 0;
                lowPass = radio.AddComponent<AudioLowPassFilter>();
                highPass = radio.AddComponent<AudioHighPassFilter>();
            }

            highPass.cutoffFrequency = radioSpeaker ? 380f : 100f;
            lowPass.cutoffFrequency = radioSpeaker ? 3200f : 2000f;
            source.volume = radioSpeaker ? 0.8f : 0.7f;
            pending = Task.Run(() => Render(text, male));
#endif
        }

        private void Update()
        {
            if (pending == null || !pending.IsCompleted) return;
            if (pending.IsCanceled || pending.IsFaulted)
            {
                if (pending.IsFaulted) _ = pending.Exception;
                pending = null;
                return;
            }
            var speech = pending.Result;
            pending = null;
            if (speech == null) return;

            var clip = AudioClip.Create("Opening speech", speech.samples.Length, 1, speech.rate, false);
            clip.SetData(speech.samples, 0);
            source.clip = clip;
            source.Play();
        }

        public void Stop()
        {
            pending = null;
            if (source == null || source.clip == null) return;
            source.Stop();
            var finished = source.clip;
            source.clip = null;
            Destroy(finished);
        }

        private void OnDisable() => Stop();

        private sealed class Speech
        {
            public float[] samples;
            public int rate;
        }

#if UNITY_STANDALONE_WIN || UNITY_EDITOR_WIN
        [DllImport("Sub07OpeningVoice", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true,
            CharSet = CharSet.Unicode)]
        private static extern int SynthesizeOpeningLine(string text, int male, out IntPtr pcm, out int count, out int rate);

        private static Speech Render(string text, bool male)
        {
            IntPtr pcm = IntPtr.Zero;
            try
            {
                if (SynthesizeOpeningLine(text, male ? 1 : 0, out pcm, out var count, out var rate) != 0)
                    return null;
                var shorts = new short[count];
                Marshal.Copy(pcm, shorts, 0, count);
                var samples = new float[count];
                for (int i = 0; i < count; i++) samples[i] = shorts[i] / 32768f;
                return new Speech { samples = samples, rate = rate };
            }
            catch (DllNotFoundException) { return null; }
            catch (EntryPointNotFoundException) { return null; }
            catch (BadImageFormatException) { return null; }
            finally { if (pcm != IntPtr.Zero) Marshal.FreeCoTaskMem(pcm); }
        }
#endif
    }
}
