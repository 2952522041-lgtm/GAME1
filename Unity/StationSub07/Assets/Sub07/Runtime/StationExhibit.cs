using System;
using System.Collections.Generic;
using Sub07.Domain;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;

namespace Sub07.Runtime
{
    // A separate, metre-wide stage keeps inspection lights off the station,
    // shares read-only meshes with the imported set and draws only on movement.
    public sealed class StationExhibit : MonoBehaviour, IDragHandler, IScrollHandler
    {
        const int Layer = 10;
        RenderTexture image;
        Camera view;
        Transform model;
        GameObject stage;
        Light key, fill, rim;
        RawImage target;
        bool dirty, manual;
        float yaw, pitch, zoom=1;
        readonly List<Renderer> latent = new List<Renderer>();
        MaterialPropertyBlock glow;

        public static StationExhibit Attach(RectTransform panel,string id,bool allowDragging)
        {
            var obj = new GameObject("实物",typeof(RectTransform),typeof(RawImage),typeof(StationExhibit));
            var display=obj.GetComponent<StationExhibit>();
            display.target=obj.GetComponent<RawImage>();
            var rect=display.target.rectTransform;
            rect.SetParent(panel,false);
            StationCanvas.Fill(rect);
            display.manual=allowDragging;
            display.target.raycastTarget=allowDragging;
            display.Mount(id);
            return display;
        }

        void Mount(string id)
        {
            using var elapsedTrace = new StationTrace("exhibit");
            glow=new MaterialPropertyBlock();
            StationSector items;
            using(new StationTrace("load-exhibits")) items=Resources.Load<GameObject>("Station/Exhibits").GetComponent<StationSector>();
            var item=Array.Find(items.pivots,p=>p.id==id);
            if (item==null) throw new InvalidOperationException("No inspection pose for " + id);
            stage=new GameObject("检视台 " + id);
            stage.transform.position=new Vector3(0,160,0);
            model=Instantiate(item.anchor,stage.transform,false);
            model.localPosition=Vector3.zero;
            foreach (var node in model.GetComponentsInChildren<Transform>(true)) node.gameObject.layer=Layer;
            foreach (var face in model.GetComponentsInChildren<MeshRenderer>(true))
            {
                var ink=face.sharedMaterial.GetTexture("_LightMap");
                if (ink && (ink.name.EndsWith("365 nm",StringComparison.Ordinal) || ink.name.Contains("/uv")))
                    latent.Add(face);
            }
            view=new GameObject("微距相机",typeof(Camera)).GetComponent<Camera>();
            view.enabled=false;
            view.transform.SetParent(stage.transform,false);
            view.transform.localPosition=new Vector3(0,0,-2.3f);
            view.transform.localRotation=Quaternion.identity;
            view.allowHDR=false;
            view.nearClipPlane=.1f;
            view.farClipPlane=4;
            view.cullingMask=1<<Layer;
            view.clearFlags=CameraClearFlags.SolidColor;
            view.backgroundColor=new Color32(12,23,23,255);
            view.aspect=1;
            image=new RenderTexture(896,896,24,RenderTextureFormat.ARGB32) { name="物证镜头" };
            image.Create();
            view.targetTexture=image;
            target.texture=image;
            key=Softbox("暖光",new Vector3(-.79f,.76f,-1.57f),4.0f);
            fill=Softbox("反射光",new Vector3(1,-.24f,-1.35f),1.8f);
            rim=Softbox("侧光",new Vector3(.2f,1.2f,.32f),3.6f);
            LightInk(false);
            Pose(manual ? 13 : 0,manual ? -9 : 0,1);
        }

        Light Softbox(string label,Vector3 offset,float intensity)
        {
            var light=new GameObject(label,typeof(Light)).GetComponent<Light>();
            light.type=LightType.Point;
            light.transform.SetParent(stage.transform,false);
            light.transform.localPosition=offset;
            light.range=4;
            light.intensity=intensity;
            light.cullingMask=1<<Layer;
            return light;
        }

        public void LightInk(bool uv)
        {
            key.color=uv ? new Color32(113,68,226,255) : new Color32(255,239,209,255);
            fill.color=uv ? new Color32(83,68,202,255) : new Color32(205,229,249,255);
            rim.color=uv ? new Color32(159,98,236,255) : new Color32(217,242,241,255);
            glow.SetColor("_Glow",new Color(.53f,1.35f,1.23f,1));
            foreach(var face in latent) face.SetPropertyBlock(uv ? glow : null);
            dirty=true;
        }

        public void Pose(float turn,float tilt,float magnification)
        {
            yaw=turn;
            pitch=tilt;
            zoom=magnification;
            model.localRotation=Quaternion.Euler(tilt,turn,0);
            view.fieldOfView=28.6f/magnification;
            dirty=true;
        }

        public void OnDrag(PointerEventData pointer)
        {
            if (manual) Pose(yaw-pointer.delta.x*.51f,Mathf.Clamp(pitch+pointer.delta.y*.45f,-78,78),zoom);
        }

        public void OnScroll(PointerEventData pointer)
        {
            if (manual) Pose(yaw,pitch,Mathf.Clamp(zoom+pointer.scrollDelta.y*.1f,.65f,1.5f));
        }

        void LateUpdate()
        {
            using var elapsedTrace = new StationTrace("exhibit-render");
            if (!dirty) return;
            dirty=false;
            view.Render();
        }

        void OnDisable()
        {
            if (stage) stage.SetActive(false);
        }

        void OnDestroy()
        {
            if (view) view.targetTexture=null;
            if (image) { image.Release(); Destroy(image); }
            if (stage) Destroy(stage);
        }
    }
}
