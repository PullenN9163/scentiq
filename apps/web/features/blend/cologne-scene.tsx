"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { ContactShadows, Environment, Lightformer, MeshTransmissionMaterial } from "@react-three/drei";
import * as THREE from "three";
import type { AccordKey } from "@/lib/accord";
import { bottleSegments, type BottleLayer, type BottleSegment } from "./bottle-model";
import { BOTTLE, glassProfile, liquidLevels, liquidProfile, volumeTable, type ProfilePoint } from "./bottle-geometry";
import { drawLabel, LABEL_HEIGHT, LABEL_WIDTH, type LabelFonts } from "./cologne-label";
import { BottleRig, LiquidSim, MistDriver, NOZZLE_TURN, PumpSim } from "./cologne-engine";
import { DIP_TUBE_RADIUS, createLiquidMaterial } from "./liquid-material";

const SEGMENTS = 160;
/** Lift so the whole flacon, cap included, is centred on the origin. */
const CENTRE = -0.165;
/** The cap: a matte black cylinder sitting on the lip, with a stopper sleeve down the neck. */
const CAP_BOTTOM = BOTTLE.lipTop + 0.006;
const CAP_TOP = 1.63;
const CAP_RADIUS = 0.43;
/** The spray's orifice, on the side of the cap. */
const NOZZLE_Y = 1.36;
/** The longest frame step the simulation takes, so a stalled tab never jumps. */
const MAX_STEP = 1 / 30;

function lathe(points: readonly ProfilePoint[], segments = SEGMENTS) {
  return new THREE.LatheGeometry(
    points.map(([r, y]) => new THREE.Vector2(r, y)),
    segments,
  );
}

/* ------------------------------------------------------------------------------------------ */
/* Lettering: printed straight onto the glass, the wordmark etched beneath.                    */
/* ------------------------------------------------------------------------------------------ */

function useLabelTexture(names: readonly string[], percent: number | null, fonts: LabelFonts) {
  const gl = useThree((state) => state.gl);
  // Redraw once the page's web fonts have loaded, so the lettering uses them, not a fallback.
  const [fontsReady, setFontsReady] = useState(0);
  useEffect(() => {
    let live = true;
    const fontSet = document.fonts;
    if (!fontSet) return;
    void Promise.all([fontSet.load(`600 100px ${fonts.sans}`), fontSet.load(`500 60px ${fonts.sans}`)])
      .catch(() => undefined)
      .then(() => fontSet.ready)
      .then(() => {
        if (live) setFontsReady((count) => count + 1);
      });
    return () => {
      live = false;
    };
  }, [fonts.sans]);

  const key = names.join("\u0000");
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = LABEL_WIDTH;
    canvas.height = LABEL_HEIGHT;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    drawLabel(ctx, { names: key ? key.split("\u0000") : [], percent }, fonts);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = gl.capabilities.getMaxAnisotropy();
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.premultiplyAlpha = false;
    return map;
    // fontsReady is a deliberate dependency: it redraws with the loaded fonts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, key, percent, fonts.serif, fonts.sans, fontsReady]);
  useEffect(() => () => texture?.dispose(), [texture]);
  return texture;
}

function Lettering({ names, percent, fonts }: { names: readonly string[]; percent: number | null; fonts: LabelFonts }) {
  const texture = useLabelTexture(names, percent, fonts);
  const front = useRef<THREE.Mesh>(null);
  // The print sits on the outside of the glass, so the glass must not refract it. Hide it while
  // the transmission material renders its buffers (priority -1 runs first), show it for the frame.
  useFrame(() => {
    if (front.current) front.current.visible = false;
  }, -1);

  const radius = BOTTLE.radius + 0.0025;
  const arcLength = 1.95;
  const width = arcLength * radius;
  const height = (width * LABEL_HEIGHT) / LABEL_WIDTH;
  if (!texture) return null;
  return (
    <mesh ref={front} name="label-front" position={[0, -0.2, 0]} renderOrder={5}>
      <cylinderGeometry args={[radius, radius, height, 128, 1, true, -arcLength / 2, arcLength]} />
      {/* Ink is satin and opaque; the etched wordmark is a frosted, partly clear white. */}
      <meshPhysicalMaterial map={texture} transparent depthWrite={false} roughness={0.42} clearcoat={0.4} clearcoatRoughness={0.3} envMapIntensity={0.8} />
    </mesh>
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
      sim.dispose();
    },
    [geometry, body, cap, sim],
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
/* Cap: matte black, with a stopper sleeve down the neck; the whole cap presses to spray.      */
/* ------------------------------------------------------------------------------------------ */

function capProfile(): ProfilePoint[] {
  const points: ProfilePoint[] = [
    [BOTTLE.innerNeckRadius - 0.03, CAP_BOTTOM],
    [CAP_RADIUS - 0.022, CAP_BOTTOM],
  ];
  // Softly rounded bottom edge, a straight wall, and a fuller round over the top edge.
  for (let index = 1; index <= 6; index += 1) {
    const a = -Math.PI / 2 + (index / 6) * (Math.PI / 2);
    points.push([CAP_RADIUS - 0.022 + 0.022 * Math.cos(a), CAP_BOTTOM + 0.022 + 0.022 * Math.sin(a)]);
  }
  points.push([CAP_RADIUS, CAP_TOP - 0.045]);
  for (let index = 1; index <= 10; index += 1) {
    const a = (index / 10) * (Math.PI / 2);
    points.push([CAP_RADIUS - 0.045 + 0.045 * Math.cos(a), CAP_TOP - 0.045 + 0.045 * Math.sin(a)]);
  }
  points.push([0, CAP_TOP]);
  return points;
}

/** The cap's top: a debossed ring and monogram, drawn as a roughness and bump map. */
function useCapEmblem() {
  const texture = useMemo(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = "#5a5a5a";
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(256, 256, 150, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#5a5a5a";
    ctx.font = "600 190px Georgia, 'Times New Roman', serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("S", 256, 268);
    const emblem = new THREE.CanvasTexture(canvas);
    emblem.colorSpace = THREE.NoColorSpace;
    return emblem;
  }, []);
  useEffect(() => () => texture?.dispose(), [texture]);
  return texture;
}

function Cap({ rig, nozzleRef, onHover }: { rig: BottleRig; nozzleRef: RefObject<THREE.Object3D | null>; onHover: (over: boolean) => void }) {
  const cap = useRef<THREE.Group>(null);
  const [pump] = useState(() => new PumpSim());
  const shell = useMemo(() => lathe(capProfile(), 128), []);
  useEffect(() => () => shell.dispose(), [shell]);
  const emblem = useCapEmblem();
  useFrame((_, delta) => pump.step(Math.min(delta, MAX_STEP), rig, cap.current));

  const press = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    rig.pressPump();
  };
  const black = { color: "#0e0e0f", roughness: 0.42, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.35, envMapIntensity: 1 } as const;
  const sleeveTop = CAP_BOTTOM;
  const sleeveBottom = BOTTLE.neckBase - 0.1;

  return (
    <group>
      {/* The whole cap presses down to spray. */}
      <group ref={cap}>
        <mesh geometry={shell} onPointerDown={press} onPointerOver={() => onHover(true)} onPointerOut={() => onHover(false)}>
          <meshPhysicalMaterial {...black} />
        </mesh>
        {/* Debossed emblem on the top. */}
        <mesh position={[0, CAP_TOP + 0.0006, 0]} rotation={[-Math.PI / 2, 0, 0]} onPointerDown={press}>
          <circleGeometry args={[CAP_RADIUS - 0.05, 96]} />
          <meshPhysicalMaterial {...black} roughnessMap={emblem} roughness={0.55} bumpMap={emblem} bumpScale={2} />
        </mesh>
        {/* The stopper sleeve, seen dark through the clear glass neck. */}
        <mesh position={[0, (sleeveTop + sleeveBottom) / 2, 0]}>
          <cylinderGeometry args={[BOTTLE.innerNeckRadius - 0.012, BOTTLE.innerNeckRadius - 0.02, sleeveTop - sleeveBottom, 64]} />
          <meshPhysicalMaterial {...black} roughness={0.5} />
        </mesh>
        {/* The spray's orifice, a small metal eyelet on the cap's side. */}
        <group rotation={[0, NOZZLE_TURN, 0]}>
          <mesh position={[0, NOZZLE_Y, CAP_RADIUS - 0.004]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[0.022, 0.007, 12, 32]} />
            <meshPhysicalMaterial color="#c9c4bc" metalness={1} roughness={0.2} />
          </mesh>
          <mesh position={[0, NOZZLE_Y, CAP_RADIUS + 0.001]}>
            <circleGeometry args={[0.016, 24]} />
            <meshBasicMaterial color="#000000" />
          </mesh>
          <object3D ref={nozzleRef} position={[0, NOZZLE_Y, CAP_RADIUS + 0.01]} />
        </group>
      </group>
      {/* Dip tube, from the sleeve down to the floor. */}
      <mesh position={[0, (BOTTLE.floor + 0.02 + sleeveBottom) / 2, 0]}>
        <cylinderGeometry args={[DIP_TUBE_RADIUS, DIP_TUBE_RADIUS, sleeveBottom - BOTTLE.floor - 0.02, 20, 1, true]} />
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
              // Faintly sea-green, as thick glass is: clear face-on, greener where it is deepest.
              color="#eef9f6"
              attenuationColor="#9fd9cb"
              attenuationDistance={2.4}
              background={backdrop ?? undefined}
            />
          </mesh>
          <Caustic segments={segments} />
          <Liquid segments={segments} fill={fill} rig={rig} reducedMotion={reducedMotion} />
          <Lettering names={names} percent={percent} fonts={fonts} />
          <Cap rig={rig} nozzleRef={nozzleRef} onHover={onPumpHover} />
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
