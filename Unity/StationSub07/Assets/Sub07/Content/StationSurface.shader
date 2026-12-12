Shader "Sub07/Station Surface"
{
    Properties
    {
        [MainTexture] _BaseMap ("Finish", 2D) = "white" {}
        [MainColor] _BaseColor ("Tint", Color) = (1,1,1,1)
        _Normal ("Tangent normal", 2D) = "bump" {}
        _Packed ("Smoothness (A)", 2D) = "black" {}
        _LightMap ("Local light", 2D) = "white" {}
        [HDR] _Glow ("Glow", Color) = (0,0,0,1)
        _Finish ("Metal, roughness, relief, illumination", Vector) = (0,0.85,0,0)
        _Cutoff ("Alpha threshold", Range(0,1)) = 0
        [HideInInspector] _Dissolve ("Distance fade", Float) = 0
        _HasDetail ("Detail map", Float) = 0
        [Enum(UnityEngine.Rendering.CullMode)] _Cull ("Culling", Float) = 2
        [HideInInspector] _Src ("Source", Float) = 1
        [HideInInspector] _Dst ("Destination", Float) = 0
        [HideInInspector] _Depth ("Depth write", Float) = 1
    }
    SubShader
    {
        Tags { "RenderPipeline" = "UniversalPipeline" "RenderType" = "Opaque" "Queue" = "Geometry" }
        Cull [_Cull]
        HLSLINCLUDE
        #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Core.hlsl"
        #include "Packages/com.unity.render-pipelines.universal/ShaderLibrary/Lighting.hlsl"
        TEXTURE2D(_BaseMap); SAMPLER(sampler_BaseMap);
        TEXTURE2D(_Normal); SAMPLER(sampler_Normal);
        TEXTURE2D(_Packed); SAMPLER(sampler_Packed);
        TEXTURE2D(_LightMap); SAMPLER(sampler_LightMap);
        CBUFFER_START(UnityPerMaterial)
            half4 _BaseColor;
            half4 _Finish;
            half4 _Glow;
            half _Cutoff;
            half _HasDetail;
            half _Dissolve;
        CBUFFER_END
        float4 _StationAmbient;
        float4 _StationWeather;
        struct Vertex
        {
            float4 pos : POSITION;
            float3 normal : NORMAL;
            float4 tangent : TANGENT;
            float2 uv : TEXCOORD0;
            half4 tint : COLOR;
        };
        struct Raster
        {
            float4 pos : SV_POSITION;
            float3 world : TEXCOORD0;
            float2 uv : TEXCOORD1;
            half3 normal : TEXCOORD2;
            half4 tangent : TEXCOORD3;
            half4 tint : COLOR;
            half fog : TEXCOORD4;
        };
        Raster StationVertex(Vertex v)
        {
            Raster o;
            VertexPositionInputs positions = GetVertexPositionInputs(v.pos.xyz);
            o.pos = positions.positionCS;
            o.world = positions.positionWS;
            o.uv = v.uv;
            o.normal = TransformObjectToWorldNormal(v.normal);
            o.tangent = half4(TransformObjectToWorldDir(v.tangent.xyz), v.tangent.w * GetOddNegativeScale());
            o.fog = ComputeFogFactor(o.pos.z);
            o.tint = v.tint;
            return o;
        }
        half4 StationFragment(Raster i, FRONT_FACE_TYPE facing : FRONT_FACE_SEMANTIC) : SV_Target
        {
            half4 paint = SAMPLE_TEXTURE2D(_BaseMap, sampler_BaseMap, i.uv) * _BaseColor * i.tint;
            clip(paint.a - _Cutoff);
            if (_Dissolve > 0)
            {
                float dither = frac(52.982 * frac(dot(floor(i.pos.xy), float2(.06711056, .00583715))));
                clip(dither - _Dissolve);
            }
            half3 n = i.normal * IS_FRONT_VFACE(facing, 1.0, -1.0);
            if (_Finish.z > 0.001h)
            {
                half3 bumps = SAMPLE_TEXTURE2D(_Normal, sampler_Normal, i.uv).rgb * 2 - 1;
                bumps.xy *= _Finish.z;
                half3 b = cross(n, i.tangent.xyz) * i.tangent.w;
                n = mul(bumps, half3x3(i.tangent.xyz, b, n));
            }
            InputData scene = (InputData)0;
            scene.positionWS = i.world;
            scene.positionCS = i.pos;
            scene.normalWS = NormalizeNormalPerPixel(n);
            scene.viewDirectionWS = GetWorldSpaceNormalizeViewDir(i.world);
            scene.shadowCoord = TransformWorldToShadowCoord(i.world);
            scene.normalizedScreenSpaceUV = GetNormalizedScreenSpaceUV(i.pos);
            scene.shadowMask = half4(1,1,1,1);
            // Indirect light fades to a cold, very low floor during a power failure.
            scene.bakedGI = _StationAmbient.rgb * (0.78h + 0.22h * scene.normalWS.y);
            SurfaceData surface = (SurfaceData)0;
            surface.albedo = paint.rgb;
            surface.alpha = paint.a;
            surface.occlusion = 1;
            surface.metallic = _Finish.x;
            half detail = _HasDetail > 0.5h ? SAMPLE_TEXTURE2D(_Packed, sampler_Packed, i.uv).a : 0;
            surface.smoothness = saturate(1 - _Finish.y * (1 - detail));
            // Broken wet highlights on the exposed yard paving.
            if (_StationWeather.x > 0.5h && i.world.y < 1.87 && scene.normalWS.y > 0.8h)
                surface.smoothness = max(surface.smoothness, 0.49h + 0.31h * detail);
            surface.emission = _Glow.rgb * SAMPLE_TEXTURE2D(_LightMap, sampler_LightMap, i.uv).rgb * _StationAmbient.w;
            half3 lit = UniversalFragmentPBR(scene, surface).rgb;
            // No baked reflection probe can represent both a lit yard and a
            // blackout. Use a low-frequency sky/ground lobe for rough metal.
            half3 r = reflect(-scene.viewDirectionWS, scene.normalWS);
            half sky = saturate(0.49h + r.y * 0.51h);
            half rim = 1.0h - saturate(dot(scene.normalWS, scene.viewDirectionWS));
            lit += _StationAmbient.rgb * surface.metallic * (0.23h + 1.12h * sky) *
                   lerp(surface.albedo, half3(0.8h,0.86h,0.95h), rim*rim*rim * 0.41h);
            half3 finalColor = lerp(lit, paint.rgb * _StationAmbient.w, _Finish.w);
            return half4(MixFog(finalColor, i.fog), paint.a);
        }
        struct DepthRaster { float4 pos:SV_POSITION; float2 uv:TEXCOORD0; };
        half4 DepthFragment(DepthRaster i):SV_Target
        {
            clip(SAMPLE_TEXTURE2D(_BaseMap, sampler_BaseMap, i.uv).a * _BaseColor.a - _Cutoff);
            return 0;
        }
        ENDHLSL
        Pass
        {
            Name "Forward"
            Tags { "LightMode" = "UniversalForward" }
            Blend [_Src] [_Dst]
            ZWrite [_Depth]
            HLSLPROGRAM
            #pragma target 3.5
            #pragma vertex StationVertex
            #pragma fragment StationFragment
            #pragma multi_compile _ _ADDITIONAL_LIGHTS
            #pragma multi_compile_fragment _ _ADDITIONAL_LIGHT_SHADOWS
            #pragma multi_compile _ _MAIN_LIGHT_SHADOWS _MAIN_LIGHT_SHADOWS_CASCADE
            #pragma multi_compile_fog
            ENDHLSL
        }
        Pass
        {
            Name "ShadowCaster"
            Tags { "LightMode" = "ShadowCaster" }
            ColorMask 0
            ZWrite On
            HLSLPROGRAM
            #pragma vertex Cast
            #pragma fragment DepthFragment
            #pragma multi_compile_vertex _ _CASTING_PUNCTUAL_LIGHT_SHADOW
            float3 _LightDirection;
            float3 _LightPosition;
            DepthRaster Cast(Vertex i)
            {
                DepthRaster o;
                float3 p = TransformObjectToWorld(i.pos.xyz);
                float3 n = TransformObjectToWorldNormal(i.normal);
                #if defined(_CASTING_PUNCTUAL_LIGHT_SHADOW)
                    float3 toLight = normalize(_LightPosition - p);
                #else
                    float3 toLight = _LightDirection;
                #endif
                o.pos = TransformWorldToHClip(ApplyShadowBias(p, n, toLight));
                #if UNITY_REVERSED_Z
                o.pos.z = min(o.pos.z, UNITY_NEAR_CLIP_VALUE);
                #else
                o.pos.z = max(o.pos.z, UNITY_NEAR_CLIP_VALUE);
                #endif
                o.uv = i.uv;
                return o;
            }
            ENDHLSL
        }
        Pass
        {
            Name "DepthOnly"
            Tags { "LightMode" = "DepthOnly" }
            ColorMask 0
            ZWrite On
            HLSLPROGRAM
            #pragma vertex Depth
            #pragma fragment DepthFragment
            DepthRaster Depth(Vertex i)
            {
                DepthRaster o;
                o.pos = TransformObjectToHClip(i.pos.xyz);
                o.uv = i.uv;
                return o;
            }
            ENDHLSL
        }
    }
}
