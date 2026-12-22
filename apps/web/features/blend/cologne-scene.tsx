"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer, MeshTransmissionMaterial } from "@react-three/drei";
import * as THREE from "three";
import type { AccordKey } from "@/lib/accord";
import { blendDensity, throughDepth } from "./blend-tint";
import { bottleSegments, type BottleLayer, type BottleSegment } from "./bottle-model";
import { BOTTLE, glassProfile, liquidLevel, liquidProfile, volumeTable, type ProfilePoint } from "./bottle-geometry";
import { drawLabel, LABEL_ARC, LABEL_HEIGHT, LABEL_RADIUS, LABEL_TALL, LABEL_WIDTH, LABEL_Y, type LabelFonts } from "./cologne-label";
import { ACTUATOR_TRAVEL, BottleRig, Conductor, LiquidSim, MistDriver, NOZZLE_TURN } from "./cologne-engine";
import { DIP_TUBE_RADIUS, createLiquidMaterial } from "./liquid-material";
import { FrameWatch, QUALITY, startingQuality, type Quality } from "./quality";
import type { SprayController } from "./spray-control";
import { usePumpPointer } from "./spray-press";

const SEGMENTS = 192;
/** Lift so the whole flacon, pump included, is centred on the origin. */
const CENTRE = -0.075;
const FLOOR_Y = BOTTLE.base + CENTRE;
/** The atomizer: a crimped metal collar over the lip, a telescoping stem and a press-button head. */
const COLLAR_BOTTOM = BOTTLE.lipStart - 0.025;
const COLLAR_TOP = BOTTLE.lipTop + 0.045;
const COLLAR_RADIUS = BOTTLE.lipRadius + 0.018;
const ACTUATOR_BOTTOM = COLLAR_TOP + 0.034 + ACTUATOR_TRAVEL + 0.014;
const ACTUATOR_TOP = ACTUATOR_BOTTOM + 0.21;
const ACTUATOR_RADIUS = 0.17;
/** The spray's opening, on the side of the head. */
const NOZZLE_Y = ACTUATOR_BOTTOM + 0.115;
/** Camera: the height it keeps in view, and how far it looks to the side the mist flies. */
const VIEW = { fov: 26, height: 3.34, width: 2.5, lift: 0.62, aside: 0.26, narrowAside: 0.5 } as const;

function lathe(points: readonly ProfilePoint[], segments = SEGMENTS) {
  return new THREE.LatheGeometry(
    points.map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
  );
}

/** A canvas texture drawn once and freed with the component. */
function useCanvasTexture(width: number, height: number, draw: (ctx: CanvasRenderingContext2D) => void, color = true, mapping: THREE.Mapping = THREE.UVMapping) {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    draw(ctx);
    const map = new THREE.CanvasTexture(canvas, mapping as THREE.Mapping);
    if (color) map.colorSpace = THREE.SRGBColorSpace;
    return map;
  }, [width, height, draw, color, mapping]);
  useEffect(() => () => texture?.dispose(), [texture]);
  return texture;
}

/** Smooth radial falloff with a little grain, so wide dark gradients never band. */
function falloff(stops: readonly (readonly [at: number, alpha: number])[]) {
  return (ctx: CanvasRenderingContext2D) => {
    const { width, height } = ctx.canvas;
    const image = ctx.createImageData(width, height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const r = Math.hypot((x + 0.5) / width - 0.5, (y + 0.5) / height - 0.5) * 2;
        let alpha = 0;
        for (let index = 1; index < stops.length; index += 1) {
          const [a, from] = stops[index - 1];
          const [b, to] = stops[index];
          if (r >= a && r <= b) {
            const t = (r - a) / (b - a);
            alpha = from + (to - from) * t * t * (3 - 2 * t);
          }
        }
        const at = (y * width + x) * 4;
        image.data[at] = image.data[at + 1] = image.data[at + 2] = 255;
        // Ordered grain, below one step of 8-bit colour.
        const grain = ((x * 7 + y * 13 + ((x * y) % 11) * 5) % 16) / 16 - 0.5;
        image.data[at + 3] = Math.max(0, Math.min(255, alpha * 255 + (alpha > 0.004 ? grain * 1.6 : 0)));
      }
    }
    ctx.putImageData(image, 0, 0);
  };
}

/* ------------------------------------------------------------------------------------------ */
/* The label: paper wrapped round the outside of the glass.                                   */
/* ------------------------------------------------------------------------------------------ */

/**
 * The artwork: one canvas and one texture for the life of the bottle, redrawn in place, so a new
 * blend neither leaks a texture nor flashes the old name.
 */
class Artwork {
  private readonly canvas = document.createElement("canvas");
  readonly texture: THREE.CanvasTexture;

  constructor(anisotropy: number) {
    this.canvas.width = LABEL_WIDTH;
    this.canvas.height = LABEL_HEIGHT;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.anisotropy = anisotropy;
  }

  paint(name: string | null, fonts: LabelFonts) {
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    drawLabel(ctx, name, fonts);
    this.texture.needsUpdate = true;
  }
}

/**
 * Matte paper in the studio's light: it comes from the front left and rolls off round the curve.
 * Set by hand rather than lit by the glass's surroundings, which are mostly dark, so the name
 * keeps the same contrast however the bottle is turned.
 */
function paperMaterial(map: THREE.Texture | null) {
  return new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, back: { value: new THREE.Color("#8f8676") } },
    defines: map ? { PRINTED: "" } : {},
    side: map ? THREE.FrontSide : THREE.BackSide,
    transparent: Boolean(map),
    toneMapped: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalView;
      void main() {
        vUv = uv;
        vNormalView = normalMatrix * normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform vec3 back;
      varying vec2 vUv;
      varying vec3 vNormalView;
      void main() {
        #ifdef PRINTED
          vec4 paper = texture2D(map, vUv);
          float light = dot(normalize(vNormalView), normalize(vec3(-0.34, 0.2, 0.92)));
          gl_FragColor = vec4(paper.rgb * mix(0.3, 0.9, smoothstep(0.1, 0.98, light)), paper.a);
        #else
          gl_FragColor = vec4(back, 1.0);
        #endif
        #include <colorspace_fragment>
        // Grain below one step of colour, so the soft shading never shows bands.
        gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
      }
    `,
  });
}

function Label({ name, fonts, turn }: { name: string | null; fonts: LabelFonts; turn: number }) {
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);
  const label = useRef<THREE.Mesh>(null);
  const [artwork] = useState(() => new Artwork(gl.capabilities.getMaxAnisotropy()));
  const material = useMemo(() => paperMaterial(artwork.texture), [artwork]);
  useEffect(() => () => {
    artwork.texture.dispose();
    material.dispose();
  }, [artwork, material]);

  const { sans, serif } = fonts;
  useLayoutEffect(() => {
    let live = true;
    const paint = () => {
      if (!live) return;
      artwork.paint(name, { sans, serif });
      invalidate();
    };
    paint();
    // Again once the page's web fonts have loaded, so the label uses them, not a fallback.
    const set = document.fonts;
    if (set) void Promise.all([set.load(`400 28px ${serif}`, name ?? undefined), set.load(`600 74px ${sans}`)]).then(paint, () => undefined);
    return () => {
      live = false;
    };
  }, [artwork, name, sans, serif, invalidate]);

  // The label is on the outside of the glass, so the glass must not refract it. It is hidden
  // while the glass draws what is behind it (priority -1 runs first), and shown for the frame.
  useFrame(() => {
    if (label.current) label.current.visible = false;
  }, -1);

  return (
    <mesh ref={label} name="label" position={[0, LABEL_Y, 0]} rotation={[0, turn, 0]} renderOrder={5} material={material}>
      <cylinderGeometry args={[LABEL_RADIUS, LABEL_RADIUS, LABEL_TALL, 128, 1, true, -LABEL_ARC / 2, LABEL_ARC]} />
    </mesh>
  );
}

/** The back of the paper, seen through the glass and the liquid once the bottle is turned. */
function LabelBack({ turn }: { turn: number }) {
  const material = useMemo(() => paperMaterial(null), []);
  useEffect(() => () => material.dispose(), [material]);
  return (
    <mesh position={[0, LABEL_Y, 0]} rotation={[0, turn, 0]} material={material}>
      <cylinderGeometry args={[LABEL_RADIUS, LABEL_RADIUS, LABEL_TALL, 96, 1, true, -LABEL_ARC / 2, LABEL_ARC]} />
    </mesh>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Liquid                                                                                     */
/* ------------------------------------------------------------------------------------------ */

function Liquid({
  segments,
  fill,
  added,
  conductor,
  reducedMotion,
  backdrop,
}: {
  segments: BottleSegment[];
  fill: number;
  added: string | null;
  conductor: Conductor;
  reducedMotion: boolean;
  backdrop: THREE.Texture | null;
}) {
  const { liquid: sim, rig } = conductor;
  const geometry = useMemo(() => lathe(liquidProfile(), 128), []);
  const table = useMemo(() => volumeTable(), []);
  const body = useMemo(() => createLiquidMaterial(sim.uniforms, false), [sim]);
  const cap = useMemo(() => createLiquidMaterial(sim.uniforms, true), [sim]);
  useEffect(
    () => () => {
      geometry.dispose();
      body.dispose();
      cap.dispose();
    },
    [geometry, body, cap],
  );

  useEffect(() => {
    sim.setBackdrop(backdrop);
    rig.wake();
  }, [sim, backdrop, rig]);

  const mix = segments.map((segment) => `${segment.color}/${segment.share}`).join(",");
  const addedColor = segments.find((segment) => segment.id === added)?.color ?? null;
  useEffect(() => {
    const parts = mix ? mix.split(",").map((part) => ({ color: part.split("/")[0], share: Number(part.split("/")[1]) })) : [];
    sim.setTarget({ level: liquidLevel(table, fill), density: blendDensity(parts), added: addedColor }, reducedMotion);
    rig.wake();
  }, [sim, table, fill, mix, addedColor, reducedMotion, rig]);

  const attach = useCallback((group: THREE.Group | null) => conductor.attach("liquid", group), [conductor]);
  return (
    <group ref={attach}>
      {/* The surface first, then the body over it. */}
      <mesh geometry={geometry} material={cap} renderOrder={1} />
      <mesh geometry={geometry} material={body} renderOrder={2} />
    </group>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Atomizer                                                                                   */
/* ------------------------------------------------------------------------------------------ */

const round = (cx: number, cy: number, radius: number, from: number, to: number, steps: number): ProfilePoint[] =>
  Array.from({ length: steps + 1 }, (_, index) => {
    const angle = from + ((to - from) * index) / steps;
    return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)] as const;
  });

/** Crimped ferrule: gathered in under the glass lip, straight-sided, rolled over the top. */
function collarProfile(): ProfilePoint[] {
  const r = COLLAR_RADIUS;
  const edge = 0.022;
  return [
    [BOTTLE.neckRadius + 0.006, COLLAR_BOTTOM + 0.012],
    [BOTTLE.neckRadius + 0.016, COLLAR_BOTTOM],
    // The crimp: a fold pressed in below a fine bead.
    [r - 0.03, COLLAR_BOTTOM + 0.002],
    ...round(r - 0.012, COLLAR_BOTTOM + 0.014, 0.012, -Math.PI / 2, Math.PI / 2, 8),
    [r - 0.012, COLLAR_BOTTOM + 0.032],
    ...round(r - 0.006, COLLAR_BOTTOM + 0.044, 0.006, -Math.PI / 2, 0, 4),
    [r, COLLAR_TOP - edge],
    ...round(r - edge, COLLAR_TOP - edge, edge, 0, Math.PI / 2, 10).slice(1),
    // A flat top with a small step down to the pump's turret.
    [0.17, COLLAR_TOP],
    ...round(0.16, COLLAR_TOP + 0.01, 0.01, -Math.PI / 2, -Math.PI, 4).slice(1),
    [0.15, COLLAR_TOP + 0.022],
    ...round(0.14, COLLAR_TOP + 0.022, 0.01, 0, Math.PI / 2, 5).slice(1),
    [0.052, COLLAR_TOP + 0.032],
  ];
}

/** Side wall of the head, between its two polished bevels. */
function headSide(): ProfilePoint[] {
  return [[ACTUATOR_RADIUS, ACTUATOR_BOTTOM + 0.014], [ACTUATOR_RADIUS, ACTUATOR_TOP - 0.02]];
}

/** The underside, and the bevel round the bottom edge. */
function headFoot(): ProfilePoint[] {
  const r = ACTUATOR_RADIUS;
  return [
    [0.05, ACTUATOR_BOTTOM + 0.012],
    [r - 0.03, ACTUATOR_BOTTOM + 0.012],
    [r - 0.024, ACTUATOR_BOTTOM],
    ...round(r - 0.012, ACTUATOR_BOTTOM + 0.012, 0.012, -Math.PI / 2, 0, 6),
    [r, ACTUATOR_BOTTOM + 0.014],
  ];
}

/** Micro-bevelled top edge, falling into a shallow dish shaped for a fingertip. */
function headTop(): ProfilePoint[] {
  const r = ACTUATOR_RADIUS;
  const dish = 0.022;
  const points: ProfilePoint[] = [[r, ACTUATOR_TOP - 0.02], ...round(r - 0.016, ACTUATOR_TOP - 0.016, 0.016, 0, Math.PI / 2, 8)];
  const inner = r - 0.026;
  for (let index = 0; index <= 16; index += 1) {
    const t = index / 16;
    points.push([inner * (1 - t), ACTUATOR_TOP - dish * Math.sin((t * Math.PI) / 2) ** 1.4]);
  }
  return points;
}

/** The nozzle insert: a small turned bezel with a bore going back into the dark. */
function nozzleProfile(): ProfilePoint[] {
  return [
    [0.037, -0.012],
    [0.037, 0.004],
    ...round(0.033, 0.004, 0.004, 0, Math.PI / 2, 4).slice(1),
    [0.026, 0.008],
    // Dished in toward the bore.
    [0.013, -0.001],
    [0.0095, -0.004],
    [0.0095, -0.012],
  ];
}

function Atomizer({ conductor }: { conductor: Conductor }) {
  const studio = useCanvasTexture(1024, 512, paintSilver, true, THREE.EquirectangularReflectionMapping);
  const shapes = useMemo(
    () => ({ collar: lathe(collarProfile()), side: lathe(headSide(), 128), foot: lathe(headFoot(), 128), top: lathe(headTop(), 128), nozzle: lathe(nozzleProfile(), 48) }),
    [],
  );
  useEffect(() => () => Object.values(shapes).forEach((shape) => shape.dispose()), [shapes]);
  const attachHead = useCallback((group: THREE.Group | null) => conductor.attach("actuator", group), [conductor]);
  const attachNozzle = useCallback((object: THREE.Object3D | null) => conductor.attach("nozzle", object), [conductor]);

  // Polished edges catch crisp lines of light; brushed faces spread it across them.
  const polished = { color: "#eceae6", metalness: 1, roughness: 0.14, envMap: studio, envMapIntensity: 1.5 } as const;
  const brushed = { color: "#dcdad6", metalness: 1, roughness: 0.26, envMap: studio, envMapIntensity: 1.25 } as const;
  const sleeveTop = COLLAR_TOP + 0.05;

  return (
    <group>
      <mesh geometry={shapes.collar}>
        <meshPhysicalMaterial {...brushed} roughness={0.27} side={THREE.DoubleSide} />
      </mesh>
      {/* The gasket the collar is crimped down on. */}
      <mesh position={[0, BOTTLE.lipTop + 0.009, 0]}>
        <cylinderGeometry args={[BOTTLE.lipRadius - 0.02, BOTTLE.lipRadius - 0.02, 0.018, 64]} />
        <meshStandardMaterial color="#1b1a19" roughness={0.8} />
      </mesh>
      {/* The stem telescopes: a fixed sleeve in the turret, and a finer rod that moves in it. */}
      <mesh position={[0, sleeveTop - 0.03, 0]}>
        <cylinderGeometry args={[0.05, 0.05, 0.06, 40]} />
        <meshPhysicalMaterial {...polished} roughness={0.2} />
      </mesh>
      <group ref={attachHead}>
        <mesh position={[0, ACTUATOR_BOTTOM - 0.05, 0]}>
          <cylinderGeometry args={[0.034, 0.034, 0.16, 32]} />
          <meshPhysicalMaterial {...polished} />
        </mesh>
        <mesh geometry={shapes.side}>
          <meshPhysicalMaterial {...brushed} />
        </mesh>
        <mesh geometry={shapes.foot}>
          <meshPhysicalMaterial {...polished} side={THREE.DoubleSide} />
        </mesh>
        <mesh geometry={shapes.top}>
          <meshPhysicalMaterial {...polished} roughness={0.2} />
        </mesh>
        <group rotation={[0, NOZZLE_TURN, 0]}>
          <group position={[0, NOZZLE_Y, ACTUATOR_RADIUS]}>
            <mesh geometry={shapes.nozzle} rotation={[Math.PI / 2, 0, 0]}>
              <meshPhysicalMaterial {...polished} color="#8e9095" roughness={0.3} side={THREE.DoubleSide} />
            </mesh>
            {/* The opening itself: nothing comes back out of it. */}
            <mesh position={[0, 0, -0.0035]}>
              <circleGeometry args={[0.0105, 24]} />
              <meshBasicMaterial color="#020202" />
            </mesh>
            <object3D ref={attachNozzle} position={[0, 0, 0.006]} />
          </group>
        </group>
      </group>
    </group>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* The set: a lit sweep behind, and a surface that holds the bottle's shadow and light.        */
/* ------------------------------------------------------------------------------------------ */

/**
 * What the glass and liquid see behind them: a backlit panel fading into a dark sweep, with the
 * lit surface below. The page keeps its own background; this only appears through the bottle.
 */
function paintBackdrop(ctx: CanvasRenderingContext2D) {
  const { width: w, height: h } = ctx.canvas;
  const sweep = ctx.createLinearGradient(0, 0, 0, h);
  sweep.addColorStop(0, "#171411");
  sweep.addColorStop(0.55, "#2a2520");
  sweep.addColorStop(0.72, "#3a332c");
  sweep.addColorStop(1, "#1c1815");
  ctx.fillStyle = sweep;
  ctx.fillRect(0, 0, w, h);
  // Strongest behind the middle of the bottle, so the edges of the glass draw themselves dark.
  const panel = ctx.createRadialGradient(w * 0.42, h * 0.52, 0, w * 0.42, h * 0.52, w * 0.52);
  panel.addColorStop(0, "rgba(158,148,135,0.95)");
  panel.addColorStop(0.4, "rgba(130,120,107,0.8)");
  panel.addColorStop(0.75, "rgba(66,58,50,0.4)");
  panel.addColorStop(1, "rgba(40,35,30,0)");
  ctx.fillStyle = panel;
  ctx.fillRect(0, 0, w, h);
}

/**
 * What the metal reflects: a studio wrapped round it, painted to roll light over a cylinder.
 * Its own surroundings, because the ones that keep the glass clear are nearly all dark, and
 * silver is only ever as bright as what it mirrors.
 */
function paintSilver(ctx: CanvasRenderingContext2D) {
  const { width: w, height: h } = ctx.canvas;
  // Left to right the canvas runs once round the bottle; 0.75 is straight at the viewer.
  const round = ctx.createLinearGradient(0, 0, w, 0);
  const stops: [number, string][] = [
    [0, "#8d8c8a"], [0.08, "#5a5958"], [0.2, "#d9d8d6"], [0.3, "#8a8988"], [0.4, "#3b3a39"], [0.5, "#5e5d5c"],
    [0.58, "#c9c8c6"], [0.64, "#a9a8a6"], [0.75, "#7f7e7c"], [0.83, "#b9b8b6"], [0.89, "#ffffff"], [0.94, "#f4f3f1"], [1, "#8d8c8a"],
  ];
  for (const [at, color] of stops) round.addColorStop(at, color);
  ctx.fillStyle = round;
  ctx.fillRect(0, 0, w, h);
  // Bright overhead, darker toward the floor.
  const fall = ctx.createLinearGradient(0, 0, 0, h);
  fall.addColorStop(0, "rgba(255,255,255,0.95)");
  fall.addColorStop(0.3, "rgba(255,255,255,0.35)");
  fall.addColorStop(0.46, "rgba(255,255,255,0)");
  fall.addColorStop(0.56, "rgba(20,18,16,0.12)");
  fall.addColorStop(1, "rgba(20,18,16,0.85)");
  ctx.fillStyle = fall;
  ctx.fillRect(0, 0, w, h);
}

/** A softbox: evenly lit inside, feathered at its long edges so its reflection rolls off the glass. */
function paintSoftbox(ctx: CanvasRenderingContext2D) {
  const { width: w, height: h } = ctx.canvas;
  const across = ctx.createLinearGradient(0, 0, w, 0);
  for (const [at, level] of [[0, 0], [0.18, 0.45], [0.42, 1], [0.6, 1], [0.84, 0.4], [1, 0]] as const) across.addColorStop(at, `rgba(255,255,255,${level})`);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = across;
  ctx.fillRect(0, 0, w, h);
  const along = ctx.createLinearGradient(0, 0, 0, h);
  for (const [at, level] of [[0, 1], [0.16, 0.1], [0.4, 0], [0.75, 0.25], [1, 1]] as const) along.addColorStop(at, `rgba(0,0,0,${level})`);
  ctx.fillStyle = along;
  ctx.fillRect(0, 0, w, h);
}

/**
 * A local studio environment: no network fetch, works offline and under a strict CSP. Long
 * feathered softboxes draw the round glass, with dark between them to give it an edge.
 */
function Studio() {
  const softbox = useCanvasTexture(256, 512, paintSoftbox);
  return (
    <Environment resolution={512} frames={1}>
      <Lightformer form="rect" intensity={1.5} position={[0, 5, 0]} scale={[5, 5, 1]} map={softbox ?? undefined} />
      <Lightformer form="rect" intensity={7} position={[-3.6, 0.7, 1.6]} scale={[1.9, 7.4, 1]} map={softbox ?? undefined} />
      <Lightformer form="rect" intensity={3.6} position={[3.6, 0.5, 0.6]} scale={[1.1, 7.4, 1]} map={softbox ?? undefined} />
      <Lightformer form="rect" intensity={1.6} position={[0, 1, -5]} scale={[6, 3.4, 1]} color="#fff3e3" />
      <Lightformer form="rect" intensity={0.4} position={[0, -3, 3]} scale={[8, 2, 1]} />
    </Environment>
  );
}

const paintGlow = falloff([[0, 0.62], [0.35, 0.36], [1, 0]]);
const paintSurface = falloff([[0, 0.55], [0.3, 0.34], [1, 0]]);
// Glass lets light into the middle of its own shadow; it is darkest where the foot touches.
const paintShadow = falloff([[0, 0.5], [0.26, 0.6], [0.37, 0.92], [0.45, 0.72], [0.6, 0.34], [1, 0]]);
const paintPool = falloff([[0, 0.9], [0.25, 0.55], [1, 0]]);

function Stage({ segments, fill, conductor }: { segments: BottleSegment[]; fill: number; conductor: Conductor }) {
  const glow = useCanvasTexture(256, 256, paintGlow, false);
  const surface = useCanvasTexture(256, 256, paintSurface, false);
  const shadow = useCanvasTexture(256, 256, paintShadow, false);
  const pool = useCanvasTexture(128, 128, paintPool, false);
  const tint = useMemo(() => {
    // White light after one trip through the liquid: what it throws onto the surface.
    const through = new THREE.Color(...throughDepth(blendDensity(segments), 0.55));
    return { pool: through, glow: new THREE.Color("#5b5046").lerp(through.clone().multiplyScalar(0.3), 0.3) };
  }, [segments]);
  const attach = useCallback((group: THREE.Group | null) => conductor.attach("ground", group), [conductor]);
  if (!glow || !surface || !shadow || !pool) return null;
  return (
    <group>
      <mesh position={[0, 0.05, -2.6]} renderOrder={-6}>
        <planeGeometry args={[4.4, 4.6]} />
        <meshBasicMaterial dithering map={glow} color={tint.glow} transparent opacity={1} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh position={[0, FLOOR_Y - 0.004, -0.3]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={-5}>
        <planeGeometry args={[4.3, 5]} />
        <meshBasicMaterial dithering map={surface} color="#6d6156" transparent depthWrite={false} toneMapped={false} />
      </mesh>
      {/* These follow the bottle as it is carried along the surface. */}
      <group ref={attach}>
        <mesh position={[0, FLOOR_Y - 0.002, 0.04]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={-4}>
          <planeGeometry args={[2.7, 2.5]} />
          <meshBasicMaterial dithering map={shadow} color="#080605" transparent opacity={0.92} depthWrite={false} toneMapped={false} />
        </mesh>
        {/* Light gathered in the heavy base, coloured by the liquid over it. */}
        <mesh position={[0, FLOOR_Y + 0.004, -0.06]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={-3}>
          <planeGeometry args={[1.25, 1.2]} />
          <meshBasicMaterial dithering map={pool} color={tint.pool} transparent opacity={0.12 + 0.3 * fill} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
        </mesh>
        <mesh position={[-0.12, FLOOR_Y, 0.86]} rotation={[-Math.PI / 2, 0, 0.12]} renderOrder={-3}>
          <planeGeometry args={[1.5, 1.25]} />
          <meshBasicMaterial dithering map={pool} color={tint.pool} transparent opacity={0.3 * Math.min(1, fill * 1.3)} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
        </mesh>
      </group>
    </group>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Bottle                                                                                     */
/* ------------------------------------------------------------------------------------------ */

/** Behind the empty glass is the room itself, so clear glass stays clear. */
const ROOM = new THREE.Color("#1a1715");

function Bottle({
  segments,
  fill,
  name,
  added,
  fonts,
  conductor,
  quality,
  reducedMotion,
}: {
  segments: BottleSegment[];
  fill: number;
  name: string | null;
  added: string | null;
  fonts: LabelFonts;
  conductor: Conductor;
  quality: Quality;
  reducedMotion: boolean;
}) {
  const glass = useMemo(() => lathe(glassProfile()), []);
  useEffect(() => () => glass.dispose(), [glass]);
  const backdrop = useCanvasTexture(512, 512, paintBackdrop);
  // The camera stands to one side, so the label faces it: centred on the bottle as it is seen.
  const { aside, distance } = viewpoint(useThree((state) => state.size));
  const turn = Math.atan2(aside, distance);
  useLayoutEffect(() => {
    conductor.liquid.setLabelTurn(turn);
  }, [conductor, turn]);
  const attachTilt = useCallback((group: THREE.Group | null) => conductor.attach("tilt", group), [conductor]);
  const attachSpin = useCallback((group: THREE.Group | null) => conductor.attach("spin", group), [conductor]);

  return (
    // Pivot at the base, so tilting rocks the bottle on its heel.
    <group ref={attachTilt} position={[0, FLOOR_Y, 0]}>
      <group ref={attachSpin} position={[0, -BOTTLE.base, 0]}>
        <mesh geometry={glass}>
          <MeshTransmissionMaterial
            transmission={1}
            thickness={0.26}
            roughness={0}
            ior={1.5}
            chromaticAberration={0.012}
            anisotropicBlur={0.02}
            distortion={0}
            samples={quality.samples}
            resolution={quality.resolution}
            // One refraction pass: a back-face pass reads as a milky floor through the heavy base.
            backside={false}
            clearcoat={0}
            envMapIntensity={1}
            // Faintly sea-green, as thick glass is: clear face-on, greener where it is deepest.
            color="#f6fbf9"
            attenuationColor="#b9dcd2"
            attenuationDistance={3.2}
            background={ROOM}
          />
        </mesh>
        <group name="inside">
          <Liquid segments={segments} fill={fill} added={added} conductor={conductor} reducedMotion={reducedMotion} backdrop={backdrop} />
          <PumpBody />
          <LabelBack turn={turn} />
        </group>
        <Label name={name} fonts={fonts} turn={turn} />
        <Atomizer conductor={conductor} />
      </group>
    </group>
  );
}

/** The parts of the pump inside the bottle. */
function PumpBody() {
  const pumpBottom = BOTTLE.neckBase - 0.06;
  return (
    <group>
      {/* The pump body inside the neck, seen through the glass. */}
      <mesh position={[0, (BOTTLE.lipTop + pumpBottom) / 2, 0]}>
        <cylinderGeometry args={[0.085, 0.062, BOTTLE.lipTop - pumpBottom, 40]} />
        <meshPhysicalMaterial color="#d9d7d2" roughness={0.4} transparent opacity={0.72} />
      </mesh>
      {/* Dip tube, from the pump down to the floor. */}
      <mesh position={[0, (BOTTLE.floor + 0.02 + pumpBottom) / 2, 0]}>
        <cylinderGeometry args={[DIP_TUBE_RADIUS, DIP_TUBE_RADIUS, pumpBottom - BOTTLE.floor - 0.02, 20, 1, true]} />
        <meshPhysicalMaterial color="#e9e6df" roughness={0.15} transparent opacity={0.3} depthWrite={false} />
      </mesh>
    </group>
  );
}

function Mist({ conductor, tint }: { conductor: Conductor; tint: string }) {
  const { mist } = conductor;
  const { size, viewport } = useThree();
  useEffect(() => mist.setTint(tint), [mist, tint]);
  useEffect(() => mist.setViewport(size.height, viewport.dpr, VIEW.fov), [mist, size.height, viewport.dpr]);
  return <points geometry={mist.geometry} material={mist.material} frustumCulled={false} renderOrder={10} />;
}

/** Where the camera stands for a canvas of this shape: how far aside and how far back. */
function viewpoint({ width, height }: { width: number; height: number }) {
  const aspect = width / Math.max(1, height);
  const half = Math.tan(THREE.MathUtils.degToRad(VIEW.fov) / 2);
  // The bottle stands a little left, leaving the right for the mist. A phone's stage gives it
  // more, because the spray button shares that side.
  const aside = width < 700 ? Math.min(VIEW.narrowAside, 0.42 * aspect) : VIEW.aside;
  return { aside, distance: Math.max(VIEW.height, VIEW.width / aspect) / (2 * half) };
}

/** Frames the bottle, its shadow and the mist's path in whatever shape the page gives the canvas. */
function Framing() {
  const camera = useThree((state) => state.camera) as THREE.PerspectiveCamera;
  const size = useThree((state) => state.size);
  const invalidate = useThree((state) => state.invalidate);
  useLayoutEffect(() => {
    const { aside, distance } = viewpoint(size);
    camera.position.set(aside, VIEW.lift, distance);
    camera.lookAt(aside, -0.03, 0);
    camera.updateMatrixWorld();
    invalidate();
  }, [camera, size, invalidate]);
  return null;
}

/** Runs the simulation before anything is drawn, and stops asking for frames once it is still. */
function Loop({
  conductor,
  target,
  reducedMotion,
  onSlow,
}: {
  conductor: Conductor;
  target: RefObject<HTMLDivElement | null>;
  reducedMotion: boolean;
  onSlow: () => void;
}) {
  const invalidate = useThree((state) => state.invalidate);
  const scene = useThree((state) => state.scene);
  const [watch] = useState(() => new FrameWatch());
  const placed = useRef("");
  const scratch = useMemo(() => new THREE.Vector3(), []);
  useEffect(() => {
    const { rig, spray } = conductor;
    rig.attach(invalidate);
    const stop = spray.onWake(() => rig.wake());
    rig.wake();
    return () => {
      stop();
      rig.attach(null);
    };
  }, [conductor, invalidate]);

  // Before the glass draws what is behind it (priority 0), so nothing refracts a frame late.
  useFrame((state, delta) => {
    // What is inside the bottle is only ever seen through its glass. The glass draws it into its
    // own picture (priority 0); drawing it again behind the glass would be wasted work.
    const inside = scene.getObjectByName("inside");
    if (inside) inside.visible = true;
    if (conductor.step(delta, reducedMotion) && watch.frame(delta)) onSlow();
    // The pump's touch target follows it, at a comfortable size however small it is drawn.
    const head = conductor.parts.actuator;
    if (!head || !target.current) return;
    head.updateWorldMatrix(true, false);
    const at = scratch.set(0, (ACTUATOR_BOTTOM + ACTUATOR_TOP) / 2, 0).applyMatrix4(head.matrixWorld);
    const distance = at.distanceTo(state.camera.position);
    at.project(state.camera);
    const unit = state.size.height / (2 * Math.tan(THREE.MathUtils.degToRad(VIEW.fov) / 2) * distance);
    const width = Math.max(48, unit * ACTUATOR_RADIUS * 2.7);
    const height = Math.max(48, unit * 0.3);
    const x = ((at.x + 1) / 2) * state.size.width - width / 2;
    // Grown upward, away from the glass, so it never takes a drag meant for the bottle.
    const y = ((1 - at.y) / 2) * state.size.height + unit * 0.13 - height;
    const next = `${x.toFixed(1)}|${y.toFixed(1)}|${width.toFixed(1)}|${height.toFixed(1)}`;
    if (next === placed.current) return;
    placed.current = next;
    Object.assign(target.current.style, { transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`, width: `${width.toFixed(1)}px`, height: `${height.toFixed(1)}px` });
  }, -2);

  useFrame(() => {
    const label = scene.getObjectByName("label");
    if (label) label.visible = true;
    const inside = scene.getObjectByName("inside");
    if (inside) inside.visible = false;
    if (conductor.finish()) invalidate();
  });
  return null;
}

/**
 * Prepares every shader before the first frame. The browser compiles them side by side in the
 * background, so opening the studio never freezes the page while the bottle gets ready.
 */
function Warmup({ onReady }: { onReady: () => void }) {
  const get = useThree((state) => state.get);
  useEffect(() => {
    const { gl, scene, camera } = get();
    const inside = scene.getObjectByName("inside");
    const target = new THREE.WebGLRenderTarget(1, 1);
    // Once as drawn into the glass's own picture, and once as drawn on screen.
    gl.setRenderTarget(target);
    gl.compile(scene, camera);
    gl.setRenderTarget(null);
    const parent = inside?.parent;
    if (inside && parent) parent.remove(inside);
    gl.compile(scene, camera);
    if (inside && parent) parent.add(inside);
    target.dispose();
    let timer: ReturnType<typeof setTimeout>;
    const deadline = performance.now() + 8000;
    const check = () => {
      const programs = (gl.info.programs ?? []) as unknown as { isReady(): boolean }[];
      if (performance.now() > deadline || programs.every((program) => program.isReady())) onReady();
      else timer = setTimeout(check, 16);
    };
    check();
    return () => clearTimeout(timer);
  }, [get, onReady]);
  return null;
}

export default function CologneScene({
  layers,
  colorOf,
  fill,
  name,
  added,
  spray,
  reducedMotion,
  fonts,
  onLost,
}: {
  layers: readonly BottleLayer[];
  colorOf: (accord: AccordKey) => string;
  fill: number;
  name: string | null;
  added: string | null;
  spray: SprayController;
  reducedMotion: boolean;
  fonts: LabelFonts;
  /** The GPU dropped the canvas: show the drawing instead. */
  onLost: () => void;
}) {
  const segments = bottleSegments(layers, colorOf);
  const [level, setLevel] = useState(() =>
    startingQuality({
      cores: navigator.hardwareConcurrency,
      memory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
      coarse: window.matchMedia?.("(pointer: coarse)").matches ?? false,
    }),
  );
  const quality = QUALITY[level];
  const [conductor] = useState(() => new Conductor(new BottleRig(), spray, new LiquidSim(quality.simple), new MistDriver()));
  useEffect(() => () => conductor.dispose(), [conductor]);
  useEffect(() => conductor.setMistShare(quality.mist), [conductor, quality.mist]);
  const onSlow = useCallback(() => setLevel((current) => Math.min(current + 1, QUALITY.length - 1)), []);
  const [ready, setReady] = useState(false);
  const onReady = useCallback(() => {
    setReady(true);
    conductor.rig.wake();
  }, [conductor]);
  const [dragging, setDragging] = useState(false);
  const target = useRef<HTMLDivElement>(null);
  const pump = usePumpPointer(spray);
  const { rig } = conductor;

  // Letting go of the window lets go of the bottle.
  useEffect(() => {
    const drop = () => {
      rig.release();
      setDragging(false);
    };
    window.addEventListener("blur", drop);
    return () => window.removeEventListener("blur", drop);
  }, [rig]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (reducedMotion || !event.isPrimary || event.button > 0) return;
    if (!rig.pointerDown(event.pointerId, event.clientX, event.clientY, event.timeStamp)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    rig.pointerUp(event.pointerId);
    if (!rig.dragging) setDragging(false);
  };

  return (
    <div
      data-bottle={ready ? "ready" : "loading"}
      style={{ position: "relative", width: "100%", height: "100%", cursor: reducedMotion ? "default" : dragging ? "grabbing" : "grab" }}
      onPointerDown={onPointerDown}
      onPointerMove={(event) => rig.pointerMove(event.pointerId, event.clientX, event.clientY, event.timeStamp, event.pointerType === "mouse")}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onLostPointerCapture={onPointerUp}
    >
      <Canvas
        dpr={[1, quality.dpr]}
        frameloop={ready ? "demand" : "never"}
        style={{ opacity: ready ? 1 : 0, transition: reducedMotion ? undefined : "opacity 320ms ease-out" }}
        camera={{ position: [VIEW.aside, VIEW.lift, 7.2], fov: VIEW.fov }}
        gl={{ antialias: true, alpha: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.05, powerPreference: "high-performance" }}
        onCreated={({ gl }) => gl.domElement.addEventListener("webglcontextlost", onLost, { once: true })}
      >
        <Framing />
        <ambientLight intensity={0.2} />
        <spotLight position={[3.5, 6, 5]} angle={0.35} penumbra={0.9} intensity={46} color="#fff6ea" />
        <spotLight position={[-4, 3, -4]} angle={0.5} penumbra={1} intensity={34} color="#e8f0ff" />
        <Studio />
        <Stage segments={segments} fill={fill} conductor={conductor} />
        <Bottle segments={segments} fill={fill} name={name} added={added} fonts={fonts} conductor={conductor} quality={quality} reducedMotion={reducedMotion} />
        <Mist conductor={conductor} tint={segments[segments.length - 1]?.color ?? "#ffffff"} />
        <Loop conductor={conductor} target={target} reducedMotion={reducedMotion} onSlow={onSlow} />
        <Warmup onReady={onReady} />
      </Canvas>
      {/* The pump itself. An empty bottle has none to press, so drags pass through. */}
      <div
        ref={target}
        data-testid="pump"
        style={{ position: "absolute", top: 0, left: 0, cursor: "pointer", touchAction: "none", userSelect: "none", WebkitTouchCallout: "none", pointerEvents: fill > 0 ? "auto" : "none" }}
        {...pump}
      />
    </div>
  );
}
