import * as THREE from "three";
import { BOTTLE } from "./bottle-geometry";

/**
 * The liquid's material: three's physical material, with its colour and clipping rewritten so
 * the liquid has a moving free surface, horizontal layers, and light absorbed through its depth.
 */

export const MAX_BANDS = 6;
export const BUBBLES = 24;
export const DIP_TUBE_RADIUS = 0.018;

export type LiquidUniforms = {
  /** Free-surface normal, world space. */
  uN: { value: THREE.Vector3 };
  /** Centre of the inner floor, world space. */
  uBottom: { value: THREE.Vector3 };
  /** Bottle's up axis, world space. */
  uAxis: { value: THREE.Vector3 };
  /** Liquid height above the floor. */
  uLevel: { value: number };
  /** Top of each band above the floor. */
  uBands: { value: number[] };
  uColors: { value: THREE.Color[] };
  uCount: { value: number };
  /** Ripple amplitude, wavenumber, phase. */
  uRipple: { value: THREE.Vector3 };
  /** Layer shear from spinning: amplitude, phase. */
  uSwirl: { value: THREE.Vector2 };
  /** Bubble centres (world) and radii; radius 0 is an empty slot. */
  uBubbles: { value: THREE.Vector4[] };
};

export function createLiquidUniforms(): LiquidUniforms {
  return {
    uN: { value: new THREE.Vector3(0, 1, 0) },
    uBottom: { value: new THREE.Vector3() },
    uAxis: { value: new THREE.Vector3(0, 1, 0) },
    uLevel: { value: 0.1 },
    uBands: { value: new Array(MAX_BANDS).fill(10) },
    uColors: { value: Array.from({ length: MAX_BANDS }, () => new THREE.Color("#ffffff")) },
    uCount: { value: 1 },
    uRipple: { value: new THREE.Vector3(0, 22, 0) },
    uSwirl: { value: new THREE.Vector2(0, 0) },
    uBubbles: { value: Array.from({ length: BUBBLES }, () => new THREE.Vector4(0, 0, 0, 0)) },
  };
}

const LIQUID_PARS = /* glsl */ `
varying vec3 vLiqWorld;
uniform vec3 uN;
uniform vec3 uBottom;
uniform vec3 uAxis;
uniform float uLevel;
uniform float uBands[${MAX_BANDS}];
uniform vec3 uColors[${MAX_BANDS}];
uniform int uCount;
uniform vec3 uRipple;
uniform vec2 uSwirl;
uniform vec4 uBubbles[${BUBBLES}];
vec3 liqAttenuation = vec3(1.0);
vec3 liqSurfaceNormal = vec3(0.0, 1.0, 0.0);
`;

const LIQUID_CLIP = /* glsl */ `
{
  vec3 rel = vLiqWorld - uBottom;
  float along = dot(uAxis, uN);
  float d = dot(rel, uN);
  vec3 radial = rel - uAxis * dot(rel, uAxis);
  float r = length(radial);
  // Ripples ringing out from the middle after a tap, fading toward the glass.
  float wave = cos(r * uRipple.y - uRipple.z);
  float ripple = uRipple.x * wave * exp(-r * 1.6);
  if (d > uLevel * along + ripple) discard;
  float rippleSlope = -uRipple.x * uRipple.y * sin(r * uRipple.y - uRipple.z) * exp(-r * 1.6);
  vec3 outward = r > 1e-4 ? radial / r : vec3(0.0);
  liqSurfaceNormal = normalize(uN - outward * rippleSlope);

  // Bands are horizontal layers: measure height along gravity, then let a slow swirl
  // feather the boundaries the way layered liquids shear when the bottle spins.
  float h = d / max(along, 0.2);
  float angle = atan(radial.z, radial.x);
  h += uSwirl.x * sin(angle * 2.0 + uSwirl.y + h * 5.0) * smoothstep(0.0, 0.5, r);
  vec3 tint = uColors[0];
  for (int i = 1; i < ${MAX_BANDS}; i++) {
    if (i >= uCount) break;
    float edge = uBands[i - 1];
    tint = mix(tint, uColors[i], smoothstep(edge - 0.03, edge + 0.03, h));
  }
  liqAttenuation = tint;
}
`;

export function createLiquidMaterial(uniforms: LiquidUniforms, cap: boolean) {
  // Not three's own transmission: that pass cannot see through the refracting glass around it.
  // Instead light passing through the liquid is absorbed by Beer-Lambert's law over the path it
  // travels, so thin edges glow pale and the deep middle turns rich, as real perfume does.
  const material = new THREE.MeshPhysicalMaterial({
    color: "#ffffff",
    roughness: 0.04,
    metalness: 0,
    ior: 1.36,
    clearcoat: 1,
    clearcoatRoughness: 0.02,
    specularIntensity: 1,
    envMapIntensity: 1.1,
    side: cap ? THREE.BackSide : THREE.FrontSide,
  });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vLiqWorld;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvLiqWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${LIQUID_PARS}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n${LIQUID_CLIP}`)
      .replace(
        "#include <normal_fragment_maps>",
        cap
          ? // Seen from inside, the back faces stand in for the free surface: light them as a flat
            // (rippled) surface facing up, so the liquid reads as a body with a top, not a shell.
            "#include <normal_fragment_maps>\nnormal = normalize((viewMatrix * vec4(liqSurfaceNormal, 0.0)).xyz);"
          : "#include <normal_fragment_maps>",
      )
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\n${cap ? LIQUID_LIGHT_CAP : LIQUID_LIGHT_BODY}`);
  };
  material.customProgramCacheKey = () => (cap ? "scentiq-liquid-cap" : "scentiq-liquid");
  return material;
}

/** Light transmitted through the liquid: a warm back light attenuated along the path length. */
const LIQUID_LIGHT = /* glsl */ `
  vec3 liqSigma = -log(clamp(liqAttenuation, vec3(0.02), vec3(0.999))) / 0.62;
  vec3 liqT = exp(-liqSigma * liqPath);
  vec3 liqLight = vec3(1.0, 0.97, 0.92) * 1.15 * liqT * (0.55 + 0.45 * liqGlow);

  // Things suspended in the liquid are traced along the view ray rather than drawn as meshes,
  // so they sit inside the coloured volume instead of in front of it.
  vec3 liqRay = normalize(vLiqWorld - cameraPosition);
  float liqHere = length(vLiqWorld - cameraPosition);

  // Dip tube: the closest approach between the view ray and the bottle's axis.
  {
    vec3 w0 = cameraPosition - uBottom;
    float b = dot(liqRay, uAxis);
    float denom = max(1.0 - b * b, 1e-4);
    float sc = (b * dot(uAxis, w0) - dot(liqRay, w0)) / denom;
    float tc = (dot(uAxis, w0) - b * dot(liqRay, w0)) / denom;
    float dist = length(w0 + liqRay * sc - uAxis * tc);
    if (sc > liqHere && tc > 0.0 && dist < ${DIP_TUBE_RADIUS}) {
      float x = dist / ${DIP_TUBE_RADIUS};
      liqLight *= 0.72;
      liqLight += vec3(0.5) * smoothstep(0.55, 0.95, x) * liqT;
    }
  }

  // Bubbles: a dark refracting body with a bright rim and a pin-point highlight.
  for (int i = 0; i < ${BUBBLES}; i++) {
    vec4 bubble = uBubbles[i];
    if (bubble.w <= 0.0) continue;
    vec3 toC = bubble.xyz - cameraPosition;
    float t = dot(toC, liqRay);
    if (t < liqHere) continue;
    float d = length(toC - liqRay * t);
    if (d >= bubble.w) continue;
    float x = d / bubble.w;
    vec3 side = normalize(cross(liqRay, vec3(0.0, 1.0, 0.0)) + 1e-4);
    float glint = smoothstep(0.32, 0.0, length((toC - liqRay * t) / bubble.w - side * 0.35 + vec3(0.0, 0.35, 0.0)));
    liqLight = mix(liqLight, liqLight * 0.55, 1.0 - x) + vec3(0.9) * (smoothstep(0.7, 1.0, x) * 0.55 + glint * 1.4);
  }

  totalEmissiveRadiance += liqLight;
  diffuseColor.rgb = liqAttenuation * 0.12;
`;

const LIQUID_LIGHT_BODY = /* glsl */ `
{
  // Chord through a round body along the refracted ray. Snell's law bends even grazing rays
  // in toward the middle, so the edges stay coloured rather than going clear.
  vec3 liqView = normalize(vViewPosition);
  float liqFacing = clamp(dot(normal, liqView), 0.0, 1.0);
  float liqSinT = sqrt(1.0 - liqFacing * liqFacing) / 1.36;
  float liqPath = 2.0 * ${(BOTTLE.radius - BOTTLE.wall).toFixed(3)} * sqrt(1.0 - liqSinT * liqSinT);
  // More light gathers low down, refracted up through the heavy glass base.
  float liqGlow = smoothstep(0.9, 0.0, dot(vLiqWorld - uBottom, uAxis));
  ${LIQUID_LIGHT}
}
`;

const LIQUID_LIGHT_CAP = /* glsl */ `
{
  float liqPath = clamp(uLevel * 0.9, 0.15, 1.2);
  float liqGlow = 0.6;
  ${LIQUID_LIGHT}
}
`;
