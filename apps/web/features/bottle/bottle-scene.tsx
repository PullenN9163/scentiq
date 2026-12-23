"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Environment, Lightformer } from "@react-three/drei";
import * as THREE from "three";

import { FrameWatch, QUALITY, startingQuality } from "@/features/blend/quality";

import { drawArt, type ArtFonts } from "./art";
import { creased } from "./creased";
import { boundsOf, distanceFor, FOV, RISE } from "./framing";
import { pieces, seeThrough, type Piece } from "./solid";
import type { BottleSpec, Paint } from "./spec";
import type { Turntable } from "./turn";

/** Pictures of a matched bottle's print. Generated bottles are lettered here instead. */
export type Print = { ink: string; foil: string | null } | null;

/** Every bottle is drawn this tall, so one set of lights suits them all. */
const TALL = 2.4;

/* ------------------------------------------------------------------------------------------ */
/* Finishes                                                                                   */
/* ------------------------------------------------------------------------------------------ */

const LOOKS: Record<Exclude<Paint["finish"], never>, THREE.MeshPhysicalMaterialParameters> = {
  metal: { metalness: 1, roughness: 0.16, envMapIntensity: 1.35 },
  satin: { metalness: 1, roughness: 0.36, envMapIntensity: 1.3 },
  lacquer: { roughness: 0.16, clearcoat: 0.35, clearcoatRoughness: 0.04 },
  glass: { roughness: 0.06 },
  frost: { roughness: 0.45 },
  plastic: { roughness: 0.4 },
  sparkle: { metalness: 0.45, roughness: 0.38, clearcoat: 0.6, clearcoatRoughness: 0.1 },
  wood: { roughness: 0.5 },
  stone: { roughness: 0.65 },
  fabric: { roughness: 0.92, sheen: 0.4 },
};

const CLEAR = new THREE.Color(0.985, 0.992, 0.99);

/** What one crossing of tinted glass does to white light. A hollow body is crossed twice. */
function tintOf(color: string, depth: number, hollow: boolean): THREE.Color {
  const tint = CLEAR.clone().lerp(new THREE.Color(color), depth);
  return hollow ? tint.setRGB(Math.sqrt(tint.r), Math.sqrt(tint.g), Math.sqrt(tint.b)) : tint;
}

/** Dark lines where glass turns away from the eye. They are what makes clear glass visible. */
function edgeMaterial(strength: number, back: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { strength: { value: strength } },
    transparent: true,
    depthWrite: false,
    side: back ? THREE.BackSide : THREE.FrontSide,
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vView;
      void main() {
        vec4 at = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalMatrix * normal;
        vView = -at.xyz;
        gl_Position = projectionMatrix * at;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float strength;
      varying vec3 vNormalView;
      varying vec3 vView;
      void main() {
        float facing = abs(dot(normalize(vNormalView), normalize(vView)));
        gl_FragColor = vec4(0.045, 0.05, 0.055, strength * pow(1.0 - facing, 2.2));
      }
    `,
  });
}

/**
 * Perfume, lit from behind. It is drawn as a solid so the glass in front can refract it: white
 * light dimmed by as much liquid as it has crossed, fading toward the sides like the studio's
 * backdrop, with the dip tube as a faint line down the middle.
 */
function liquidMaterial(color: string, tube: number): THREE.ShaderMaterial {
  const tint = new THREE.Color(color);
  return new THREE.ShaderMaterial({
    uniforms: { loss: { value: new THREE.Vector3(...tint.toArray().map((channel) => -Math.log(Math.max(channel, 0.004)))) }, tube: { value: tube } },
    vertexShader: /* glsl */ `
      varying vec3 vNormalView;
      varying vec3 vView;
      varying float vAside;
      varying float vUp;
      void main() {
        vec4 at = modelViewMatrix * vec4(position, 1.0);
        vNormalView = normalMatrix * normal;
        vView = -at.xyz;
        vAside = at.x - modelViewMatrix[3].x;
        vUp = normal.y;
        gl_Position = projectionMatrix * at;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 loss;
      uniform float tube;
      varying vec3 vNormalView;
      varying vec3 vView;
      varying float vAside;
      varying float vUp;
      void main() {
        float facing = abs(dot(normalize(vNormalView), normalize(vView)));
        vec3 light = exp(-loss * mix(0.72, 1.0, smoothstep(0.0, 0.55, facing)));
        light *= mix(0.62, 1.0, smoothstep(0.02, 0.5, facing));
        light *= 1.0 - 0.16 * smoothstep(0.25, 1.1, abs(vAside));
        // The surface of the liquid catches the light from above.
        light = mix(light, light * 0.7 + 0.22, smoothstep(0.8, 1.0, vUp));
        float line = smoothstep(tube * 1.5, tube * 1.05, abs(vAside)) * (0.55 + 0.45 * smoothstep(tube * 0.5, tube, abs(vAside)));
        light *= 1.0 - 0.26 * line * step(vUp, 0.8);
        gl_FragColor = vec4(light, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

type Finished = { geometry: THREE.BufferGeometry; layers: { material: THREE.Material; order: number }[] };

/** Fades the finish from the bottom of the piece to its top, as the stills do. */
function fade(geometry: THREE.BufferGeometry, top: THREE.Color, bottom: THREE.Color): void {
  const at = geometry.getAttribute("position");
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  const colors = new Float32Array(at.count * 3);
  const color = new THREE.Color();
  for (let index = 0; index < at.count; index += 1) {
    const share = THREE.MathUtils.smoothstep((at.getY(index) - min.y) / (max.y - min.y || 1), 0.06, 0.72);
    color.copy(bottom).lerp(top, share).toArray(colors, index * 3);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
}

function finish(piece: Piece, scale: number, refracts: boolean): Finished {
  const shaded = creased(piece.mesh);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(shaded.positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(shaded.normals, 3));
  if (shaded.uvs) geometry.setAttribute("uv", new THREE.BufferAttribute(shaded.uvs, 2));
  const { paint, role } = piece;
  if (role === "liquid") return { geometry, layers: [{ material: liquidMaterial(paint.color, 1.3 * scale), order: 0 }] };
  if (role === "cavity") return { geometry, layers: [{ material: edgeMaterial(0.5, true), order: 2 }] };
  if (role !== "tube" && seeThrough(paint)) {
    const hollow = role === "body";
    const depth = paint.depth ?? 0;
    const top = tintOf(paint.color, depth, hollow);
    if (paint.to) fade(geometry, top, tintOf(paint.to, depth, hollow));
    const frost = paint.finish === "frost";
    const material = new THREE.MeshPhysicalMaterial({
      color: paint.to ? "#ffffff" : top,
      vertexColors: Boolean(paint.to),
      roughness: frost ? 0.42 : 0.02,
      ior: 1.5,
      envMapIntensity: frost ? 0.7 : 1,
      // Without refraction the glass is a tinted film over what is inside it.
      ...(refracts ? { transmission: 1, thickness: 0.12 } : { transparent: true, opacity: 0.2 + 0.7 * depth + (frost ? 0.4 : 0), depthWrite: false }),
    });
    return { geometry, layers: [{ material: edgeMaterial(0.45, true), order: 1 }, { material, order: 3 }, { material: edgeMaterial(frost ? 0.35 : 0.85, false), order: 4 }] };
  }
  const color = new THREE.Color(paint.color);
  if (paint.to) fade(geometry, color, new THREE.Color(paint.to));
  return { geometry, layers: [{ material: new THREE.MeshPhysicalMaterial({ ...LOOKS[paint.finish], color: paint.to ? "#ffffff" : color, vertexColors: Boolean(paint.to) }), order: 0 }] };
}

/* ------------------------------------------------------------------------------------------ */
/* The bottle                                                                                  */
/* ------------------------------------------------------------------------------------------ */

/** Loads or letters the print. Resolves to null when there is nothing to print or it fails. */
async function printed(spec: BottleSpec, print: Print, fonts: ArtFonts, anisotropy: number): Promise<{ ink: THREE.Texture; foil: THREE.Texture | null } | null> {
  if (!spec.art?.length) return null;
  const ready = (texture: THREE.Texture, color: boolean) => {
    if (color) texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = anisotropy;
    return texture;
  };
  try {
    if (print) {
      const loader = new THREE.TextureLoader();
      const [ink, foil] = await Promise.all([loader.loadAsync(print.ink), print.foil ? loader.loadAsync(print.foil) : null]);
      return { ink: ready(ink, true), foil: foil && ready(foil, false) };
    }
    await Promise.all([fonts.serif, fonts.sans].map((font) => document.fonts?.load(font.replace("{size}", "24px"))));
    const canvas = document.createElement("canvas");
    drawArt(canvas, spec, fonts);
    return { ink: ready(new THREE.CanvasTexture(canvas), true), foil: null };
  } catch {
    return null;
  }
}

function Model({ spec, print, fonts, refracts, table, onReady }: { spec: BottleSpec; print: Print; fonts: ArtFonts; refracts: boolean; table: Turntable; onReady: () => void }) {
  const { gl, camera, invalidate } = useThree();
  const rig = useRef<THREE.Group>(null);
  const parts = useMemo(() => pieces(spec), [spec]);
  const bounds = useMemo(() => boundsOf(parts.map((piece) => piece.mesh)), [parts]);
  const tall = bounds.high[1] - bounds.low[1];
  const scale = TALL / tall;
  const [surface, setSurface] = useState<{ art: Awaited<ReturnType<typeof printed>> } | null>(null);
  const shapes = useMemo(() => parts.filter((piece) => piece.role !== "art").map((piece) => finish(piece, scale, refracts)), [parts, scale, refracts]);
  useEffect(() => () => {
    for (const { geometry, layers } of shapes) {
      geometry.dispose();
      for (const { material } of layers) material.dispose();
    }
  }, [shapes]);

  useEffect(() => {
    let live = true;
    let held: Awaited<ReturnType<typeof printed>> = null;
    void printed(spec, print, fonts, Math.min(8, gl.capabilities.getMaxAnisotropy())).then((art) => {
      held = art;
      if (live) setSurface({ art });
      else [art?.ink, art?.foil].forEach((texture) => texture?.dispose());
    });
    return () => {
      live = false;
      [held?.ink, held?.foil].forEach((texture) => texture?.dispose());
    };
  }, [spec, print, fonts, gl]);

  const sheet = useMemo(() => {
    const mesh = parts.find((piece) => piece.role === "art")?.mesh;
    if (!mesh || !surface?.art) return null;
    const shaded = creased(mesh, 60);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(shaded.positions, 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(shaded.normals, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(shaded.uvs!, 2));
    const { ink, foil } = surface.art;
    const material = new THREE.MeshPhysicalMaterial({ map: ink, metalnessMap: foil, metalness: foil ? 1 : 0, roughness: 0.34, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
    return { geometry, material };
  }, [parts, surface]);
  useEffect(() => () => {
    sheet?.geometry.dispose();
    sheet?.material.dispose();
  }, [sheet]);

  useEffect(() => {
    const distance = distanceFor(bounds) * scale;
    camera.position.set(0, distance * RISE, distance);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    invalidate();
  }, [camera, bounds, scale, invalidate]);

  // Ready once the print is on and a first frame has been drawn with it.
  const drawn = useRef(0);
  useFrame((_, delta) => {
    const moving = table.step(Math.min(delta, 0.05));
    rig.current?.rotation.set(table.lean, table.turn, 0);
    if (surface && drawn.current < 3) {
      drawn.current += 1;
      if (drawn.current === 3) onReady();
    }
    if (moving || drawn.current < 3) invalidate();
  });

  const [x, y] = [(bounds.low[0] + bounds.high[0]) / 2, (bounds.low[1] + bounds.high[1]) / 2];
  return (
    <group ref={rig}>
      <group scale={scale} position={[-x * scale, -y * scale, 0]}>
        {shapes.map(({ geometry, layers }, index) => layers.map(({ material, order }, layer) => <mesh key={`${index}-${layer}`} geometry={geometry} material={material} renderOrder={order} />))}
        {sheet ? <mesh geometry={sheet.geometry} material={sheet.material} renderOrder={6} /> : null}
      </group>
    </group>
  );
}

/**
 * What the glass sees behind it: the plate the bottle stands on, brightest in the middle. It is
 * drawn only into the image the glass refracts; the page keeps its own plate. (Left to itself,
 * three.js fills that image with white wherever the canvas is empty.)
 */
function Backdrop({ color }: { color: string }) {
  const mesh = useRef<THREE.Mesh>(null);
  const material = useMemo(() => new THREE.ShaderMaterial({
    uniforms: { plate: { value: new THREE.Color(color) } },
    vertexShader: "varying vec2 vAt; void main() { vAt = uv - 0.5; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: "uniform vec3 plate; varying vec2 vAt; void main() { gl_FragColor = vec4(plate * mix(1.0, 1.12, smoothstep(0.32, 0.0, length(vAt))), 1.0); }",
  }), [color]);
  useEffect(() => () => material.dispose(), [material]);
  useEffect(() => {
    if (!mesh.current) return;
    mesh.current.onBeforeRender = (renderer) => {
      material.colorWrite = material.depthWrite = renderer.getRenderTarget() !== null;
    };
  }, [material]);
  return (
    <mesh ref={mesh} position={[0, 0, -3]} renderOrder={-10} material={material} frustumCulled={false}>
      <planeGeometry args={[12, 12]} />
    </mesh>
  );
}

/** Long softboxes with dark between them: the same studio the stills are taken in. */
function Studio() {
  return (
    <Environment resolution={256} frames={1}>
      <color attach="background" args={["#3a3a3c"]} />
      <Lightformer form="rect" intensity={2.4} position={[0, 5, 0.6]} scale={[5, 4, 1]} />
      <Lightformer form="rect" intensity={3} position={[-3.6, 0.8, 1.9]} scale={[0.8, 6, 1]} />
      <Lightformer form="rect" intensity={2.2} position={[3.8, 0.6, 1.4]} scale={[0.6, 6, 1]} />
      <Lightformer form="rect" intensity={0.7} position={[-0.6, 0.6, 6]} scale={[5, 5, 1]} color="#dcdcde" />
      <Lightformer form="rect" intensity={1.6} position={[0, 0.6, -5]} scale={[5, 5, 1]} />
      <Lightformer form="rect" intensity={0.05} position={[0, -4, 0]} scale={[9, 9, 1]} />
    </Environment>
  );
}

/** Steps the quality down when frames run slow, and reports a lost graphics context. */
function Watch({ onSlow, onLost }: { onSlow: () => void; onLost: () => void }) {
  const canvas = useThree((state) => state.gl.domElement);
  const [watch] = useState(() => new FrameWatch());
  useEffect(() => {
    const lost = (event: Event) => {
      event.preventDefault();
      onLost();
    };
    canvas.addEventListener("webglcontextlost", lost);
    return () => canvas.removeEventListener("webglcontextlost", lost);
  }, [canvas, onLost]);
  useFrame((_, delta) => {
    if (watch.frame(delta)) onSlow();
  });
  return null;
}

/** Lets the page wake the canvas when a finger or a key moves the bottle. */
function Wake({ onWake }: { onWake: (wake: () => void) => void }) {
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    onWake(() => invalidate());
    return () => onWake(() => {});
  }, [onWake, invalidate]);
  return null;
}

export default function BottleScene({ spec, print, fonts, plate, table, onWake, paused, onReady, onLost }: {
  spec: BottleSpec;
  print: Print;
  fonts: ArtFonts;
  /** The color of the plate behind the bottle, as #rrggbb or rgb(). */
  plate: string;
  table: Turntable;
  /** Given the function that draws a frame when the bottle has been moved. */
  onWake: (wake: () => void) => void;
  /** True while the bottle is off screen. */
  paused: boolean;
  onReady: () => void;
  onLost: () => void;
}) {
  const [level, setLevel] = useState(() => {
    const device = navigator as Navigator & { deviceMemory?: number };
    return startingQuality({ cores: device.hardwareConcurrency, memory: device.deviceMemory, coarse: matchMedia("(pointer: coarse)").matches });
  });
  const quality = QUALITY[level];
  return (
    <Canvas flat frameloop={paused ? "never" : "demand"} dpr={[1, quality.dpr]} gl={{ alpha: true, antialias: true, powerPreference: "low-power" }} camera={{ fov: FOV, near: 1, far: 60 }}>
      <Studio />
      <Backdrop color={plate} />
      <directionalLight position={[-2.6, 2.4, 3]} intensity={1.1} />
      <ambientLight intensity={1.1} />
      <Model spec={spec} print={print} fonts={fonts} refracts={!quality.simple} table={table} onReady={onReady} />
      <Watch onSlow={() => setLevel((before) => Math.min(before + 1, QUALITY.length - 1))} onLost={onLost} />
      <Wake onWake={onWake} />
    </Canvas>
  );
}
