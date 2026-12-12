Shader "Sub07/Night rain"
{
    Properties { _Storm ("Time",Vector) = (0,0,1,0) }
    SubShader
    {
        Tags { "RenderPipeline"="UniversalPipeline" "Queue"="Transparent-10" "RenderType"="Transparent" }
        Pass
        {
            Blend SrcAlpha One
            Cull Off
            ZWrite Off
            HLSLPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            float4 _Storm;
            struct Varying { float4 pos:SV_POSITION; float2 uv:TEXCOORD0; half4 tint:COLOR; };
            Varying vert(float4 p:POSITION, float2 uv:TEXCOORD0)
            {
                Varying o;
                float phase = frac(p.y * 241.217);
                float y = 1.78 + frac(p.y - _Storm.x*(1.22 + .42 * phase))*9;
                float3 world = float3(p.x, y, p.z);
                world.x += .068 * y;
                world.z += .084 * y + sin(_Storm.x*.72 + p.y)*.48;
                float3 eye = GetCameraPositionWS() - world;
                float lengthToEye = length(eye);
                float spread = (.005 + .0021 * lengthToEye) * (uv.x - .5);
                world += spread * UNITY_MATRIX_I_V._m00_m10_m20;
                world += float3(.068,1,.084) * (.09 + .16 * phase) * uv.y;
                float intensity = smoothstep(.34,1.45,lengthToEye) * (1-smoothstep(12,21,lengthToEye));
                if (world.x > 35 && world.z > -2.55 && world.z < 4.55) intensity = 0;
                if (world.x > 21.65 && world.x < 24.94 && world.z > -1 && world.z < 3.1 && y < 5) intensity = 0;
                if (world.x > 25.8 && world.x < 30 && world.z < -5.9 && world.z > -8 && y < 4.75) intensity = 0;
                if (world.x < 20 && abs(world.z) < 1.4) intensity = 0;
                o.pos = TransformWorldToHClip(world);
                o.uv = uv;
                o.tint = half4(.50,.65,.78,(.09+.10*phase)*intensity*(1-.7*_Storm.y)*_Storm.z);
                return o;
            }
            half4 frag(Varying i):SV_Target
            {
                half2 mask = 1-abs(i.uv*2-1);
                return half4(i.tint.rgb,i.tint.a*mask.x*mask.y);
            }
            ENDHLSL
        }
    }
}
