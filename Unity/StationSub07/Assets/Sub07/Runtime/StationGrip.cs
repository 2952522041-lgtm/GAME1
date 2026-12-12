using UnityEngine;
using UnityEngine.Rendering;

namespace Sub07.Runtime
{
    // First-person rendering uses the same metres and pose as the Web glove.
    // A uniform scale about the eye brings it inside the capsule without an
    // additional camera or changing its projection. No renderer casts a shadow.
    internal sealed class StationGrip : MonoBehaviour
    {
        public const int Layer = 11;
        const float Scale = .39f;
        FirstPersonPlayer actor;
        Transform hand, sleeve, slide, thumb, welt;
        Renderer edge;
        MaterialPropertyBlock ring;
        Vector3 sliderRest;
        static readonly Vector3 Wrist = new Vector3(.038f,-.019f,-.045f);
        static readonly int Glow = Shader.PropertyToID("_Glow");
        float raised, detent, wall, run, bob, crouch, lastYaw, lastPitch;
        Vector2 impulse, recoil, swivel;
        int lastMode;
        bool steady;

        internal void Load(FirstPersonPlayer player)
        {
            actor=player;
            var source=Resources.Load<GameObject>("Station/Grip");
            hand=Instantiate(source,actor.Eye.transform,false).transform;
            hand.localScale=Vector3.one*Scale;
            foreach (var node in hand.GetComponentsInChildren<Transform>(true)) node.gameObject.layer=Layer;
            foreach (var part in hand.GetComponentsInChildren<MeshRenderer>(true)) part.shadowCastingMode=ShadowCastingMode.Off;
            foreach (var pivot in hand.GetComponent<StationSector>().pivots)
            {
                switch (pivot.label)
                {
                    case "Wrist": sleeve=pivot.anchor; break;
                    case "Thumb slide switch": slide=pivot.anchor; break;
                    case "Switch thumb": thumb=pivot.anchor; break;
                    case "Thumb welt": welt=pivot.anchor; break;
                    case "Lens edge in bezel groove": edge=pivot.anchor.GetComponentInChildren<Renderer>(); break;
                }
            }
            sliderRest=slide.localPosition;
            ring=new MaterialPropertyBlock();
            lastMode=-1;
            raised=actor.Ultraviolet || actor.FlashlightOn ? 1 : 0;
            lastYaw=actor.Yaw;
            lastPitch=actor.Pitch;
        }

        internal void Steady(bool enabled) => steady=enabled;

        internal void Kick(float pitch, float roll)
        {
            impulse.x=Mathf.Clamp(impulse.x+pitch,-6,6);
            impulse.y=Mathf.Clamp(impulse.y+roll,-6,6);
        }

        void LateUpdate()
        {
            if (!hand || !actor) return;
            bool draw=actor.IsExploring && !actor.Hiding;
            if (draw!=hand.gameObject.activeSelf) hand.gameObject.SetActive(draw);
            if (!draw) { recoil=impulse=swivel=Vector2.zero; lastYaw=actor.Yaw; lastPitch=actor.Pitch; return; }
            var eye=actor.Eye;
            float dt=Mathf.Min(.1f,Time.deltaTime);
            int mode=actor.Ultraviolet ? 2 : actor.FlashlightOn ? 1 : 0;
            if (mode!=lastMode)
            {
                if (lastMode>=0) Kick(1.25f,0);
                lastMode=mode;
                var light=mode==2 ? new Color(.19f,.025f,.81f) : mode==1 ? new Color(.28f,.24f,.16f) : Color.black;
                ring.SetColor(Glow,light);
                edge.SetPropertyBlock(ring);
            }
            float Damp(float a,float b,float rate) => Mathf.Lerp(a,b,1-Mathf.Exp(-rate*dt));
            float decay=Mathf.Exp(-19*dt);
            recoil=(recoil+impulse*dt)*decay;
            impulse*=decay;
            if (steady) recoil=impulse=Vector2.zero;
            raised=Damp(raised,mode==0?0:1,10);
            detent=Damp(detent,mode*.5f,33);
            float press=Mathf.Sin(2*Mathf.PI*detent);
            var push=new Vector3(0,-.0012f*press*press,.018f*detent);
            slide.localPosition=sliderRest+push;
            thumb.localPosition=welt.localPosition=push*.44f;
            run=Damp(run,actor.Sprinting?1:0,9);
            crouch=Damp(crouch,actor.IsCrouched?1:0,10);
            bob=Damp(bob,actor.Moving&&!steady?.011f+run*.014f:0,10);
            float distance=Physics.Raycast(eye.transform.position,eye.transform.forward,out var hit,.56f,
                Physics.DefaultRaycastLayers,QueryTriggerInteraction.Ignore) ? hit.distance : .56f;
            float near=1-Mathf.SmoothStep(0,1,Mathf.InverseLerp(.35f,.55f,distance));
            wall=Damp(wall,near,near>wall?22:8);
            var turn=new Vector2(Mathf.DeltaAngle(lastYaw,actor.Yaw),actor.Pitch-lastPitch);
            lastYaw=actor.Yaw;
            lastPitch=actor.Pitch;
            swivel=steady ? Vector2.zero : Vector2.ClampMagnitude(swivel+turn*.0031f,.093f)*Mathf.Exp(-12*dt);
            float breath=steady ? 0 : Mathf.Sin(Time.time*1.83f);
            float phase=actor.DistanceWalked*4.2f;
            float rest=1-raised, sway=bob*(1-.46f*crouch);
            float side=sway*Mathf.Sin(phase), heel=sway*Mathf.Sin(phase*2);
            float depth=.455f-.014f*rest-.020f*run-.125f*wall-.10f*recoil.x;
            float frame=depth/.455f*Mathf.Tan(eye.fieldOfView*Mathf.Deg2Rad*.5f)/Mathf.Tan(34*Mathf.Deg2Rad);
            float x=.24f*Mathf.Min(1.14f,eye.aspect/1.67f)-.033f*run-.016f*wall;
            float y=-.181f-.018f*rest-.015f*run-.006f*crouch-.005f*wall;
            hand.localPosition=new Vector3(x*frame+.4f*side-.05f*swivel.x,
                y*frame+.48f*heel+.0024f*breath+.045f*swivel.y,depth)*Scale;
            var aim=new Vector3(-.094f+.205f*rest+.18f*run+.13f*wall-swivel.y-.006f*breath-.5f*heel-recoil.x,
                -.107f-.10f*rest-.43f*run-.32f*wall-swivel.x-.55f*side,
                -.045f-.05f*rest+.17f*run+.14f*wall+.62f*side+recoil.y);
            hand.localRotation=Quaternion.Euler(aim*Mathf.Rad2Deg);
            sleeve.localRotation=Quaternion.Slerp(Quaternion.identity,Quaternion.Inverse(hand.localRotation),.88f);
            sleeve.localPosition=Wrist-sleeve.localRotation*Wrist;
        }
    }
}
