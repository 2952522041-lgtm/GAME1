Shader "Sub07/Field monitor"
{
    Properties
    {
        _MainTex ("Field", 2D) = "black" {}
        _Labels ("Channel markings",2D) = "black" {}
        _Physical ("Console",Float) = 0
        _State ("Time, loss, hold, tape", Vector) = (0,0,0,0)
    }
    SubShader
    {
        Tags { "RenderPipeline"="UniversalPipeline" "Queue"="Transparent" "RenderType"="Transparent" }
        Cull Off
        ZWrite Off
        ZTest [unity_GUIZTestMode]
        Blend SrcAlpha OneMinusSrcAlpha
        Pass
        {
            HLSLPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
            TEXTURE2D(_MainTex); SAMPLER(sampler_MainTex);
            TEXTURE2D(_Labels); SAMPLER(sampler_Labels);
            float _Physical;
            float4 _State;
            struct Varying { float4 pos:SV_POSITION; float2 uv:TEXCOORD0; };
            Varying vert(float4 p:POSITION, float2 uv:TEXCOORD0)
            {
                Varying o;
                o.pos = TransformObjectToHClip(p.xyz);
                o.uv = uv;
                return o;
            }
            float snow(float2 uv)
            {
                float3 q = frac(uv.xyx * .1031);
                q += dot(q,q.yzx + 33.33);
                return frac((q.x+q.y)*q.z);
            }
            half4 frag(Varying i):SV_Target
            {
                float2 uv=i.uv;
                float sec = _Physical > 0.5 ? _Time.y : _State.x;
                float scanRow = floor(uv.y * 360);
                float grain = snow(floor(uv*float2(480,360)) + floor(sec*12));
                float shift = (snow(float2(scanRow,floor(sec*12))) - .5) * (.002 + _State.w*.004);
                half3 image = SAMPLE_TEXTURE2D(_MainTex,sampler_MainTex,uv+float2(shift,0)).rgb;
                float level = dot(image,half3(.25,.65,.10));
                float grey = pow(saturate(level * 1.59),.76) + grain*.028;
                grey = lerp(grey,grain*.45,_State.y);
                grey *= .85 + .15 * cos(uv.y*1130);
                grey *= 1 - .82*dot(uv-.5,uv-.5);
                grey *= 1 - .91*_State.z;
                if (_Physical > .5)
                {
                    half mark = SAMPLE_TEXTURE2D(_Labels,sampler_Labels,uv).g;
                    grey = max(grey, saturate((mark-.08)*1.5));
                    grey *= .84 + .16*sin(sec*6.3 - uv.y*20);
                    grey *= 1 - _State.z;
                }
                return half4(grey*half3(.77,1,.84),1);
            }
            ENDHLSL
        }
    }
}
