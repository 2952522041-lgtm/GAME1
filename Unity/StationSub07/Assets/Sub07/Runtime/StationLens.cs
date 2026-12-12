using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace Sub07.Runtime
{
    // Only the player's camera opts in. Security cameras and evidence render
    // targets remain neutral and don't allocate a second post-processing chain.
    internal sealed class StationLens : MonoBehaviour
    {
        VolumeProfile profile;
        Vignette vignette;
        Bloom bloom;
        ColorAdjustments grade;
        ChromaticAberration split;

        public void Begin(Camera eye)
        {
            var cameraData = eye.GetUniversalAdditionalCameraData();
            cameraData.antialiasing = AntialiasingMode.FastApproximateAntialiasing;
            cameraData.renderPostProcessing = true;
            var scope = gameObject.AddComponent<Volume>();
            scope.isGlobal = true;
            profile = ScriptableObject.CreateInstance<VolumeProfile>();
            scope.sharedProfile = profile;
            vignette = profile.Add<Vignette>();
            vignette.smoothness.Override(.48f);
            bloom = profile.Add<Bloom>();
            bloom.threshold.Override(1.08f);
            bloom.scatter.Override(.53f);
            grade = profile.Add<ColorAdjustments>();
            split = profile.Add<ChromaticAberration>();
            Frame(default);
        }

        public void Frame(StationMotion.Frame frame)
        {
            float interference = Mathf.Clamp01(frame.tear + frame.blur);
            split.intensity.Override(interference*.33f);
            vignette.intensity.Override(.19f + frame.hypoxia*.25f + interference*.07f);
            bloom.intensity.Override(.145f + frame.bloom*.79f);
            grade.postExposure.Override(.09f + frame.bloom*.32f - frame.hypoxia*.53f - frame.powerDown*1.5f);
            grade.saturation.Override(-4 - frame.hypoxia*73 - frame.powerDown*69);
        }

        void OnDestroy()
        {
            if (!profile) return;
            foreach (var component in profile.components) if (component) Destroy(component);
            profile.components.Clear();
            Destroy(profile);
        }
    }
}
