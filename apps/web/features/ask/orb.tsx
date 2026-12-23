"use client";

import { useEffect, useRef } from "react";

import { effectsReduced } from "@/components/atelier/mist";
import { animate, createProgram, MIST_GLSL, mountCanvas } from "@/components/atmosphere/gl";
import { cn } from "@/lib/utils";

import styles from "./orb.module.css";

const PHOTO = "/landing/scentinel-orb.webp";

/**
 * Moves the photograph rather than drawing a new one: the liquid's surface rocks, and mist turns
 * inside it. The glass itself never moves. `p` is -1 to 1 across the sphere; the liquid's surface
 * is an ellipse from -0.17 at the front to 0.06 at the back.
 */
const FRAGMENT = `
uniform sampler2D photo;uniform float time,energy;
${MIST_GLSL}
void main(){
vec2 p=uv*2.-1.;
float r=length(p);
float still=1.-smoothstep(.72,.95,r);
float near=exp(-pow((p.y+.06)*4.2,2.));
float slosh=(sin(p.x*3.1+time*1.7)+.5*sin(p.x*5.7-time*2.3))*(.006+.03*energy)*near;
float under=smoothstep(.02,-.2,p.y);
vec2 swirl=(vec2(noise(p*2.2+time*.35),noise(p*2.2+9.-time*.3))-.5)*under*(.02+.06*energy);
vec4 c=texture2D(photo,uv+(vec2(0.,slosh)+swirl)*still);
float m=mist(p*1.1+vec2(0.,-time*.12),time*(1.5+3.*energy));
c.rgb+=vec3(1.,.52,.14)*m*m*under*still*c.a*(.16+.5*energy);
gl_FragColor=c;}
`;

/** Scentinel, as a glass sphere half full of amber. The liquid stirs while it is `thinking`. */
export function ScentinelOrb({ thinking = false, className }: { thinking?: boolean; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const target = useRef(0);
  useEffect(() => { target.current = thinking ? 1 : 0; }, [thinking]);

  useEffect(() => {
    const element = canvas.current;
    if (!element || effectsReduced()) return;
    let mounted: { unmount: () => void } | null = null;
    const photo = new Image();
    photo.onload = () => {
      mounted = mountCanvas(element, () => {
        const program = createProgram(element, FRAGMENT);
        if (!program) return;
        const { gl, uniform } = program;
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, photo);
        for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
        let energy = 0;
        const stop = animate(element, () => Math.min(window.devicePixelRatio || 1, 2), (seconds, delta) => {
          energy += (target.current - energy) * Math.min(1, delta * 1.8);
          gl.viewport(0, 0, element.width, element.height);
          gl.uniform1f(uniform("time"), seconds);
          gl.uniform1f(uniform("energy"), energy);
          program.draw();
          element.dataset.live = "true";
        });
        return () => { stop(); gl.deleteTexture(texture); program.dispose(); };
      });
    };
    photo.src = PHOTO;
    return () => { photo.onload = null; mounted?.unmount(); };
  }, []);

  return (
    <div className={cn(styles.orb, className)} aria-hidden="true">
      <span className={styles.pool} />
      {/* eslint-disable-next-line @next/next/no-img-element -- a small static file with a fixed size */}
      <img src={PHOTO} alt="" width={512} height={512} decoding="async" />
      <canvas ref={canvas} />
    </div>
  );
}

/** The same sphere, small and still, beside each answer. */
export function OrbMark({ thinking = false }: { thinking?: boolean }) {
  return (
    <span className={styles.mark} data-thinking={thinking} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element -- a tiny static file */}
      <img src="/landing/scentinel-mark.webp" alt="" width={64} height={64} decoding="async" />
    </span>
  );
}
