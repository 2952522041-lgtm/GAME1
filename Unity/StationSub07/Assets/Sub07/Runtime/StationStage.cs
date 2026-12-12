using System.Collections.Generic;
using UnityEngine;

namespace Sub07.Runtime
{
    public sealed partial class StationWorld
    {
        Transform witness;
        readonly List<Transform> legs = new List<Transform>();
        Light signal, sweep, fill;
        Vector3 contact;
        Quaternion facing, approach;
        float startHeight;
        static readonly int Dissolve = Shader.PropertyToID("_Dissolve");
        MaterialPropertyBlock opacity;
        MeshRenderer[] witnessParts, subjectParts;

        void PrepareStage()
        {
            if (fixtures.TryGetValue("Inner airlock shutter",out var shutter)) shutter.anchor.gameObject.SetActive(false);
            legs.Clear();
            witness = null;
            foreach (var item in objects)
                if (item.Pivot.label == "act5_shen_rain") witness = item.transform;
            foreach (var pivot in Sector.pivots)
                if (pivot.label == "Walking leg" && witness && pivot.anchor.IsChildOf(witness)) legs.Add(pivot.anchor);
            signal = sweep = fill = null;
        }

        void Hatch(bool open)
        {
            var pose = Quaternion.Euler(open ? -104 : 0,0,0);
            if (fixtures.TryGetValue("Hinged shaft cover",out var upper)) upper.anchor.localRotation = pose;
            if (fixtures.TryGetValue("Loft trapdoor hinge",out var lower)) lower.anchor.localRotation = pose;
        }

        public void LadderView(bool climbing)
        {
            SetSurveillance(climbing);
            Hatch(climbing || s.loft.inside);
        }

        // Entries are relative only for the on-site fall. The same 24 candidate
        // directions as fallSightline are tested against the loaded room solids.
        Quaternion ClearDirection()
        {
            var axis = Pursuer - contact;
            float preferred = axis.x*axis.x + axis.z*axis.z > .0064f ?
                Mathf.Atan2(axis.x,axis.z)*Mathf.Rad2Deg : player.Yaw + 180;
            float best = preferred, space = -1;
            for (int i=0; i<24; i++)
            {
                float angle = preferred + (i%2==0 ? 1 : -1)*((i+1)/2)*15;
                Vector3 dir = Quaternion.Euler(0,angle,0)*Vector3.forward;
                float clear = 2.35f;
                foreach (var b in Sector.barriers)
                {
                    if (b.floor > 2 || (b.label=="door_iso" && gateOpen)) continue;
                    var zone = new Bounds(new Vector3((b.minX+b.maxX)*.5f,0,(b.minZ+b.maxZ)*.5f),
                        new Vector3(b.maxX-b.minX+.44f,2,b.maxZ-b.minZ+.44f));
                    if (zone.IntersectRay(new Ray(contact,dir),out float hit)) clear = Mathf.Min(clear,Mathf.Max(0,hit));
                }
                if (clear > space) { space=clear; best=angle; }
                if (space>=2.35f) break;
            }
            return Quaternion.Euler(0,best,0);
        }

        public void Stage(string id)
        {
            SetSurveillance(true);
            if (!signal)
            {
                signal = LightAt("旋灯",Vector3.zero,0xfa3122,12,0);
                sweep = LightAt("山道上的车灯",Vector3.zero,0xc4e7ff,19,0);
                sweep.type = LightType.Spot;
                sweep.spotAngle = 61;
                sweep.innerSpotAngle = 22;
                fill = LightAt("记录仪反光",Vector3.zero,0xb1dbdb,3.5f,0);
            }
            opacity ??= new MaterialPropertyBlock();
            subjectParts = (Outside ? driver : stalker).GetComponentsInChildren<MeshRenderer>(true);
            if (witness) witnessParts = witness.GetComponentsInChildren<MeshRenderer>(true);
            beam.enabled = false;
            contact = player.Feet;
            contact.y = 0;
            startHeight = player.Eye.transform.position.y;
            approach = player.Eye.transform.rotation;
            facing = id=="bad_killed_underground" ? ClearDirection() : Quaternion.identity;
        }

        void Visibility(MeshRenderer[] parts,float alpha)
        {
            opacity.Clear();
            if (alpha<1) opacity.SetFloat(Dissolve,1-alpha);
            foreach (var part in parts) part.SetPropertyBlock(alpha<1 ? opacity : null);
        }

        void Performer(StationMotion.Actor a,bool relative)
        {
            var actor = Outside ? driver : stalker;
            bool visible = a.opacity>.01f;
            if (actor.gameObject.activeSelf!=visible) actor.gameObject.SetActive(visible);
            if (!visible) return;
            actor.position = relative ? contact + facing*a.feet : a.feet;
            actor.rotation = facing*Quaternion.Euler(0,a.yaw,0);
            if (!Outside) { CrouchPose(a); return; }
            for (int i=0;i<hips.Count;i++)
            {
                float hand = i==0 ? 1 : -1;
                float stride = a.stride*hand;
                hips[i].localRotation = Quaternion.Euler(26*stride+51*a.crouch,0,0);
                if (i<knees.Count) knees[i].localRotation = Quaternion.Euler(-25*Mathf.Max(0,-stride)-97*a.crouch,0,0);
                if (i<shoulders.Count)
                    shoulders[i].localRotation = Quaternion.Euler(-17*stride+10*a.crouch+(i==0 ? 63 : 3)*a.reach,0,0);
            }
            if (chest) chest.localRotation = Quaternion.Euler(-21*a.crouch-9*a.reach,-5*a.stride,0);
            if (head) head.localRotation = Quaternion.Euler(-7-12*a.crouch,4*a.stride,0);
            if (Outside) Visibility(subjectParts,a.opacity);
        }

        void CrouchPose(StationMotion.Actor a)
        {
            // The thigh and shin rotate around their own centres. Compensate
            // the pelvis for both vertical projections to keep the soles down.
            float c=a.crouch, reach=a.reach;
            float thigh=-1.37f*c-.14f*reach, bend=2.31f*c+.21f*reach;
            float shin=thigh+bend, step=a.stride;
            float drop=.378f*(1-Mathf.Cos(thigh))-.016f*Mathf.Sin(thigh)+.397f*(1-Mathf.Cos(shin))+.018f*Mathf.Sin(shin);
            const float rad=Mathf.Rad2Deg;
            stalker.position+=stalker.rotation*new Vector3(.021f*step,-.0115f-drop+.016f*Mathf.Abs(step),.085f*c);
            chest.localRotation=Quaternion.Euler(new Vector3(-.09f-.72f*c-.53f*reach,.18f*reach,.055f*reach)*rad);
            head.localRotation=Quaternion.Euler(new Vector3(-.04f-.19f*c+.18f*reach,0,-.06f)*rad);
            for (int i=0;i<hips.Count;i++)
            {
                float phase = i==0 ? -step : step;
                hips[i].localRotation=Quaternion.Euler((.45f*phase-thigh)*rad,0,0);
                knees[i].localRotation=Quaternion.Euler(-(bend+.48f*Mathf.Max(0,phase))*rad,0,0);
                ankles[i].localRotation=Quaternion.Euler(shin*rad,0,0);
                shoulders[i].localRotation=Quaternion.Euler((i==0 ? .08f+.35f*c-.12f*step : -.1f+.28f*step+.45f*c)*rad,0,(i==0 ? -.19f*c : .04f)*rad);
                elbows[i].localRotation=Quaternion.Euler((i==0 ? .12f+.24f*c : .13f+.30f*c)*rad,0,0);
            }
            if (reach<=0) return;
            var lensPoint = player.Eye.transform.position + player.Eye.transform.forward*.095f;
            for (int i=0;i<3;i++)
            {
                Aim(elbows[1]);
                Aim(shoulders[1]);
            }
            void Aim(Transform arm)
            {
                var turn=Quaternion.FromToRotation(palms[1].position-arm.position,lensPoint-arm.position);
                arm.rotation=Quaternion.Slerp(Quaternion.identity,turn,reach*.61f)*arm.rotation;
            }
        }

        void Witness(StationMotion.Actor a)
        {
            if (!witness) return;
            bool visible = a.opacity>.01f;
            if (witness.gameObject.activeSelf!=visible) witness.gameObject.SetActive(visible);
            if (!visible) return;
            // The exported coat is already in its waiting pose, at -.98 radians.
            witness.SetPositionAndRotation(a.feet,Quaternion.Euler(-3*Mathf.Abs(a.stride),a.yaw-.98f*Mathf.Rad2Deg,2*a.stride));
            for (int i=0;i<legs.Count;i++)
                legs[i].localRotation = Quaternion.AngleAxis((i==0 ? 26 : -26)*a.stride,
                    Quaternion.Euler(0,.98f*Mathf.Rad2Deg,0)*Vector3.right);
            Visibility(witnessParts,a.opacity);
        }

        void YardLighting(StationMotion.Frame f,float time)
        {
            if (rain) rain.Drive(player.Eye.transform.position,(float)s.elapsed+time,Dawn,false,f.rain);
            if (headlights)
            {
                headlights.transform.rotation = Quaternion.Euler(6,f.vanYaw,0);
                headlights.intensity = f.van*98;
            }
            float peak = Mathf.Max(f.red,f.blue);
            signal.enabled = peak>.001f && f.beacons!=Vector3.zero;
            if (signal.enabled)
            {
                signal.transform.position=f.beacons;
                signal.color = Color.Lerp(Tint(0x2f5efa),Tint(0xff190e),f.red/Mathf.Max(f.blue+f.red,.001f));
                signal.intensity=peak*108;
            }
            sweep.enabled = f.beam>.001f;
            if (sweep.enabled)
            {
                sweep.transform.position=f.beacons;
                sweep.transform.LookAt(f.aim);
                sweep.intensity=f.beam*270;
            }
            void Slide(string key)
            {
                if (fixtures.TryGetValue(key,out var p))
                    p.anchor.position=Vector3.Lerp(p.at,new Vector3(33.5f,1.82f,-6.5f),f.slide);
            }
            Slide("Sliding van door");
            Slide("Yard-side cargo door");
        }

        internal void Present(string id, StationMotion.Frame f, Quaternion look, float seconds)
        {
            bool relative = id=="bad_killed_underground";
            if (relative)
            {
                float turn = Mathf.SmoothStep(0,1,seconds/1.32f);
                f.eye = contact + facing*f.eye;
                f.eye.y += (startHeight-1.65f)*(1-Mathf.SmoothStep(0,1,seconds/.7f));
                look = Quaternion.Slerp(approach,facing,turn)*look;
            }
            player.Eye.transform.SetPositionAndRotation(f.eye,look);
            player.Eye.fieldOfView = f.fov;
            bool dawn = id=="act5_full_reckoning" || id=="act5_dawn_witness";
            Dawn = dawn ? Mathf.SmoothStep(0,1,Mathf.InverseLerp(.34f,1,f.exposure)) : 0;
            LightRoom();
            lens.Frame(f);
            RenderSettings.fogDensity = Outside ? .037f+f.mist*.045f : .032f+f.mist*.32f;
            if (!Outside && f.mist>0) RenderSettings.fogColor = Color.Lerp(Tint(0x182528),Tint(0xbdceb9),f.mist);
            if (windowFigure) windowFigure.gameObject.SetActive(false);
            if (fixtures.TryGetValue("Surface blast gate hinge",out var gate))
                gate.anchor.localRotation=Quaternion.Euler(0,-90*f.door,0);
            if (fixtures.TryGetValue("Inner airlock shutter",out var trap))
            {
                trap.anchor.gameObject.SetActive(f.shutter>0);
                trap.anchor.position=trap.at-Vector3.up*(2.42f*f.shutter);
            }
            Performer(f.subject,relative);
            Witness(f.shen);
            if (Outside) YardLighting(f,seconds);
            else
            {
                signal.enabled = sweep.enabled = false;
                beam.enabled = false;
            }
            fill.transform.position = f.eye + Vector3.up*.25f;
            fill.intensity = relative ? 1.9f : !Outside ? .92f : .26f + f.wiper*6 + f.alarm*.52f;
            fill.color = f.alarm>.1f ? Tint(0xff3421) : Tint(0xc9e3e1);
        }

        public void EndShot()
        {
            if (signal) signal.enabled = sweep.enabled = fill.enabled = false;
            SetSurveillance(false);
            lens.Frame(default);
            RenderSettings.fogDensity = Outside ? .045f : .032f;
            if (witness)
            {
                Visibility(witnessParts,1);
                foreach (var leg in legs) leg.localRotation = Quaternion.identity;
                witness.SetPositionAndRotation(new Vector3(25.66f,1.82f,1.31f),Quaternion.identity);
            }
            if (driver) Visibility(subjectParts,1);
            Sync(true);
        }
    }
}
