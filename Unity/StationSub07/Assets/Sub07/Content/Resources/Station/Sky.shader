Shader "Sub07/Rain above the ridge"
{
    SubShader
    {
        Tags { "Queue"="Background" "RenderType"="Background" "PreviewType"="Skybox" "RenderPipeline"="UniversalPipeline" }
        Cull Off
        ZWrite Off
        Pass
        {
            HLSLPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            float4 _StationWeather;
            struct Varyings { float4 position:SV_POSITION; float3 ray:TEXCOORD0; };
            Varyings vert(float4 vertex:POSITION)
            {
                Varyings o;
                o.position=TransformObjectToHClip(vertex.xyz);
                o.ray=vertex.xyz;
                return o;
            }
            float hash(float2 p)
            {
                float3 n=frac(float3(p.xyx)*float3(.1031,.103,.0973));
                n+=dot(n,n.yzx+33.33);
                return frac((n.x+n.y)*n.z);
            }
            float cloudValue(float2 uv)
            {
                float2 i=floor(uv), f=frac(uv);
                f=f*f*(3-2*f);
                return lerp(lerp(hash(i),hash(i+float2(1,0)),f.x),
                    lerp(hash(i+float2(0,1)),hash(i+1),f.x),f.y);
            }
            half4 frag(Varyings i):SV_Target
            {
                float3 r=normalize(i.ray);
                float day=_StationWeather.y;
                float h=saturate(r.y);
                float2 p=1.7*r.xz/max(.12,h+.12)+float2(.009,.003)*_Time.y;
                float cloud=.53*cloudValue(p)+.27*cloudValue(p*2.23)+.14*cloudValue(p*4.44)+.06*cloudValue(p*9.43);
                float gap=saturate(.5+r.x*.32-r.z*.28);
                float3 horizon=lerp(float3(.043,.076,.110),lerp(float3(.4,.39,.38),float3(.87,.55,.32),gap),day);
                float3 zenith=lerp(float3(.008,.019,.034),float3(.085,.151,.229),day);
                float3 clear=lerp(horizon,zenith,pow(h,.58));
                float3 shade=lerp(float3(.009,.016,.022),float3(.176,.181,.203),day);
                float decks=smoothstep(.28,.78,cloud)*smoothstep(.01,.32,h);
                float rim=saturate(1-abs(.52-cloud)*6);
                float3 tint=lerp(clear,shade,decks)+rim*gap*float3(.035,.028,.021)*day;
                tint+=float3(.003,.010,.014)*smoothstep(.10,.86,h)*rim;
                return half4(tint,1);
            }
            ENDHLSL
        }
    }
}
