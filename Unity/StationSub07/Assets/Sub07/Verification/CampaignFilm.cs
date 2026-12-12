using System;
using System.Collections;
using System.IO;
using System.Linq;
using Sub07.Runtime;
using Unity.Collections;
using UnityEngine;

namespace Sub07.Verification
{
    // Explicit opt-in, test-slot-only recording. The game renders both streams.
    // Neither the desktop nor any system sound or microphone is captured.
    public sealed partial class CampaignProbe
    {
        const int FilmRate = 30;
        FilmRecorder film;
        bool filming => film!=null;
        Exception captureError;

        sealed class FilmRecorder : IDisposable
        {
            readonly int width, height, channels, sampleRate;
            readonly FileStream video, audio;
            readonly Texture2D frame;
            readonly byte[] pixels;
            byte[] bytes;
            NativeArray<float> output;
            float[] samples;
            RouteDisplay display;
            long frames, soundFrames;
            int lastDraw, repeats;
            float peak;
            bool ownsAudio, disposed;
            readonly int oldCap, oldSync;
            readonly float oldTime;

            public FilmRecorder(string target)
            {
                width=Screen.width;
                height=Screen.height;
                Require(width==1280 && height==720,"Capture expects 1280x720.");
                sampleRate=AudioSettings.outputSampleRate;
                channels=AudioSettings.speakerMode==AudioSpeakerMode.Mono?1:2;
                Require(AudioSettings.speakerMode==AudioSpeakerMode.Stereo || channels==1,"Use a stereo or mono output for capture.");
                frame=new Texture2D(width,height,TextureFormat.RGB24,false);
                pixels=new byte[width*height*3];
                oldTime=Time.captureDeltaTime;
                oldSync=QualitySettings.vSyncCount;
                oldCap=Application.targetFrameRate;
                try
                {
                    video=File.Open(Path.Combine(target,"player.rgb"),FileMode.CreateNew,FileAccess.Write);
                    audio=File.Open(Path.Combine(target,"mix.pcm"),FileMode.CreateNew,FileAccess.Write);
                    QualitySettings.vSyncCount=0;
                    Application.targetFrameRate=60;
                    Time.captureFramerate=FilmRate;
                    ownsAudio=AudioRenderer.Start();
                    Require(ownsAudio,"The game audio mixer is already in capture mode.");
                    Debug.Log($"SUB07_FILM_START rate={sampleRate} channels={channels} fps={FilmRate} build={Application.buildGUID}");
                }
                catch { Dispose(); throw; }
            }

            public void Next()
            {
                Require(frames<FilmRate*300,"Five-minute cap on test footage.");
                if (!display)
                {
                    display=FindFirstObjectByType<RouteDisplay>();
                    lastDraw=0;
                }
                if (display && display.Draws!=lastDraw)
                {
                    var target=display.GetComponent<Camera>().targetTexture;
                    Require(target && target.IsCreated(),"Missing rendered output for capture.");
                    var saved=RenderTexture.active;
                    try
                    {
                        RenderTexture.active=target;
                        frame.ReadPixels(new Rect(0,0,width,height),0,0,false);
                        frame.GetRawTextureData<byte>().CopyTo(pixels);
                    }
                    finally { RenderTexture.active=saved; }
                    lastDraw=display.Draws;
                }
                else repeats++;
                video.Write(pixels,0,pixels.Length);
                frames++;
                int count=AudioRenderer.GetSampleCountForCaptureFrame();
                if (count<=0) return;
                int size=count*channels;
                if (!output.IsCreated || output.Length!=size)
                {
                    if (output.IsCreated) output.Dispose();
                    output=new NativeArray<float>(size,Allocator.Persistent,NativeArrayOptions.UninitializedMemory);
                    samples=new float[size];
                    bytes=new byte[size*sizeof(float)];
                }
                Require(AudioRenderer.Render(output),"Failed to render game sound.");
                output.CopyTo(samples);
                for (int i=0;i<size;i++) peak=Math.Max(peak,Math.Abs(samples[i]));
                Buffer.BlockCopy(samples,0,bytes,0,bytes.Length);
                audio.Write(bytes,0,bytes.Length);
                soundFrames+=count;
            }

            public void Finish()
            {
                Dispose();
                Require(frames>0 && repeats<FilmRate,"Incomplete film capture.");
                Require(peak>.003f && !float.IsNaN(peak),"No valid sound in the film.");
                double offset=(double)frames/FilmRate-(double)soundFrames/sampleRate;
                Require(Math.Abs(offset)<.1,"Audio timing drift: "+offset);
                Debug.Log(FormattableString.Invariant($"SUB07_FILM_OK frames={frames} audio={soundFrames} peak={peak:F4} repeats={repeats} drift={offset:F6}"));
            }

            public void Dispose()
            {
                if (disposed) return;
                disposed=true;
                if (ownsAudio) AudioRenderer.Stop();
                if (output.IsCreated) output.Dispose();
                Time.captureDeltaTime=oldTime;
                QualitySettings.vSyncCount=oldSync;
                Application.targetFrameRate=oldCap;
                video?.Dispose();
                audio?.Dispose();
                if (frame) Destroy(frame);
            }
        }

        IEnumerator RecordFrames()
        {
            var end=new WaitForEndOfFrame();
            while (filming)
            {
                yield return end;
                if (!filming) yield break;
                try { film.Next(); }
                catch (Exception error)
                {
                    captureError=error;
                    film.Dispose();
                    film=null;
                    yield break;
                }
            }
        }

        void StartFilm()
        {
            Require(args.Contains("-sub07-film") && args.Contains("-sub07-offscreen") && !pictures &&
                !args.Contains("-sub07-measure") && !filming,"Recording is independent of measurements.");
            realTime=true;
            film=new FilmRecorder(folder);
            if (game) game.RouteSeconds=null;
            StartCoroutine(RecordFrames());
        }

        void FinishFilm()
        {
            if (captureError!=null) throw captureError;
            Require(filming,"No recording in progress.");
            film.Finish();
            film=null;
            realTime=false;
            if (game) game.RouteSeconds=0;
        }

        void OnDestroy() => film?.Dispose();

        IEnumerator TurnTo(float yaw,float pitch,bool low=false,float seconds=0)
        {
            float from=Player.Yaw, tilt=Player.Pitch;
            float delta=Mathf.DeltaAngle(from,yaw);
            float sweep=Mathf.Max(Mathf.Abs(delta),Mathf.Abs(tilt-pitch));
            if (seconds<=0) seconds=sweep<2 ? 0 : Mathf.Clamp(sweep/110,.29f,1.72f);
            for (float t=0;t<seconds;t+=Time.deltaTime)
            {
                if (!game.Exploring) yield break;
                float u=Mathf.SmoothStep(0,1,t/seconds);
                Face(from+delta*u,Mathf.Lerp(tilt,pitch,u),low);
                yield return null;
            }
            if (game.Exploring) Face(yaw,pitch,low);
        }

        IEnumerator Listen()
        {
            var speech=game.GetComponent<OpeningVoice>();
            float waited=0;
            while (waited<4 && (!speech.Playback || !speech.Playback.isPlaying))
            {
                waited+=Time.deltaTime;
                yield return null;
            }
            Require(speech.Playback && speech.Playback.isPlaying,"No speech for the recorded dialogue.");
            Debug.Log("SUB07_FILM_VOICE "+S.activeDialogueId+" seconds="+speech.Playback.clip.length);
            while (speech.Playback.isPlaying && waited<65) { waited+=Time.deltaTime; yield return null; }
            yield return new WaitForSeconds(.44f);
        }
    }
}
