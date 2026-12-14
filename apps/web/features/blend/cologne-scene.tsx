"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { ContactShadows, Environment, Lightformer, MeshTransmissionMaterial } from "@react-three/drei";
import * as THREE from "three";
import type { AccordKey } from "@/lib/accord";
import { bottleSegments, type BottleLayer, type BottleSegment } from "./bottle-model";
import { BOTTLE, glassProfile, liquidLevels, liquidProfile, volumeTable, type ProfilePoint } from "./bottle-geometry";
import { drawLabel, LABEL_HEIGHT, LABEL_WIDTH, PRINT_PALETTE, type LabelFonts, type LabelPalette } from "./cologne-label";
import { BottleRig, LiquidSim, MistDriver, NOZZLE_TURN, PumpSim } from "./cologne-engine";
import { DIP_TUBE_RADIUS, createLiquidMaterial } from "./liquid-material";

const SEGMENTS = 160;
/** Lift so the whole flacon, cap included, is centred on the origin. */
const CENTRE = -0.14;
const NOZZLE_Y = 1.405;
/** The longest frame step the simulation takes, so a stalled tab never jumps. */
const MAX_STEP = 1 / 30;

function lathe(points: readonly ProfilePoint[], segments = SEGMENTS) {
  return new THREE.LatheGeometry(
    points.map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Label: printed on ivory stock, gold-foil frame and wordmark, wrapped around the body.       */
/* ------------------------------------------------------------------------------------------ */

const PAPER_PASS = PRINT_PALETTE;
/** White where the label is gold foil: drives metalness and the emboss. */
const FOIL_PASS: LabelPalette = { background: "#000000", foil: "#ffffff", ink: "#000000", soft: "#000000" };
/** Roughness: matte paper, satin ink, mirror-bright foil. */
const GLOSS_PASS: LabelPalette = { background: "#ffffff", foil: "#4a4a4a", ink: "#e0e0e0", soft: "#e8e8e8" };

function canvasTexture(draw: (ctx: CanvasRenderingContext2D) => void, srgb: boolean, anisotropy: number) {
  const canvas = document.createElement("canvas");
  canvas.width = LABEL_WIDTH;
  canvas.height = LABEL_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  draw(ctx);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.anisotropy = anisotropy;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return texture;
}

function useLabelTextures(names: readonly string[], percent: number | null, fonts: LabelFonts) {
  const gl = useThree((state) => state.gl);
  // Redraw once the page's web fonts have loaded, so the label uses them rather than a fallback.
  const [fontsReady, setFontsReady] = useState(0);
  useEffect(() => {
    let live = true;
    const fontSet = document.fonts;
    if (!fontSet) return;
    void Promise.all([fontSet.load(`500 100px ${fonts.serif}`), fontSet.load(`600 60px ${fonts.sans}`)])
      .catch(() => undefined)
      .then(() => fontSet.ready)
      .then(() => {
        if (live) setFontsReady((count) => count + 1);
      });
    return () => {
      live = false;
    };
  }, [fonts.serif, fonts.sans]);

  const key = names.join("\u0000");
  const textures = useMemo(() => {
    const anisotropy = gl.capabilities.getMaxAnisotropy();
    const content = { names: key ? key.split("\u0000") : [], percent };
    const map = canvasTexture((ctx) => drawLabel(ctx, content, fonts, PAPER_PASS), true, anisotropy);
    const foil = canvasTexture((ctx) => drawLabel(ctx, content, fonts, FOIL_PASS), false, anisotropy);
    const gloss = canvasTexture((ctx) => drawLabel(ctx, content, fonts, GLOSS_PASS), false, anisotropy);
    return map && foil && gloss ? { map, foil, gloss } : null;
    // fontsReady is a deliberate dependency: it redraws with the loaded fonts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, key, percent, fonts.serif, fonts.sans, fontsReady]);

  useEffect(
    () => () => {
      textures?.map.dispose();
      textures?.foil.dispose();
      textures?.gloss.dispose();
    },
    [textures],
  );
  return textures;
}

function Label({ names, percent, fonts }: { names: readonly string[]; percent: number | null; fonts: LabelFonts }) {
  const textures = useLabelTextures(names, percent, fonts);
  const front = useRef<THREE.Mesh>(null);
  // The label is outside the glass, so the glass must not refract it. Hide it while the
  // transmission material renders its buffers (priority -1 runs first), show it for the frame.
  useFrame(() => {
    if (front.current) front.current.visible = false;
  }, -1);

  const radius = BOTTLE.radius + 0.0035;
  const height = 0.92;
  const width = (height * LABEL_WIDTH) / LABEL_HEIGHT;
  const arcLength = width / radius;
  const y = -0.4;
  if (!textures) return null;
  return (
    <group position={[0, y, 0]}>
      <mesh ref={front} name="label-front">
        <cylinderGeometry args={[radius, radius, height, 128, 1, true, -arcLength / 2, arcLength]} />
        <meshPhysicalMaterial
          map={textures.map}
          metalnessMap={textures.foil}
          // Foil is part metal so it keeps its gold in a dark room; varnish and sheen stay low
          // so nothing veils the ink.
          metalness={0.6}
          roughnessMap={textures.gloss}
          roughness={0.62}
          bumpMap={textures.foil}
          bumpScale={1.4}
          clearcoat={0.06}
          clearcoatRoughness={0.5}
          sheen={0.08}
          sheenRoughness={0.8}
          sheenColor="#fff8ee"
          envMapIntensity={0.9}
        />
      </mesh>
      {/* The back of the paper, seen through the glass from behind. */}
      <mesh>
        <cylinderGeometry args={[radius - 0.0008, radius - 0.0008, height, 128, 1, true, -arcLength / 2, arcLength]} />
        <meshStandardMaterial color="#e9e1d2" roughness={0.9} side={THREE.BackSide} />
      </mesh>
    </group>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Liquid                                                                                     */
/* ------------------------------------------------------------------------------------------ */

function Liquid({ segments, fill, rig, reducedMotion }: { segments: BottleSegment[]; fill: number; rig: BottleRig; reducedMotion: boolean }) {
  const [sim] = useState(() => new LiquidSim());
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

  const shareKey = segments.map((segment) => segment.share).join(",");
  const colorKey = segments.map((segment) => segment.color).join(",");
  useEffect(() => {
    const shares = shareKey ? shareKey.split(",").map(Number) : [];
    sim.setTargets(liquidLevels(table, fill, shares), colorKey ? colorKey.split(",") : [], reducedMotion);
    rig.wake();
  }, [sim, table, fill, shareKey, colorKey, reducedMotion, rig]);

  const group = useRef<THREE.Group>(null);
  useFrame((_, delta) => {
    if (group.current && delta > 0) sim.step(Math.min(delta, MAX_STEP), group.current, rig);
  });

  return (
    <group ref={group}>
      {/* The surface first, then the body over it. */}
      <mesh geometry={geometry} material={cap} renderOrder={1} />
      <mesh geometry={geometry} material={body} renderOrder={2} />
    </group>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Atomizer: polished collar, stem and a pump actuator that really presses.                    */
/* ------------------------------------------------------------------------------------------ */

function collarProfile(): ProfilePoint[] {
  return [
    [0.304, 0.968],
    [0.322, 0.966],
    [0.334, 0.976],
    [0.338, 0.992],
    [0.338, 1.1],
    [0.331, 1.108],
    [0.329, 1.122],
    [0.338, 1.13],
    [0.338, 1.2],
    [0.334, 1.222],
    [0.318, 1.234],
    [0.29, 1.238],
    [0.08, 1.238],
  ];
}

function actuatorProfile(): ProfilePoint[] {
  const points: ProfilePoint[] = [
    [0, 1.29],
    [0.235, 1.29],
    [0.252, 1.297],
    [0.26, 1.312],
    [0.262, 1.46],
  ];
  // Rounded top edge into a softly domed finger pad.
  for (let index = 1; index <= 10; index += 1) {
    const a = (index / 10) * (Math.PI / 2);
    points.push([0.212 + 0.05 * Math.cos(a), 1.46 + 0.05 * Math.sin(a)]);
  }
  points.push([0.12, 1.516], [0, 1.52]);
  return points;
}

function Atomizer({ rig, nozzleRef, onHover }: { rig: BottleRig; nozzleRef: RefObject<THREE.Object3D | null>; onHover: (over: boolean) => void }) {
  const actuator = useRef<THREE.Group>(null);
  const [pump] = useState(() => new PumpSim());
  const collar = useMemo(() => lathe(collarProfile(), 128), []);
  const cap = useMemo(() => lathe(actuatorProfile(), 128), []);
  useEffect(
    () => () => {
      collar.dispose();
      cap.dispose();
    },
    [collar, cap],
  );
  useFrame((_, delta) => pump.step(Math.min(delta, MAX_STEP), rig, actuator.current));

  const press = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    rig.pressPump();
  };

  return (
    <group>
      <mesh geometry={collar}>
        <meshPhysicalMaterial color="#e6c98f" metalness={1} roughness={0.14} clearcoat={0.6} clearcoatRoughness={0.08} envMapIntensity={1.3} side={THREE.DoubleSide} />
      </mesh>
      {/* Pump stem */}
      <mesh position={[0, 1.27, 0]}>
        <cylinderGeometry args={[0.052, 0.052, 0.08, 48]} />
        <meshPhysicalMaterial color="#d9d4cc" metalness={1} roughness={0.08} />
      </mesh>
      {/* Turned so the nozzle faces three-quarters right: the plume reads in profile. */}
      <group ref={actuator} rotation={[0, NOZZLE_TURN, 0]}>
        <mesh geometry={cap} onPointerDown={press} onPointerOver={() => onHover(true)} onPointerOut={() => onHover(false)}>
          <meshPhysicalMaterial color="#e9cd94" metalness={1} roughness={0.1} clearcoat={1} clearcoatRoughness={0.05} envMapIntensity={1.4} />
        </mesh>
        {/* Satin finger pad, so the top reads as the place to press. */}
        <mesh position={[0, 1.5205, 0]} rotation={[-Math.PI / 2, 0, 0]} onPointerDown={press}>
          <circleGeometry args={[0.15, 64]} />
          <meshPhysicalMaterial color="#d8bb83" metalness={1} roughness={0.34} envMapIntensity={1.1} />
        </mesh>
        {/* Nozzle insert, with its tiny orifice. */}
        <mesh position={[0, NOZZLE_Y, 0.256]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.046, 0.046, 0.018, 40]} />
          <meshPhysicalMaterial color="#141210" metalness={0.4} roughness={0.25} clearcoat={1} />
        </mesh>
        <mesh position={[0, NOZZLE_Y, 0.2655]}>
          <circleGeometry args={[0.011, 24]} />
          <meshBasicMaterial color="#000000" />
        </mesh>
        <object3D ref={nozzleRef} position={[0, NOZZLE_Y, 0.27]} />
      </group>
      {/* Dip tube, from the pump down to the floor. */}
      <mesh position={[0, (BOTTLE.floor + 0.02 + 1.0) / 2, 0]}>
        <cylinderGeometry args={[DIP_TUBE_RADIUS, DIP_TUBE_RADIUS, 1.0 - BOTTLE.floor - 0.02, 20, 1, true]} />
        <meshPhysicalMaterial color="#f4f1ea" roughness={0.12} clearcoat={1} transparent opacity={0.5} />
      </mesh>
    </group>
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Mist                                                                                       */
/* ------------------------------------------------------------------------------------------ */

function Mist({ rig, nozzleRef, color, reducedMotion }: { rig: BottleRig; nozzleRef: RefObject<THREE.Object3D | null>; color: string; reducedMotion: boolean }) {
  const [driver] = useState(() => new MistDriver());
  useEffect(() => () => driver.dispose(), [driver]);
  useEffect(() => driver.setTint(color), [driver, color]);
  const { size, viewport, camera } = useThree();
  useEffect(() => {
    driver.setViewport(size.height, viewport.dpr, (camera as THREE.PerspectiveCamera).fov ?? 30);
  }, [driver, size.height, viewport.dpr, camera]);
  useFrame((_, delta) => driver.step(Math.min(delta, MAX_STEP), rig, nozzleRef.current, reducedMotion ? 0.35 : 1));
  return <points geometry={driver.geometry} material={driver.material} frustumCulled={false} renderOrder={10} />;
}

/* ------------------------------------------------------------------------------------------ */
/* Bottle                                                                                     */
/* ------------------------------------------------------------------------------------------ */

function useBackdrop() {
  const texture = useMemo(() => {
    // What the glass and liquid "see" behind them: a softly lit studio sweep, as in product
    // photography. It only appears through refraction; the page keeps its own background.
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const glow = ctx.createRadialGradient(256, 230, 10, 256, 256, 360);
    glow.addColorStop(0, "#7a7168");
    glow.addColorStop(0.45, "#3a342f");
    glow.addColorStop(0.85, "#171412");
    glow.addColorStop(1, "#0f0d0b");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 512, 512);
    const backdrop = new THREE.CanvasTexture(canvas);
    backdrop.colorSpace = THREE.SRGBColorSpace;
    return backdrop;
  }, []);
  useEffect(() => () => texture?.dispose(), [texture]);
  return texture;
}

/**
 * Light focused through the liquid onto the table: a soft pool tinted by the blend, thrown a
 * little forward by the key light behind. The heavy base refracts it, which lights the glass
 * from below the way a real flacon glows on a counter.
 */
function Caustic({ segments }: { segments: BottleSegment[] }) {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const pool = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    pool.addColorStop(0, "rgba(255,255,255,1)");
    pool.addColorStop(0.18, "rgba(255,255,255,0.75)");
    pool.addColorStop(0.5, "rgba(255,255,255,0.22)");
    pool.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = pool;
    ctx.fillRect(0, 0, 256, 256);
    return new THREE.CanvasTexture(canvas);
  }, []);
  useEffect(() => () => texture?.dispose(), [texture]);
  const color = useMemo(() => {
    // Weighted by volume: the pool takes on the blend's overall colour, a little brightened.
    const mixed = new THREE.Color(0, 0, 0);
    for (const segment of segments) mixed.add(new THREE.Color(segment.color).multiplyScalar(segment.share));
    return mixed.lerp(new THREE.Color("#fff2dc"), 0.25);
  }, [segments]);
  if (!texture) return null;
  return (
    <mesh position={[0, BOTTLE.base + 0.004, 0.62]} rotation={[-Math.PI / 2, 0, 0]} scale={[0.95, 0.7, 1]} renderOrder={-1}>
      <planeGeometry args={[2.4, 2.4]} />
      <meshBasicMaterial map={texture} color={color} transparent opacity={0.7} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
    </mesh>
  );
}

function Bottle({
  segments,
  fill,
  names,
  percent,
  fonts,
  rig,
  onPumpHover,
  reducedMotion,
}: {
  segments: BottleSegment[];
  fill: number;
  names: readonly string[];
  percent: number | null;
  fonts: LabelFonts;
  rig: BottleRig;
  onPumpHover: (over: boolean) => void;
  reducedMotion: boolean;
}) {
  const glass = useMemo(() => lathe(glassProfile()), []);
  useEffect(() => () => glass.dispose(), [glass]);
  const backdrop = useBackdrop();
  const tilt = useRef<THREE.Group>(null);
  const spin = useRef<THREE.Group>(null);
  const nozzleRef = useRef<THREE.Object3D>(null);
  useFrame((state, delta) => rig.step(Math.min(delta, MAX_STEP), state.clock.elapsedTime, tilt.current, spin.current));

  return (
    <>
      {/* Pivot at the base, so tilting rocks the bottle on its heel. */}
      <group ref={tilt} position={[0, BOTTLE.base + CENTRE, 0]}>
        <group ref={spin} position={[0, -BOTTLE.base, 0]}>
          <mesh geometry={glass}>
            <MeshTransmissionMaterial
              transmission={1}
              thickness={0.32}
              roughness={0}
              ior={1.52}
              chromaticAberration={0.06}
              anisotropicBlur={0.04}
              distortion={0}
              samples={8}
              resolution={1024}
              // One refraction pass: a back-face pass reads as a milky floor through the heavy base.
              backside={false}
              clearcoat={1}
              clearcoatRoughness={0}
              envMapIntensity={1.25}
              color="#fbfdff"
              attenuationColor="#f3fbf8"
              attenuationDistance={4}
              background={backdrop ?? undefined}
            />
          </mesh>
          <Caustic segments={segments} />
          <Liquid segments={segments} fill={fill} rig={rig} reducedMotion={reducedMotion} />
          <Label names={names} percent={percent} fonts={fonts} />
          <Atomizer rig={rig} nozzleRef={nozzleRef} onHover={onPumpHover} />
        </group>
      </group>
      <Mist rig={rig} nozzleRef={nozzleRef} color={segments[segments.length - 1]?.color ?? "#ffffff"} reducedMotion={reducedMotion} />
    </>
  );
}

/**
 * Renders on demand: frames run only while something moves, so an idle bottle costs nothing.
 * Mounted after the bottle, so it runs after the glass has rendered its refraction buffers and
 * can bring the label back for the visible frame.
 */
function FrameDriver({ rig }: { rig: BottleRig }) {
  const invalidate = useThree((state) => state.invalidate);
  const scene = useThree((state) => state.scene);
  useEffect(() => {
    rig.attach(invalidate);
    rig.wake();
  }, [rig, invalidate]);
  useFrame(() => {
    const label = scene.getObjectByName("label-front");
    if (label) label.visible = true;
    if (rig.takeBusy()) invalidate();
  });
  return null;
}

/** Fires the atomizer when the parent's spray key changes (a scent was just added). */
function AutoSpray({ sprayKey, rig, reducedMotion }: { sprayKey: string; rig: BottleRig; reducedMotion: boolean }) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (sprayKey && !reducedMotion) rig.autoSpray();
  }, [sprayKey, reducedMotion, rig]);
  return null;
}

export default function CologneScene({
  layers,
  colorOf,
  fill,
  names,
  percent,
  sprayKey,
  reducedMotion,
  fonts,
}: {
  layers: readonly BottleLayer[];
  colorOf: (accord: AccordKey) => string;
  fill: number;
  names: readonly string[];
  percent: number | null;
  sprayKey: string;
  reducedMotion: boolean;
  fonts: LabelFonts;
}) {
  const segments = bottleSegments(layers, colorOf);
  const [rig] = useState(() => new BottleRig());
  const [cursor, setCursor] = useState<"grab" | "grabbing" | "pointer">("grab");

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    // The pump's own handler runs first; if it claimed this pointer, it presses, not drags.
    if (rig.pointerDown(event.clientX, event.clientY, event.timeStamp)) setCursor("grabbing");
    else navigator.vibrate?.(8);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) =>
    rig.pointerMove(event.clientX, event.clientY, event.timeStamp, event.pointerType === "mouse");
  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    rig.pointerUp();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setCursor("grab");
  };

  return (
    <div
      style={{ width: "100%", height: "100%", cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <Canvas
        dpr={[1, 2]}
        frameloop="demand"
        camera={{ position: [0, 0.35, 7.0], fov: 30 }}
        gl={{ antialias: true, alpha: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.05, powerPreference: "high-performance" }}
        onCreated={({ camera }) => camera.lookAt(0, 0, 0)}
      >
        <ambientLight intensity={0.25} />
        <spotLight position={[3.5, 6, 5]} angle={0.35} penumbra={0.9} intensity={70} color="#fff6ea" />
        <spotLight position={[-4, 3, -4]} angle={0.5} penumbra={1} intensity={40} color="#e8f0ff" />
        {/* A local studio environment: no network fetch, works offline and under strict CSP.
            Tall strip lights give the round glass its long, crisp highlights. */}
        <Environment resolution={512} frames={1}>
          <Lightformer form="rect" intensity={4} position={[0, 5, 0]} rotation-x={Math.PI / 2} scale={[7, 7, 1]} />
          <Lightformer form="rect" intensity={9} position={[-3.2, 0.5, 2.2]} rotation-y={Math.PI / 3} scale={[0.7, 9, 1]} />
          <Lightformer form="rect" intensity={5} position={[3.4, 0.5, 1.6]} rotation-y={-Math.PI / 2.6} scale={[0.45, 9, 1]} />
          <Lightformer form="rect" intensity={2.5} position={[0, 1, -5]} scale={[10, 4, 1]} color="#fff3e3" />
          <Lightformer form="ring" intensity={3} position={[2.5, 3.5, -2.5]} scale={1.6} color="#ffe2b8" />
          <Lightformer form="rect" intensity={0.8} position={[0, -3, 3]} rotation-x={-Math.PI / 3} scale={[8, 2, 1]} />
        </Environment>
        <Bottle
          segments={segments}
          fill={fill}
          names={names}
          percent={percent}
          fonts={fonts}
          rig={rig}
          onPumpHover={(over) => {
            if (!rig.dragging) setCursor(over ? "pointer" : "grab");
          }}
          reducedMotion={reducedMotion}
        />
        <ContactShadows position={[0, BOTTLE.base + CENTRE - 0.002, 0]} opacity={0.6} blur={2.2} scale={5} far={1.6} resolution={1024} />
        <AutoSpray sprayKey={sprayKey} rig={rig} reducedMotion={reducedMotion} />
        <FrameDriver rig={rig} />
      </Canvas>
    </div>
  );
}
