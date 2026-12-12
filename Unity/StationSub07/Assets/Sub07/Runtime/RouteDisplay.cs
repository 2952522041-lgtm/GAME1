using System;
using UnityEngine;
using UnityEngine.Rendering;

namespace Sub07.Runtime
{
    // A hidden window may keep running Update without presenting a single frame.
    // Use the same URP camera and HUD, with a real fixed-size color/depth attachment.
    public sealed class RouteDisplay : MonoBehaviour
    {
        Camera view;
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
                canvas.renderMode = RenderMode.ScreenSpaceCamera;
                canvas.worldCamera = camera;
                canvas.planeDistance = camera.nearClipPlane + .01f;
            }
            return display;
        }

        void Count(ScriptableRenderContext _, Camera camera)
        {
            if (camera == view) Draws++;
        }

        void LateUpdate()
        {
            // If the OS suspended window presentation, explicitly render the camera.
            if (target && view.enabled)
            {
                view.enabled = false;
                Debug.Log("SUB07_RENDER explicit offscreen");
            }
            if (target && !view.enabled) view.Render();
        }

        void OnDestroy()
        {
            RenderPipelineManager.endCameraRendering -= Count;
            if (target == null) return;
            if (view) view.targetTexture = null;
            target.Release();
            Destroy(target);
        }
    }
}
