import * as THREE from "three";
import { BOTTLE } from "./bottle-geometry";
import { LABEL_ARC, LABEL_TALL, LABEL_Y } from "./cologne-label";

/**
 * The liquid's material: three's physical material, with its colour and clipping rewritten so the
 * liquid is one blended, see-through body with a moving free surface, a meniscus where it meets
 * the glass, and light absorbed through its depth.
 */

/** Soft puffs that make up the plume of a scent mixing in. */
export const PLUMES = 3;
export const BUBBLES = 12;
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
  /** Radius of the cavity at the surface, where the meniscus climbs the glass. */
  uCavity: { value: number };
  /** Centre of the inner floor, world space. */
  uBottom: { value: THREE.Vector3 };
  /** Bottle's up axis, world space. */
  uAxis: { value: THREE.Vector3 };
  /** From the axis toward the middle of the label, world space. */
  uLabel: { value: THREE.Vector3 };
  /** Where the level surface crosses the bottle's axis, above the floor. */
  uLevel: { value: number };
  /** What the blend absorbs of red, green and blue, per scene unit of depth. */
  uTint: { value: THREE.Vector3 };
  /** The plume of an added scent: puff centres (world) and radii; radius 0 is none. */
  uPlumes: { value: THREE.Vector4[] };
  uPlumeStrength: { value: number[] };
  uPlumeTint: { value: THREE.Vector3 };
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
    uCavity: { value: BOTTLE.radius - BOTTLE.wall },
    uBottom: { value: new THREE.Vector3() },
    uAxis: { value: new THREE.Vector3(0, 1, 0) },
    uLabel: { value: new THREE.Vector3(0, 0, 1) },
    uLevel: { value: 0.1 },
    uTint: { value: new THREE.Vector3() },
    uPlumes: { value: Array.from({ length: PLUMES }, () => new THREE.Vector4(0, 0, 0, 0)) },
    uPlumeStrength: { value: new Array(PLUMES).fill(0) },
    uPlumeTint: { value: new THREE.Vector3() },
    uBubbles: { value: Array.from({ length: BUBBLES }, () => new THREE.Vector4(0, 0, 0, 0)) },
    uBackdrop: { value: null },
    uHasBackdrop: { value: 0 },
  };
}

/** Distance over which the liquid absorbs its colour fully once (scene units): longer is clearer. */
const ABSORPTION_DISTANCE = 1.5;
/** How brightly the backdrop behind the bottle shows through the liquid (it is lit from behind). */
const BACKLIGHT = 3.3;
/** How strongly the studio's lights show through the liquid, as refracted highlights. */
const SEE_THROUGH = 0.05;
/** Light scattered inside the liquid, independent of what is behind it. */
const INSCATTER = 0.06;
/** How high the liquid creeps up the glass, and how far in from it the curve reaches. */
const MENISCUS = 0.026;
const MENISCUS_REACH = 0.034;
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
uniform float uCavity;
uniform vec3 uBottom;
uniform vec3 uAxis;
uniform vec3 uLabel;
uniform float uLevel;
uniform vec3 uTint;
uniform vec4 uPlumes[${PLUMES}];
uniform float uPlumeStrength[${PLUMES}];
uniform vec3 uPlumeTint;
uniform vec4 uBubbles[${BUBBLES}];
uniform mat4 projectionMatrix;
uniform sampler2D uBackdrop;
uniform float uHasBackdrop;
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
  float reach = max(length(p), 1e-5);
  float vortex = uVortex * (reach * reach - 0.5 * uWaterRadius * uWaterRadius);
  // The meniscus: liquid wets the glass and creeps up it, in a curve that dies out quickly. What
  // it lifts at the wall comes off everywhere else, so the volume is unchanged.
  float creep = ${MENISCUS.toFixed(4)} * exp(-max(uCavity - reach, 0.0) / ${MENISCUS_REACH.toFixed(4)});
  float lifted = ${(2 * MENISCUS * MENISCUS_REACH).toFixed(6)} / uCavity;
  float surface = uLevel * along + water.r + vortex + (creep - lifted) * min(1.0, max(uLevel, 0.0) * 12.0);
  if (rel.y > surface) discard;
  vec2 slope = water.gb + 2.0 * uVortex * p + (p / reach) * (creep / ${MENISCUS_REACH.toFixed(4)});
  liqSurfaceNormal = normalize(vec3(0.0, 1.0, 0.0) - uFluidX * slope.x - uFluidZ * slope.y);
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
    // Only the open surface shines. Against the glass the two bend light almost equally, so that
    // side barely reflects: reflecting there doubled every highlight of the glass outside it.
    clearcoat: cap ? 1 : 0,
    clearcoatRoughness: 0.02,
    specularIntensity: cap ? 1 : 0.12,
    envMapIntensity: 1.1,
    side: cap ? THREE.BackSide : THREE.FrontSide,
    // Only for the last hair's breadth at its foot, where a hard edge would show steps.
    transparent: !cap,
    depthWrite: true,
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
  vec3 liqDepth = uTint * (liqPath / ${ABSORPTION_DISTANCE.toFixed(2)});
  // A scent mixing in: how much of each soft puff the ray passes through, summed exactly.
  for (int i = 0; i < ${PLUMES}; i++) {
    vec4 puff = uPlumes[i];
    if (puff.w <= 0.0) continue;
    vec3 toPuff = puff.xyz - liqOrigin;
    float at = dot(toPuff, liqDir);
    float off = dot(toPuff, toPuff) - at * at;
    float inside = smoothstep(liqNear - puff.w, liqNear + puff.w, at) * (1.0 - smoothstep(liqFar - puff.w, liqFar + puff.w, at));
    liqDepth += uPlumeTint * uPlumeStrength[i] * exp(-off / (puff.w * puff.w)) * puff.w * 1.77 * inside;
  }
  vec3 liqT = exp(-liqDepth);
  // The backdrop where the bent ray lands: it is a flat image behind everything, so a direction
  // maps to the screen point it projects to.
  vec4 liqClip = projectionMatrix * viewMatrix * vec4(cameraPosition + liqExit * 40.0, 1.0);
  vec3 liqBehind = vec3(0.0);
  if (liqClip.w > 0.0 && uHasBackdrop > 0.5) {
    liqBehind = texture2D(uBackdrop, clamp(liqClip.xy / liqClip.w * 0.5 + 0.5, 0.0, 1.0)).rgb * ${BACKLIGHT.toFixed(2)};
  }
  #ifdef ENVMAP_TYPE_PMREM
    liqBehind += textureLod(envMap, envMapRotation * liqExit, roughnessToMip(0.5)).rgb * envMapIntensity * ${SEE_THROUGH.toFixed(2)};
  #endif
  // The back of the paper label, where the ray meets it on the far side: it hides the light.
  liqBehind = mix(liqBehind, vec3(0.4, 0.36, 0.3), liqPaper);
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
      liqLight += vec3(0.3) * smoothstep(0.3, 1.0, x) * liqT;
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

  totalEmissiveRadiance += liqLight * liqEdge;
  diffuseColor.a = liqEdge;
  // Clear perfume barely scatters: almost all its colour is light passing through.
  diffuseColor.rgb = liqT * 0.03;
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
  vec3 wall = oP + dP * liqPath;
  float wallHeight = dot(o, uAxis) + dot(liqDir, uAxis) * liqPath;
  float liqPaper = (1.0 - smoothstep(-0.012, 0.012, abs(wallHeight - ${(LABEL_Y - BOTTLE.floor).toFixed(4)}) - ${(LABEL_TALL / 2).toFixed(4)}))
    * smoothstep(-0.012, 0.012, dot(normalize(wall + 1e-5), uLabel) - ${Math.cos(LABEL_ARC / 2).toFixed(4)});
  float rise = dot(liqDir, uAxis);
  float height = dot(o, uAxis);
  if (rise > 1e-4 && (uLevel - height) / rise < liqPath) {
    // Up through the surface: seen from below it is mostly a mirror.
    float top = max((uLevel - height) / rise, 0.0);
    liqPaper *= 1.0 - smoothstep(0.0, 0.3, liqPath - top);
    liqExit = mix(liqExit, liqLeave(liqDir, -uAxis), smoothstep(0.0, 0.3, liqPath - top));
    liqPath = top;
  } else if (rise < -1e-4 && -height / rise < liqPath) {
    // Down into the heavy glass base. The view swings over gradually, as it does round the
    // curved foot of the cavity, so no hard line crosses the liquid.
    float floorAt = max(-height / rise, 0.0);
    liqPaper = 0.0;
    liqExit = normalize(mix(liqExit, liqDir, smoothstep(0.0, 0.5, liqPath - floorAt)));
    liqPath = floorAt;
  }
  float liqNear = 0.0;
  float liqFar = liqPath;
  float liqEdge = mix(smoothstep(0.02, 0.22, -dot(liqNormalW, normalize(vLiqWorld - cameraPosition))), 1.0, smoothstep(0.02, 0.09, height));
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
  float liqPaper = 0.0;
  float liqEdge = 1.0;
  ${LIQUID_LIGHT}
}
`;
