import * as THREE from 'three';

export interface AtmosphereUniforms {
  uTime: { value: number };
  uCameraPos: { value: THREE.Vector3 };
  uCeilingY: { value: number };
  uFogDensity: { value: number };
  uFogNearColor: { value: THREE.Color };
  uFogHorizonColor: { value: THREE.Color };
  uAbyssColor: { value: THREE.Color };
  uShaftColor: { value: THREE.Color };
  uWoodTint: { value: THREE.Color };
  uAbyssCurtain: { value: number }; // 0 normally, ramps 0->1->0 during recursive chasm transition
}

export function createAtmosphereUniforms(ceilingY: number): AtmosphereUniforms {
  return {
    uTime: { value: 0 },
    uCameraPos: { value: new THREE.Vector3(0, 1.72, 4.5) },
    uCeilingY: { value: ceilingY },
    uFogDensity: { value: 0.0064 },
    uFogNearColor: { value: new THREE.Color(0x4b4034) },
    uFogHorizonColor: { value: new THREE.Color(0x7c6a55) },
    uAbyssColor: { value: new THREE.Color(0x0a0806) },
    uShaftColor: { value: new THREE.Color(0xc4ab88) },
    uWoodTint: { value: new THREE.Color(1.0, 1.0, 1.0) },
    uAbyssCurtain: { value: 0.0 },
  };
}

export type WorldUvMode = 'none' | 'bookcase' | 'wood' | 'ceiling' | 'marble' | 'bookprop' | 'paper';

export function applyLiminalAtmosphere(
  material: THREE.MeshStandardMaterial,
  atm: AtmosphereUniforms,
  uvMode: WorldUvMode = 'none',
  customKey = 'std'
): void {
  material.customProgramCacheKey = () => `liminal_${uvMode}_${customKey}`;

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = atm.uTime;
    shader.uniforms.uCameraPos = atm.uCameraPos;
    shader.uniforms.uCeilingY = atm.uCeilingY;
    shader.uniforms.uFogDensity = atm.uFogDensity;
    shader.uniforms.uFogNearColor = atm.uFogNearColor;
    shader.uniforms.uFogHorizonColor = atm.uFogHorizonColor;
    shader.uniforms.uAbyssColor = atm.uAbyssColor;
    shader.uniforms.uShaftColor = atm.uShaftColor;
    shader.uniforms.uWoodTint = atm.uWoodTint;
    shader.uniforms.uAbyssCurtain = atm.uAbyssCurtain;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 vLimWorldPos;
      varying float vLimBookVar;
      varying float vLimPageMask;
      `
    );

    const uvInjection =
      uvMode === 'bookcase'
        ? `
        vLimPageMask = 0.0;
        float instScaleY = 1.0;
        float instSeed = 0.0;
        #ifdef USE_INSTANCING
          instScaleY = length( instanceMatrix[1].xyz );
          instSeed = fract( sin( instanceMatrix[3].x * 12.9898 + instanceMatrix[3].z * 78.233 ) * 43758.5453 );
        #endif
        vLimBookVar = instSeed;
        float localMetersY = transformed.y * instScaleY;
        vec2 worldAlignedUv;
        if ( abs( limWorldN.y ) > 0.5 ) {
          worldAlignedUv = limWorldPos.xz * 0.5263;
        } else if ( abs( limWorldN.x ) > 0.5 ) {
          worldAlignedUv = vec2( limWorldPos.z * 0.5263 + floor( instSeed * 5.0 ) * 0.5, localMetersY * 0.5128 );
        } else {
          worldAlignedUv = vec2( limWorldPos.x * 0.5263 + floor( instSeed * 5.0 ) * 0.5, localMetersY * 0.5128 );
        }
        #ifdef USE_MAP
          vMapUv = worldAlignedUv;
        #endif
        #ifdef USE_NORMALMAP
          vNormalMapUv = worldAlignedUv;
        #endif
        #ifdef USE_ROUGHNESSMAP
          vRoughnessMapUv = worldAlignedUv;
        #endif
        `
        : (uvMode === 'wood' || uvMode === 'paper')
        ? `
        vLimPageMask = 0.0;
        vLimBookVar = 0.5;
        vec2 woodUv;
        if ( abs( limWorldN.y ) > 0.5 ) {
          woodUv = limWorldPos.xz * ${uvMode === 'paper' ? '2.4' : '0.45'};
        } else if ( abs( limWorldN.x ) > 0.5 ) {
          woodUv = vec2( limWorldPos.z * ${uvMode === 'paper' ? '2.4' : '0.45'}, limWorldPos.y * ${uvMode === 'paper' ? '2.4' : '0.45'} );
        } else {
          woodUv = vec2( limWorldPos.x * ${uvMode === 'paper' ? '2.4' : '0.45'}, limWorldPos.y * ${uvMode === 'paper' ? '2.4' : '0.45'} );
        }
        #ifdef USE_MAP
          vMapUv = woodUv;
        #endif
        #ifdef USE_NORMALMAP
          vNormalMapUv = woodUv;
        #endif
        #ifdef USE_ROUGHNESSMAP
          vRoughnessMapUv = woodUv;
        #endif
        `
        : uvMode === 'bookprop'
        ? `
        // Dedicated 3D Book Binding & Layered Paper Page-Block mapping (unit centerBoxGeo -0.5..+0.5):
        //  - Top/bottom cover & -X spine sample upper half of atlas (buckram cloth weave)
        //  - +X, +Z, -Z open edges sample lower half of atlas (layered cream paper pages!)
        vLimBookVar = 0.5;
        vec2 bookUv;
        if ( abs( objectNormal.y ) > 0.5 ) {
          vLimPageMask = 0.0;
          bookUv = vec2( transformed.x + 0.5, 0.53 + ( transformed.z + 0.5 ) * 0.44 );
        } else if ( objectNormal.x < -0.5 ) {
          // Spine face
          vLimPageMask = 0.0;
          bookUv = vec2( 0.02 + ( transformed.z + 0.5 ) * 0.11, 0.53 + ( transformed.y + 0.5 ) * 0.44 );
        } else {
          // Three open paper page-block edges!
          vLimPageMask = 1.0;
          float alongEdge = abs( objectNormal.x ) > 0.5 ? ( transformed.z + 0.5 ) : ( transformed.x + 0.5 );
          bookUv = vec2( alongEdge, 0.04 + ( transformed.y + 0.5 ) * 0.42 );
        }
        #ifdef USE_MAP
          vMapUv = bookUv;
        #endif
        #ifdef USE_NORMALMAP
          vNormalMapUv = bookUv;
        #endif
        #ifdef USE_ROUGHNESSMAP
          vRoughnessMapUv = bookUv;
        #endif
        `
        : uvMode === 'ceiling'
        ? `
        vLimPageMask = 0.0;
        vLimBookVar = fract( sin( floor( limWorldPos.x * 0.25 ) * 19.1 + floor( limWorldPos.z * 0.25 ) * 47.3 ) * 437.5 );
        vec2 ceilUv = limWorldPos.xz * 0.44;
        #ifdef USE_MAP
          vMapUv = ceilUv;
        #endif
        #ifdef USE_NORMALMAP
          vNormalMapUv = ceilUv;
        #endif
        #ifdef USE_ROUGHNESSMAP
          vRoughnessMapUv = ceilUv;
        #endif
        `
        : uvMode === 'marble'
        ? `
        vLimPageMask = 0.0;
        vLimBookVar = 0.5;
        vec2 marbUv;
        if ( abs( limWorldN.y ) > 0.5 ) {
          marbUv = limWorldPos.xz * 0.24;
        } else if ( abs( limWorldN.x ) > 0.5 ) {
          marbUv = vec2( limWorldPos.z * 0.24, limWorldPos.y * 0.24 );
        } else {
          marbUv = vec2( limWorldPos.x * 0.24, limWorldPos.y * 0.24 );
        }
        #ifdef USE_MAP
          vMapUv = marbUv;
        #endif
        #ifdef USE_NORMALMAP
          vNormalMapUv = marbUv;
        #endif
        #ifdef USE_ROUGHNESSMAP
          vRoughnessMapUv = marbUv;
        #endif
        `
        : `
        vLimPageMask = 0.0;
        vLimBookVar = 0.5;
        `;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
      vec4 limWorldPos = vec4( transformed, 1.0 );
      vec3 limLocalN = objectNormal;
      #ifdef USE_INSTANCING
        limWorldPos = instanceMatrix * limWorldPos;
        mat3 limIm = mat3( instanceMatrix );
        limLocalN /= max( vec3( dot( limIm[0], limIm[0] ), dot( limIm[1], limIm[1] ), dot( limIm[2], limIm[2] ) ), vec3( 0.00001 ) );
        limLocalN = limIm * limLocalN;
      #endif
      limWorldPos = modelMatrix * limWorldPos;
      vec3 limWorldN = normalize( mat3( modelMatrix ) * limLocalN );
      vLimWorldPos = limWorldPos.xyz;
      ${uvInjection}
      `
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 vLimWorldPos;
      varying float vLimBookVar;
      varying float vLimPageMask;
      uniform float uTime;
      uniform vec3 uCameraPos;
      uniform float uCeilingY;
      uniform float uFogDensity;
      uniform vec3 uFogNearColor;
      uniform vec3 uFogHorizonColor;
      uniform vec3 uAbyssColor;
      uniform vec3 uShaftColor;
      uniform vec3 uWoodTint;
      uniform float uAbyssCurtain;

      float limHash2(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float limNoise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = limHash2(i);
        float b = limHash2(i + vec2(1.0, 0.0));
        float c = limHash2(i + vec2(0.0, 1.0));
        float d = limHash2(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }
      `
    );

    if (uvMode === 'bookcase' || uvMode === 'ceiling') {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float shelfBayNoise = limNoise2( vec2( vLimWorldPos.x * 0.35 + vLimWorldPos.z * 0.35, vLimWorldPos.y * 0.85 ) );
        vec3 patina = mix( vec3(0.84, 0.84, 0.83), vec3(1.10, 1.08, 1.04), shelfBayNoise * 0.65 + vLimBookVar * 0.35 );
        // Apply subtle zone wood shift (e.g. pale natural birch in Pale Vault, aged dark oak in Atrium)
        diffuseColor.rgb *= patina * mix( vec3(1.0), uWoodTint, 0.58 );
        `
      );
    } else if (uvMode === 'wood') {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        diffuseColor.rgb *= uWoodTint;
        `
      );
    } else if (uvMode === 'bookprop') {
      // Save un-tinted layered paper color from map_fragment, then restore on page edges after vColor!
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        vec3 limPaperSample = diffuseColor.rgb;
        `
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb = mix( diffuseColor.rgb, limPaperSample, clamp( vLimPageMask, 0.0, 1.0 ) );
        `
      );
    }

    // Inject chasm AO, volumetric shafts, and multi-biome horizon/abyss fog
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      vec3 viewVec = vLimWorldPos - cameraPosition;
      float dist = length( viewVec );
      vec3 viewDir = viewVec / max( dist, 0.0001 );

      float abyssDepth = clamp( ( -10.5 - vLimWorldPos.y ) / 68.0, 0.0, 1.0 );
      float verticalWall = clamp( 1.0 - abs( normal.y ), 0.0, 1.0 );
      float slotShadow = mix( 1.0, 0.62, verticalWall * clamp( ( cameraPosition.y - 1.2 - vLimWorldPos.y ) / 9.0, 0.0, 1.0 ) );
      outgoingLight *= slotShadow * mix( 1.0, 0.08, abyssDepth * abyssDepth );

      vec2 shaftUv = vLimWorldPos.xz * 0.032 + vec2( vLimWorldPos.y * 0.014, -vLimWorldPos.y * 0.011 ) + vec2( uTime * 0.004, uTime * 0.0025 );
      float shaftPattern = limNoise2( shaftUv ) * 0.65 + limNoise2( shaftUv * 2.3 - uTime * 0.006 ) * 0.35;
      float shaftMask = smoothstep( 0.54, 0.89, shaftPattern ) * ( 1.0 - abyssDepth * 0.90 );
      outgoingLight += diffuseColor.rgb * uShaftColor * ( shaftMask * 0.22 );

      float effectiveDist = max( 0.0, dist - 4.5 );
      float horizFog = 1.0 - exp( -pow( effectiveDist * uFogDensity, 1.26 ) );
      horizFog = clamp( horizFog, 0.0, 0.97 );

      float upwardSkyAlign = smoothstep( -0.15, 0.45, viewDir.y );
      float downwardGaze = smoothstep( -0.14, -0.78, viewDir.y );

      vec3 hazeColor = mix( uFogNearColor, uFogHorizonColor, max( upwardSkyAlign * 0.75, smoothstep( 16.0, 145.0, dist ) ) );
      hazeColor += uShaftColor * ( shaftMask * 0.06 );

      float deepVoidFactor = clamp( max( abyssDepth * 0.94, downwardGaze * smoothstep( 12.0, 75.0, dist ) ), 0.0, 1.0 );
      vec3 finalFogColor = mix( hazeColor, uAbyssColor, deepVoidFactor );
      float finalFogFactor = clamp( max( horizFog, abyssDepth * 0.92 ), 0.0, 0.99 );

      outgoingLight = max( vec3( 0.0 ), mix( outgoingLight, finalFogColor, finalFogFactor ) );

      if ( uAbyssCurtain > 0.001 ) {
        vec3 curtainCol = mix( uAbyssColor, uFogNearColor * 0.5, 0.35 );
        outgoingLight = mix( outgoingLight, curtainCol, clamp( uAbyssCurtain, 0.0, 1.0 ) );
      }

      #include <opaque_fragment>
      `
    );
  };
}
