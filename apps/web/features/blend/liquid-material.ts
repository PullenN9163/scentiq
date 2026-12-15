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
  /** Radius inside which the heightfield is sampled from wet cells only (just in from the glass). */
  uWaterInner: { value: number };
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
  /** The studio sweep behind the bottle, as the glass sees it: what shows through the liquid. */
  uBackdrop: { value: THREE.Texture | null };
  /** 1 once the backdrop is set. */
  uHasBackdrop: { value: number };
};

export function createLiquidUniforms(): LiquidUniforms {
  return {
    uWater: { value: null },
    uFluidX: { value: new THREE.Vector3(1, 0, 0) },
    uFluidZ: { value: new THREE.Vector3(0, 0, 1) },
    uWaterRadius: { value: 0.6 },
    uWaterInner: { value: 0.57 },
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
    uBackdrop: { value: null },
    uHasBackdrop: { value: 0 },
  };
}

/** Distance over which the liquid absorbs a band's colour fully once (scene units): longer is clearer. */
const ABSORPTION_DISTANCE = 1.9;
/** How brightly the backdrop behind the bottle shows through the liquid (it is lit from behind). */
const BACKLIGHT = 4.0;
/** How strongly the studio's lights show through the liquid, as refracted highlights. */
const SEE_THROUGH = 0.08;
/** Light scattered inside the liquid, independent of what is behind it. */
const INSCATTER = 0.16;
/** Radius of the liquid's round body. */
const LIQUID_RADIUS = BOTTLE.radius - BOTTLE.wall;

const LIQUID_PARS = /* glsl */ `
varying vec3 vLiqWorld;
uniform sampler2D uWater;
uniform vec3 uFluidX;
uniform vec3 uFluidZ;
uniform float uWaterRadius;
uniform float uWaterInner;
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
uniform mat4 projectionMatrix;
uniform sampler2D uBackdrop;
uniform float uHasBackdrop;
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
  // The grid's cells are square, so sampling right at the glass traces a stepped waterline up a
  // steep wave. Sample just inside instead and carry the surface out along its slope.
  vec2 pin = p * min(1.0, uWaterInner / max(length(p), 1e-5));
  vec4 water = texture2D(uWater, pin / (2.0 * uWaterRadius) + 0.5);
  water.r += dot(water.gb, p - pin);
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
  // Sloshing blurs the boundaries into each other; they sharpen again as the water calms.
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
      .replace("void main() {", `${LIQUID_EXIT}\nvoid main() {`)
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

/**
 * Light that comes through the liquid. Each view ray is refracted into the liquid, traced across
 * the round body to where it leaves, refracted out again and used to look up the studio behind,
 * so the bottle shows a flipped, magnified view through it the way a real filled flacon does.
 * Beer-Lambert absorption over that path tints it: pale at the thin edges, richer in the middle.
 */
const LIQUID_LIGHT = /* glsl */ `
  vec3 liqSigma = -log(clamp(liqAttenuation, vec3(0.02), vec3(0.999))) / ${ABSORPTION_DISTANCE.toFixed(2)};
  vec3 liqT = exp(-liqSigma * liqPath);
  // The backdrop where the bent ray lands: it is a flat image behind everything, so a direction
  // maps to the screen point it projects to.
  vec4 liqClip = projectionMatrix * viewMatrix * vec4(cameraPosition + liqExit * 40.0, 1.0);
  vec3 liqBehind = vec3(0.0);
  if (liqClip.w > 0.0 && uHasBackdrop > 0.5) {
    liqBehind = texture2D(uBackdrop, clamp(liqClip.xy / liqClip.w * 0.5 + 0.5, 0.0, 1.0)).rgb * ${BACKLIGHT.toFixed(2)};
  }
  #ifdef ENVMAP_TYPE_PMREM
    liqBehind += textureLod(envMap, envMapRotation * liqExit, roughnessToMip(0.06)).rgb * envMapIntensity * ${SEE_THROUGH.toFixed(2)};
  #endif
  // What is seen through the liquid, plus a little light scattered inside it.
  vec3 liqLight = (liqBehind + vec3(1.0, 0.97, 0.92) * ${INSCATTER.toFixed(2)} * (0.55 + 0.45 * liqGlow)) * liqT;

  // Things suspended in the liquid are traced along the refracted ray rather than drawn as
  // meshes, so they sit inside the coloured volume and are magnified by it, as they would be.
  // Dip tube: the closest approach between the ray and the bottle's axis.
  {
    vec3 w0 = liqOrigin - uBottom;
    float b = dot(liqDir, uAxis);
    float denom = max(1.0 - b * b, 1e-4);
    float sc = (b * dot(uAxis, w0) - dot(liqDir, w0)) / denom;
    float tc = (dot(uAxis, w0) - b * dot(liqDir, w0)) / denom;
    float dist = length(w0 + liqDir * sc - uAxis * tc);
    if (sc > liqNear && sc < liqFar && tc > 0.0 && dist < ${DIP_TUBE_RADIUS}) {
      float x = dist / ${DIP_TUBE_RADIUS};
      liqLight *= 0.72;
      liqLight += vec3(0.5) * smoothstep(0.55, 0.95, x) * liqT;
    }
  }

  // Bubbles: a dark refracting body with a bright rim and a pin-point highlight.
  for (int i = 0; i < ${BUBBLES}; i++) {
    vec4 bubble = uBubbles[i];
    if (bubble.w <= 0.0) continue;
    vec3 toC = bubble.xyz - liqOrigin;
    float t = dot(toC, liqDir);
    if (t < liqNear || t > liqFar) continue;
    float d = length(toC - liqDir * t);
    if (d >= bubble.w) continue;
    float x = d / bubble.w;
    vec3 side = normalize(cross(liqDir, vec3(0.0, 1.0, 0.0)) + 1e-4);
    float glint = smoothstep(0.32, 0.0, length((toC - liqDir * t) / bubble.w - side * 0.35 + vec3(0.0, 0.35, 0.0)));
    liqLight = mix(liqLight, liqLight * 0.55, 1.0 - x) + vec3(0.9) * (smoothstep(0.7, 1.0, x) * 0.55 + glint * 1.4);
  }

  totalEmissiveRadiance += liqLight;
  // Clear perfume barely scatters: almost all its colour is light passing through.
  diffuseColor.rgb = liqAttenuation * 0.03;
`;

/** Leaving the liquid through its side: refract out, or reflect where the angle is too steep. */
const LIQUID_EXIT = /* glsl */ `
vec3 liqLeave(vec3 dir, vec3 inward) {
  vec3 bent = refract(dir, inward, 1.36);
  return dot(bent, bent) > 0.0 ? bent : reflect(dir, inward);
}
`;

const LIQUID_LIGHT_BODY = /* glsl */ `
{
  // Into the liquid at this point, bent toward the middle by Snell's law.
  vec3 liqOrigin = vLiqWorld;
  vec3 liqNormalW = normalize(inverseTransformDirection(normal, viewMatrix));
  vec3 liqDir = refract(normalize(vLiqWorld - cameraPosition), liqNormalW, 1.0 / 1.36);
  // Across the round body to the far wall, unless the floor or the surface comes first.
  vec3 o = vLiqWorld - uBottom;
  vec3 oP = o - uAxis * dot(o, uAxis);
  vec3 dP = liqDir - uAxis * dot(liqDir, uAxis);
  float a = max(dot(dP, dP), 1e-5);
  float b = dot(oP, dP);
  float c = dot(oP, oP) - ${LIQUID_RADIUS.toFixed(3)} * ${LIQUID_RADIUS.toFixed(3)};
  float liqPath = max((-b + sqrt(max(b * b - a * c, 0.0))) / a, 0.0);
  vec3 liqExit = liqLeave(liqDir, -normalize(oP + dP * liqPath));
  float rise = dot(liqDir, uAxis);
  float height = dot(o, uAxis);
  if (rise > 1e-4 && (uLevel - height) / rise < liqPath) {
    // Up through the surface: seen from below it is mostly a mirror.
    liqPath = max((uLevel - height) / rise, 0.0);
    liqExit = liqLeave(liqDir, -uAxis);
  } else if (rise < -1e-4 && -height / rise < liqPath) {
    // Down into the heavy glass base.
    liqPath = max(-height / rise, 0.0);
    liqExit = liqDir;
  }
  float liqNear = 0.0;
  float liqFar = liqPath;
  // More light gathers low down, refracted up through the heavy glass base.
  float liqGlow = smoothstep(0.9, 0.0, height);
  ${LIQUID_LIGHT}
}
`;

const LIQUID_LIGHT_CAP = /* glsl */ `
{
  // Looking down through the free surface: bent at the surface, then out through the far wall.
  vec3 liqOrigin = cameraPosition;
  vec3 liqDir = normalize(vLiqWorld - cameraPosition);
  vec3 liqBent = refract(liqDir, liqSurfaceNormal, 1.0 / 1.36);
  vec3 o = vLiqWorld - uBottom;
  vec3 liqExit = liqLeave(liqBent, -normalize(o - uAxis * dot(o, uAxis) + 1e-5));
  float liqPath = clamp(uLevel * 0.9, 0.15, 1.2);
  float liqNear = 0.0;
  float liqFar = length(vLiqWorld - cameraPosition);
  float liqGlow = 0.6;
  ${LIQUID_LIGHT}
}
`;
