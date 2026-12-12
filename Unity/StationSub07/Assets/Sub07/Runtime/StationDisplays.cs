using System.Collections.Generic;
using Sub07.Domain;
using UnityEngine;

namespace Sub07.Runtime
{
    // The console carries the last scan from each feed. Render it once, then
    // modulate the CRT phosphor in the shader. Only the selected full-size feed
    // gets a live camera and the higher-frequency surveillance updates.
    internal sealed class StationDisplays : MonoBehaviour
    {
        readonly List<RenderTexture> images = new List<RenderTexture>();
        readonly List<Material> screens = new List<Material>();
        StationWorld world;
        OpeningState story;
        bool initialized, powered;

        internal void Init(StationWorld location, OpeningState state)
        {
            world = location;
            story = state;
        }

        static Vector3 Convert(float[] p) => new Vector3(p[0],p[1],-p[2]);

        void Start()
        {
            using var elapsedTrace = new StationTrace("crt-warmup");
            var desk=world.Find("cctv_desk");
            if (!desk) return;
            var surfaces = new List<MeshRenderer>();
            foreach (var face in desk.GetComponentsInChildren<MeshRenderer>())
            {
                var finish=face.sharedMaterial;
                Texture ink=finish.GetTexture("_BaseMap");
                if (ink && ink.width==320 && ink.height==240 && finish.GetVector("_Finish").w>.5f)
                    surfaces.Add(face);
            }
            surfaces.Sort((a,b)=>a.bounds.center.x.CompareTo(b.bounds.center.x));
            if (surfaces.Count != 3)
            {
                Debug.LogWarning("Station CRT count: " + surfaces.Count);
                return;
            }
            world.SetSurveillance(true);
            world.Advance(0);
            var cam = new GameObject("初次场扫描",typeof(Camera)).GetComponent<Camera>();
            cam.enabled=false;
            cam.allowHDR=false;
            cam.nearClipPlane=.06f;
            cam.farClipPlane=38;
            cam.cullingMask=~((1<<5)|(1<<9)|(1<<StationGrip.Layer));
            cam.clearFlags=CameraClearFlags.SolidColor;
            cam.backgroundColor=Color.black;
            cam.aspect=4f/3;
            try
            {
                for(int i=0;i<surfaces.Count;i++)
                {
                    var face=surfaces[i];
                    var source=StationData.Cameras["CAM-0"+(i+1)];
                    var field=new RenderTexture(320,240,16,RenderTextureFormat.ARGB32) { name=source.code };
                    images.Add(field);
                    field.Create();
                    cam.fieldOfView=source.fov;
                    cam.targetTexture=field;
                    cam.transform.position=Convert(source.eye);
                    cam.transform.LookAt(Convert(source.aim));
                    cam.Render();
                    var crt=new Material(Resources.Load<Shader>("Station/Feed")) {name=source.code};
                    screens.Add(crt);
                    crt.SetTexture("_MainTex",field);
                    crt.SetTexture("_Labels",face.sharedMaterial.GetTexture("_BaseMap"));
                    crt.SetFloat("_Physical",1);
                    crt.renderQueue=2998;
                    face.sharedMaterial=crt;
                }
            }
            finally
            {
                cam.targetTexture=null;
                Destroy(cam.gameObject);
                world.SetSurveillance(false);
                world.Advance(0);
            }
            Update();
        }

        void Update()
        {
            bool on = !story.Blackout && OpeningStory.Powered(story,OpeningStory.Corridor);
            if (initialized && powered==on) return;
            initialized=true;
            powered=on;
            for(int i=0;i<screens.Count;i++)
                screens[i].SetVector("_State",new Vector4(0,0,on?0:1,0));
        }

        void OnDestroy()
        {
            foreach (var texture in images) { texture.Release(); Destroy(texture); }
            foreach (var crt in screens) Destroy(crt);
        }
    }
}
