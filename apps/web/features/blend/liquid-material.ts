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
  /** The water's surface heights and slopes (RGBA = height, d/dx, d/dz, 1) in the water's frame. */
  uWater: { value: THREE.Texture | null };
  /** World directions of the water frame's x and z axes: the water turns on its own when spun. */
  uFluidX: { value: THREE.Vector3 };
  uFluidZ: { value: THREE.Vector3 };
  /** Radius the water texture spans. */
  uWaterRadius: { value: number };
  /** Whirlpool depth from the water's own spin: omega^2 / 2g. */
  uVortex: { value: number };
  /** Wavenumber of the first sloshing mode: surface motion fades with depth as cosh(k z). */
  uWaveK: { value: number };
  /** How stirred the layers are by sloshing, 0-1: their boundaries blur, then settle. */
  uStir: { value: number };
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
  /** Bubble centres (world) and radii; radius 0 is an empty slot. */
  uBubbles: { value: THREE.Vector4[] };
};

export function createLiquidUniforms(): LiquidUniforms {
  return {
    uWater: { value: null },
    uFluidX: { value: new THREE.Vector3(1, 0, 0) },
    uFluidZ: { value: new THREE.Vector3(0, 0, 1) },
    uWaterRadius: { value: 0.6 },
    uVortex: { value: 0 },
    uWaveK: { value: 3 },
    uStir: { value: 0 },
    uBottom: { value: new THREE.Vector3() },
    uAxis: { value: new THREE.Vector3(0, 1, 0) },
    uLevel: { value: 0.1 },
    uBands: { value: new Array(MAX_BANDS).fill(10) },
    uColors: { value: Array.from({ length: MAX_BANDS }, () => new THREE.Color("#ffffff")) },
    uCount: { value: 1 },
    uBubbles: { value: Array.from({ length: BUBBLES }, () => new THREE.Vector4(0, 0, 0, 0)) },
  };
}

const LIQUID_PARS = /* glsl */ `
varying vec3 vLiqWorld;
uniform sampler2D uWater;
uniform vec3 uFluidX;
uniform vec3 uFluidZ;
uniform float uWaterRadius;
uniform float uVortex;
uniform float uWaveK;
uniform float uStir;
uniform vec3 uBottom;
uniform vec3 uAxis;
uniform float uLevel;
uniform float uBands[${MAX_BANDS}];
uniform vec3 uColors[${MAX_BANDS}];
uniform int uCount;
uniform vec4 uBubbles[${BUBBLES}];
vec3 liqAttenuation = vec3(1.0);
vec3 liqSurfaceNormal = vec3(0.0, 1.0, 0.0);
`;

const LIQUID_CLIP = /* glsl */ `
{
  // Still water lies level in the world; the simulated waves and the whirlpool from the
  // water's own spin ride on top of that level.
  vec3 rel = vLiqWorld - uBottom;
  float along = max(uAxis.y, 0.2);
  vec2 p = vec2(dot(rel, uFluidX), dot(rel, uFluidZ));
  vec4 water = texture2D(uWater, p / (2.0 * uWaterRadius) + 0.5);
  float vortex = uVortex * (dot(p, p) - 0.5 * uWaterRadius * uWaterRadius);
  float surface = uLevel * along + water.r + vortex;
  if (rel.y > surface) discard;
  vec2 slope = water.gb + 2.0 * uVortex * p;
  liqSurfaceNormal = normalize(vec3(0.0, 1.0, 0.0) - uFluidX * slope.x - uFluidZ * slope.y);

  // Water sloshes at the top and is still below: a surface wave of height w moves the water at
  // height z by w * cosh(k z) / cosh(k L), as in a real tank. So the layers ride the waves near
  // the surface while the bottom barely stirs (moving them all as one is what looks like jelly).
  float h = rel.y / along;
  float fade = cosh(uWaveK * clamp(h, 0.0, uLevel)) / cosh(uWaveK * max(uLevel, 0.05));
  float hh = h - water.r * min(fade, 1.0) - vortex;
  // Sloshing stirs the boundaries into each other in swirls; they settle as the water calms.
  hh += uStir * 0.06 * sin(p.x * 9.0 + h * 7.0) * cos(p.y * 8.0 - h * 5.0);
  float blend = 0.04 + 0.2 * uStir;
  vec3 tint = uColors[0];
  for (int i = 1; i < ${MAX_BANDS}; i++) {
    if (i >= uCount) break;
    float edge = uBands[i - 1];
    tint = mix(tint, uColors[i], smoothstep(edge - blend, edge + blend, hh));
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
  vec3 liqSigma = -log(clamp(liqAttenuation, vec3(0.02), vec3(0.999))) / 1.5;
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
