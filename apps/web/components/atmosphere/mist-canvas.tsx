"use client";

import { useEffect, useRef } from "react";

import { effectsReduced } from "@/components/atelier/mist";
import { cn } from "@/lib/utils";

import styles from "./atmosphere.module.css";
import { animate, channels, createProgram, MIST_GLSL, mountCanvas } from "./gl";

const FRAGMENT = `
uniform vec2 size;uniform float time,strength;uniform vec3 tint;uniform vec2 source;
${MIST_GLSL}
void main(){
vec2 p=uv*vec2(size.x/size.y,1.);
float m=mist(p*1.35,time);
float d=length((uv-source)*vec2(size.x/size.y,1.));
float light=exp(-d*1.7);
float a=m*(.16+light)*strength;
a+=(hash(uv*size+time)-.5)/200.;
a=clamp(a,0.,1.);
gl_FragColor=vec4(tint*a,a);}
`;

/** Drifting perfume mist, tinted with `color`. Decorative; still and empty when effects are reduced. */
export function MistCanvas({ color, strength = 0.7, source = [0.5, 0.4], className }: { color: string; strength?: number; source?: [number, number]; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const target = useRef(channels(color));
  const [sourceX, sourceY] = source;
  useEffect(() => { target.current = channels(color); }, [color]);

  useEffect(() => {
    const element = canvas.current;
    if (!element || effectsReduced()) return;
    return mountCanvas(element, () => {
      const program = createProgram(element, FRAGMENT);
      if (!program) return;
      const { gl, uniform } = program;
      const tint = [...target.current];
      const stop = animate(element, () => 0.5, (seconds, delta) => {
        for (let index = 0; index < 3; index += 1) tint[index] += (target.current[index] - tint[index]) * Math.min(1, delta * 2.2);
        gl.viewport(0, 0, element.width, element.height);
        gl.uniform2f(uniform("size"), element.width, element.height);
        gl.uniform1f(uniform("time"), seconds + 20);
        gl.uniform1f(uniform("strength"), strength);
        gl.uniform3f(uniform("tint"), tint[0], tint[1], tint[2]);
        gl.uniform2f(uniform("source"), sourceX, sourceY);
        program.draw();
        element.dataset.live = "true";
      });
      return () => { stop(); program.dispose(); };
    }).unmount;
  }, [strength, sourceX, sourceY]);

  return <canvas ref={canvas} className={cn(styles.mist, className)} aria-hidden="true" />;
}
