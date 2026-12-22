"use client";

import { useEffect, useRef, useState } from "react";

import { effectsReduced } from "@/components/atelier/mist";
import { animate, createProgram, MIST_GLSL, mountCanvas } from "@/components/atmosphere/gl";

import styles from "./landing.module.css";

/** An upright phone gets its own, taller photographs. */
const TALL_PHONE = "(max-width: 699px) and (orientation: portrait)";

/** Where each bottle stands, as a share of the image width, and what its day looks like. */
const BOTTLES = [
  { day: "Rose, for lunch outside in April.", wide: 0.398, phone: -0.08 },
  { day: "Tobacco, for the first cold night of the year.", wide: 0.54, phone: 0.21 },
  { day: "Sea salt, for a Saturday near the water.", wide: 0.681, phone: 0.5 },
  { day: "Amber, for dinner at eight.", wide: 0.812, phone: 0.777 },
  { day: "Fig, for the first warm afternoon.", wide: 0.926, phone: 1.03 },
];

/** The room and one photograph per light. Adding them relights the shelf. */
const FRAGMENT = `
uniform vec2 size,image;uniform float time,shown;uniform vec2 focus;uniform float w[5];uniform float bx[5];
uniform sampler2D t0,t1,t2,t3,t4,t5;
${MIST_GLSL}
vec3 lin(vec4 c){return pow(c.rgb,vec3(2.2));}
void main(){
float view=size.x/size.y,pic=image.x/image.y;vec2 s=view>pic?vec2(1.,pic/view):vec2(view/pic,1.);
vec2 q=(uv-focus)*s+focus;
vec2 k=vec2(q.x,1.-q.y);
vec3 c=lin(texture2D(t0,k))*1.15;
c+=lin(texture2D(t1,k))*w[0]+lin(texture2D(t2,k))*w[1]+lin(texture2D(t3,k))*w[2]+lin(texture2D(t4,k))*w[3]+lin(texture2D(t5,k))*w[4];
float glow=0.;for(int i=0;i<5;i++){vec2 d=(q-vec2(bx[i],.46))*vec2(pic,1.);glow+=w[i]*exp(-dot(d,d)*5.5);}
float m=mist(q*vec2(pic,1.)*1.7,time);
c+=vec3(1.,.62,.32)*m*(glow*.16+.006);
c=1.-exp(-c*1.25);
c=pow(c,vec3(1./2.2));
c+=(hash(uv*size+time)-.5)/110.;
gl_FragColor=vec4(c,1.)*shown;}
`;

function loadPhoto(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

function upload(gl: WebGLRenderingContext, unit: number, image: HTMLImageElement): WebGLTexture | null {
  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  return texture;
}

/**
 * The hero shelf. Five bottles in the dark, photographed once per light; the
 * pointer decides which one is lit. On its own the light walks the shelf. The
 * still underneath is what shows without WebGL or with effects reduced.
 */
export function ShelfScene() {
  const canvas = useRef<HTMLCanvasElement>(null);
  // Until the light moves, the caption belongs to the bottle lit in the still, which differs on phones.
  const [lit, setLit] = useState<number | null>(null);

  useEffect(() => {
    const element = canvas.current;
    if (!element || effectsReduced()) return;
    const start = () => {
      const program = createProgram(element, FRAGMENT);
      if (!program) return;
      const phone = window.matchMedia(TALL_PHONE).matches;
      const opening = phone ? 2 : 1;
      let textures: (WebGLTexture | null)[] = [];
      const { gl, uniform } = program;
      const folder = phone ? "hero-phone" : "hero";
      const places = BOTTLES.map((bottle) => (phone ? bottle.phone : bottle.wide));
      const weights = BOTTLES.map((_, index) => (index === opening ? 1 : 0));
      let pointer: number | null = null;
      let pointerAt = -10;
      let clock = 0;
      let shown = 0;
      let current = opening;
      let stop = () => {};
      let gone = false;

      const move = (event: PointerEvent) => {
        const box = element.getBoundingClientRect();
        if (event.clientY > box.bottom || event.clientY < box.top) return;
        pointer = (event.clientX - box.left) / box.width;
        pointerAt = clock;
      };
      // On a touch screen, tap or drag across the shelf.
      window.addEventListener("pointermove", move, { passive: true });
      window.addEventListener("pointerdown", move, { passive: true });

      void Promise.all([0, 1, 2, 3, 4, 5].map((index) => loadPhoto(`/landing/${folder}-${index}.webp`)))
        .then((photos) => {
          if (gone) return;
          textures = photos.map((photo, index) => upload(gl, index, photo));
          [0, 1, 2, 3, 4, 5].forEach((index) => gl.uniform1i(uniform(`t${index}`), index));
          gl.uniform2f(uniform("image"), photos[0].naturalWidth, photos[0].naturalHeight);
          gl.uniform1fv(uniform("bx"), places);
          const pic = photos[0].naturalWidth / photos[0].naturalHeight;
          stop = animate(element, () => Math.min(window.devicePixelRatio || 1, phone ? 2 : 1.5), (seconds, delta) => {
            clock = seconds;
            // Left alone for a few seconds, the light goes back to walking the shelf.
            const idle = pointer === null || seconds - pointerAt > 5;
            // Starts near the bottle that is lit in the still.
            const walk = (1 - Math.cos(seconds * 0.32 + (phone ? Math.PI / 2 : 0.75))) / 2;
            const view = element.clientWidth / element.clientHeight;
            const spread = view > pic ? 1 : view / pic;
            // Matches object-position on the still: room for the headline when wide, bottles when tall.
            const focus = phone ? 0.5 : view < 1.2 ? 0.75 : 0.25;
            const first = Math.max(places[0], focus * (1 - spread));
            const last = Math.min(places[4], focus * (1 - spread) + spread);
            const at = idle ? first + (last - first) * walk : Math.max(places[0], (pointer! - focus) * spread + focus);
            const gap = places[2] - places[1];
            let brightest = 0;
            places.forEach((place, index) => {
              const goal = Math.exp(-(((at - place) / (gap * 0.62)) ** 2)) * 1.05;
              weights[index] += (goal - weights[index]) * Math.min(1, delta * (idle ? 3 : 5.5));
              if (weights[index] > weights[brightest]) brightest = index;
            });
            if (brightest !== current) { current = brightest; setLit(brightest); }
            shown = Math.min(1, shown + delta * 0.9);
            gl.viewport(0, 0, element.width, element.height);
            gl.uniform2f(uniform("size"), element.width, element.height);
            gl.uniform2f(uniform("focus"), focus, 0.36);
            gl.uniform1f(uniform("time"), seconds + 12);
            gl.uniform1f(uniform("shown"), shown);
            gl.uniform1fv(uniform("w"), weights);
            program.draw();
          });
        })
        .catch(() => { /* The still stays in place. */ });

      return () => {
        gone = true;
        stop();
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerdown", move);
        textures.forEach((texture) => gl.deleteTexture(texture));
        program.dispose();
      };
    };
    const scene = mountCanvas(element, start);
    // Turning a phone on its side crosses into the wide photographs.
    const media = window.matchMedia?.(TALL_PHONE);
    media?.addEventListener("change", scene.restart);
    return () => {
      media?.removeEventListener("change", scene.restart);
      scene.unmount();
    };
  }, []);

  return (
    <div className={styles.scene} aria-hidden="true">
      <picture>
        <source media={TALL_PHONE} srcSet="/landing/hero-phone-still.webp" />
        {/* The still is art-directed per screen and sized by hand, so next/image adds nothing. */}
        <img className={styles.sceneStill} src="/landing/hero-still.webp" alt="" fetchPriority="high" />
      </picture>
      <canvas ref={canvas} className={styles.sceneCanvas} />
      <p className={styles.sceneDay} data-still={lit === null}>
        {BOTTLES.map(({ day }, index) => <span key={day} data-on={index === lit}>{day}</span>)}
      </p>
    </div>
  );
}
