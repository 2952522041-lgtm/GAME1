using System;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace Sub07.Runtime
{
    // A hidden window may keep running Update without presenting a single frame.
    // Use the same URP camera and HUD, with a real fixed-size color/depth attachment.
    public sealed class RouteDisplay : MonoBehaviour
    {
        Camera view, hud;
        int sceneFrame=-1;
        RenderTexture target;
        public int Draws { get; private set; }

        public static RouteDisplay Attach(Camera camera, Canvas canvas)
        {
            var display = camera.gameObject.AddComponent<RouteDisplay>();
            display.view = camera;
            RenderPipelineManager.endCameraRendering += display.Count;
            if (Array.IndexOf(Environment.GetCommandLineArgs(), "-sub07-offscreen") >= 0)
            {
                display.target = new RenderTexture(Screen.width, Screen.height, 24, RenderTextureFormat.ARGB32);
                display.target.Create();
                camera.targetTexture = display.target;
                // In a normal window the overlay is drawn *after* the lens.
                // An offscreen canvas must use a camera to reach the render
                // texture. Keep the text out of FXAA, exposure and lens effects.
                int layer = LayerMask.NameToLayer("UI");
                display.hud = new GameObject("Offscreen UI",typeof(Camera)).GetComponent<Camera>();
                var hud = display.hud;
                hud.enabled = false;
                hud.targetTexture = display.target;
                hud.transform.position = new Vector3(0,100,0);
                // In this desktop URP build, Depth clears colour too. Nothing
                // preserves the scene colour and resets only depth.
                hud.clearFlags = CameraClearFlags.Nothing;
                hud.orthographic = true;
                hud.nearClipPlane = .01f;
                hud.farClipPlane = 1f;
                // Unity UI can mix layers. The tiny isolated orthographic
                // frustum sees only the Canvas, well above all world geometry.
                hud.cullingMask = ~0;
                hud.allowHDR = false;
                hud.allowMSAA = false;
                var data = hud.GetUniversalAdditionalCameraData();
                data.renderPostProcessing = false;
                data.renderShadows = false;
                camera.cullingMask &= ~(1 << layer);
                canvas.gameObject.layer = layer;
                canvas.renderMode = RenderMode.ScreenSpaceCamera;
                canvas.worldCamera = hud;
                canvas.planeDistance = .3f;
            }
            return display;
        }

        void Count(ScriptableRenderContext _, Camera camera)
        {
            if (camera == view)
            {
                if (target) sceneFrame=Time.frameCount;
                else Draws++;
            }
            else if (camera == hud && sceneFrame == Time.frameCount)
            {
                // The offscreen sampler only accepts completed scene + UI pairs.
                sceneFrame=-1;
                if (++Draws == 1) Debug.Log("SUB07_HUD first overlay");
            }
        }

        void LateUpdate()
        {
            // If the OS suspended window presentation, explicitly render the camera.
            if (target && view.enabled)
            {
                view.enabled = false;
                Debug.Log("SUB07_RENDER explicit offscreen");
            }
            if (target && !view.enabled)
            {
                view.Render();
                hud.Render();
            }
        }

        void OnDestroy()
        {
            RenderPipelineManager.endCameraRendering -= Count;
            if (target == null) return;
            if (hud) { hud.targetTexture = null; Destroy(hud.gameObject); }
            if (view) view.targetTexture = null;
            target.Release();
            Destroy(target);
        }
    }
}
