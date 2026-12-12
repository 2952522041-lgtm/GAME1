using System;
using System.IO;
using System.IO.Compression;
using System.Threading.Tasks;
using UnityEngine;

namespace Sub07.Runtime
{
    // Motion.bytes is exported from the same authored curves and cue selectors
    // as the Web version. All spatial data is already in Unity metres and degrees.
    #pragma warning disable CS0649
    [Serializable]
    internal sealed class StationMotion
    {
        public int fps;
        public float skip;
        public Shot[] clips;
        static Task<StationMotion> pending;

        // Take a copy of the asset on the main thread. The worker sees only
        // bytes and serializable value data, never a Unity asset or scene object.
        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSceneLoad)]
        static void Prime()
        {
            var asset = Resources.Load<TextAsset>("Station/Motion");
            if (!asset) throw new InvalidDataException("Missing Station/Motion");
            var bytes = asset.bytes;
            pending = Task.Run(() => Decode(bytes));
        }

        static StationMotion Decode(byte[] bytes)
        {
            using var elapsedTrace = new StationTrace("decode-motion");
            using var data = new MemoryStream(bytes,false);
            using var raw = new GZipStream(data,CompressionMode.Decompress);
            using var reader = new StreamReader(raw);
            var library = JsonUtility.FromJson<StationMotion>(reader.ReadToEnd());
            if (library == null || library.fps <= 0 || library.clips == null || library.clips.Length != 9)
                throw new InvalidDataException("Invalid station camera tracks");
            return library;
        }

        public static StationMotion Library
        {
            get
            {
                if (pending == null) Prime();
                return pending.GetAwaiter().GetResult();
            }
        }

        public Shot Track(string id)
        {
            foreach (var shot in clips) if (shot.id == id) return shot;
            throw new ArgumentException("Unknown shot: " + id);
        }

        [Serializable]
        public sealed class Shot
        {
            public string id;
            public float seconds;
            public Frame[] frames;
            public Cue[] marks;

            // Only poses are interpolated. Discrete marks are delivered in order
            // by an independent cursor, including multiple marks on a slow frame.
            public Frame Evaluate(float elapsed, out Quaternion look)
            {
                float u = Mathf.Clamp01(elapsed/seconds) * (frames.Length-1);
                int index = Mathf.FloorToInt(u);
                var a = frames[index];
                var b = frames[Mathf.Min(index+1,frames.Length-1)];
                float t = u - index;
                look = Quaternion.SlerpUnclamped(Quaternion.Euler(a.angles),Quaternion.Euler(b.angles),t);
                a.eye = Vector3.LerpUnclamped(a.eye,b.eye,t);
                a.fov = Mathf.LerpUnclamped(a.fov,b.fov,t);
                a.subject.Blend(b.subject,t);
                a.shen.Blend(b.shen,t);
                a.beacons = Vector3.LerpUnclamped(a.beacons,b.beacons,t);
                a.aim = Vector3.LerpUnclamped(a.aim,b.aim,t);
                a.door = Mathf.LerpUnclamped(a.door,b.door,t);
                a.shutter = Mathf.LerpUnclamped(a.shutter,b.shutter,t);
                a.slide = Mathf.LerpUnclamped(a.slide,b.slide,t);
                a.exposure = Mathf.LerpUnclamped(a.exposure,b.exposure,t);
                a.vanYaw = Mathf.LerpAngle(a.vanYaw,b.vanYaw,t);
                a.van = Mathf.LerpUnclamped(a.van,b.van,t);
                a.powerDown = Mathf.LerpUnclamped(a.powerDown,b.powerDown,t);
                a.cut = Mathf.LerpUnclamped(a.cut,b.cut,t);
                return a;
            }
        }

        [Serializable]
        public struct Cue { public string name; public float time; }

        [Serializable]
        public struct Actor
        {
            public Vector3 feet;
            public float opacity, yaw, stride, crouch, reach;
            public void Blend(Actor to,float t)
            {
                if (opacity <= 0 || to.opacity <= 0) return;
                feet = Vector3.LerpUnclamped(feet,to.feet,t);
                yaw = Mathf.LerpAngle(yaw,to.yaw,t);
                stride = Mathf.LerpUnclamped(stride,to.stride,t);
                opacity = Mathf.LerpUnclamped(opacity,to.opacity,t);
                crouch = Mathf.LerpUnclamped(crouch,to.crouch,t);
                reach = Mathf.LerpUnclamped(reach,to.reach,t);
            }
        }

        [Serializable]
        public struct Frame
        {
            public Vector3 eye, angles, beacons, aim;
            public Actor subject, shen;
            public float fov, door, shutter, alarm, red, blue, beam, van, vanYaw, slide;
            public float mist, rain, exposure, bloom, hypoxia, tear, wiper, cut, powerDown, blur;
        }
    }
    #pragma warning restore CS0649
}
