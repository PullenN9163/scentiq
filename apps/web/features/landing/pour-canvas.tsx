"use client";

import { useEffect, useRef } from "react";

import { effectsReduced } from "@/components/atelier/mist";
import { animate, channels, createProgram, MIST_GLSL, mountCanvas } from "@/components/atmosphere/gl";

import styles from "./landing.module.css";

const FRAGMENT = `
uniform vec2 size;uniform float time,pour;uniform vec3 a,b;
${MIST_GLSL}
vec3 lin(vec3 c){return pow(c,vec3(2.2));}
void main(){
vec2 p=(uv-.5)*vec2(size.x/size.y,1.)*2.2;
float t=time*.09;
vec2 q=vec2(fbm(p*.9+t),fbm(p*.9+vec2(4.1,2.7)-t));
vec2 r=vec2(fbm(p*.8+2.6*q+vec2(1.7,9.2)+t*.6),fbm(p*.8+2.6*q+vec2(8.3,2.8)-t*.5));
float swirl=fbm(p*.7+3.4*r);
float side=smoothstep(-.9,.9,p.x+p.y*.35+(swirl-.5)*4.*pour);
float k=mix(side,smoothstep(.34,.62,swirl+(p.x*.10)),pour*.75);
vec3 c=mix(lin(a),lin(b),k);
float e=.006;
float h=length(r),hx=length(vec2(fbm(p*.8+2.6*(q+e)+vec2(1.7,9.2)+t*.6),r.y));
float ridge=smoothstep(.42,.95,h);
c*=.42+1.05*ridge;
c*=1.+clamp((hx-h)*22.,-.35,.5);
c+=vec3(1.,.93,.82)*pow(ridge,5.)*.32;
c+=lin(mix(b,a,k))*.10*(1.-smoothstep(.02,.04,abs(k-.5)));
c=1.-exp(-max(c,0.)*1.5);
gl_FragColor=vec4(pow(c,vec3(1./2.2))+(hash(uv*size+time)-.5)/120.,1.);}
`;

/** Two liquids folding into each other. Falls back to a plain two-color field. */
export function PourCanvas({ first, second }: { first: string; second: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const colors = useRef({ first: channels(first), second: channels(second), pour: 0 });
  useEffect(() => { colors.current = { first: channels(first), second: channels(second), pour: 0 }; }, [first, second]);

  useEffect(() => {
    const element = canvas.current;
    if (!element || effectsReduced()) return;
    return mountCanvas(element, () => {
      const program = createProgram(element, FRAGMENT);
      if (!program) return;
      const { gl, uniform } = program;
      const a = [...colors.current.first];
      const b = [...colors.current.second];
      const stop = animate(element, () => 0.75, (seconds, delta) => {
        const goal = colors.current;
        goal.pour = Math.min(1, goal.pour + delta * 0.45);
        for (let index = 0; index < 3; index += 1) {
          a[index] += (goal.first[index] - a[index]) * Math.min(1, delta * 4);
          b[index] += (goal.second[index] - b[index]) * Math.min(1, delta * 4);
        }
        gl.viewport(0, 0, element.width, element.height);
        gl.uniform2f(uniform("size"), element.width, element.height);
        gl.uniform1f(uniform("time"), seconds + 30);
        gl.uniform1f(uniform("pour"), 1 - (1 - goal.pour) ** 3);
        gl.uniform3f(uniform("a"), a[0], a[1], a[2]);
        gl.uniform3f(uniform("b"), b[0], b[1], b[2]);
        program.draw();
      });
      return () => { stop(); program.dispose(); };
    }).unmount;
  }, []);

  return <canvas ref={canvas} className={styles.pour} style={{ background: `linear-gradient(115deg, ${first} 35%, ${second} 65%)` }} aria-hidden="true" />;
}
