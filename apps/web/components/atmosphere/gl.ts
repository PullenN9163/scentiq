/** The little WebGL the public pages need: one full-screen triangle and one fragment shader. */

export type Program = {
  gl: WebGLRenderingContext;
  uniform: (name: string) => WebGLUniformLocation | null;
  draw: () => void;
  dispose: () => void;
};

const VERTEX = "attribute vec2 p;varying vec2 uv;void main(){uv=p*.5+.5;gl_Position=vec4(p,0.,1.);}";

/** Shared noise: slow, folded smoke. `mist(uv, t)` returns 0 to 1. */
export const MIST_GLSL = `
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);
return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float v=0.,a=.5;mat2 r=mat2(.8,.6,-.6,.8);for(int i=0;i<5;i++){v+=a*noise(p);p=r*p*2.03+7.1;a*=.5;}return v;}
float mist(vec2 p,float t){
vec2 q=vec2(fbm(p+vec2(0.,-t*.05)),fbm(p+vec2(5.2,1.3-t*.04)));
vec2 r=vec2(fbm(p+3.2*q+vec2(1.7,9.2-t*.07)),fbm(p+3.2*q+vec2(8.3,2.8+t*.03)));
return smoothstep(.28,.92,fbm(p+3.*r));}
`;

export function createProgram(canvas: HTMLCanvasElement, fragment: string): Program | null {
  const gl = canvas.getContext("webgl", { alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: "low-power" });
  if (!gl) return null;
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
  };
  const vertexShader = compile(gl.VERTEX_SHADER, VERTEX);
  const fragmentShader = compile(gl.FRAGMENT_SHADER, `precision highp float;varying vec2 uv;${fragment}`);
  const program = gl.createProgram();
  if (!vertexShader || !fragmentShader || !program) return null;
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, "p");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  const locations = new Map<string, WebGLUniformLocation | null>();
  return {
    gl,
    uniform(name) {
      if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
      return locations.get(name) ?? null;
    },
    draw: () => gl.drawArrays(gl.TRIANGLES, 0, 3),
    dispose() {
      gl.deleteProgram(program);
      gl.deleteShader(vertexShader);
      gl.deleteShader(fragmentShader);
      gl.deleteBuffer(buffer);
    },
  };
}

/**
 * Runs `start`, which draws on the canvas and returns how to stop. If the browser
 * takes the graphics context away (sleep, low memory), the canvas is hidden so
 * whatever is behind it shows, and drawing starts again when it comes back.
 */
export function mountCanvas(canvas: HTMLCanvasElement, start: () => (() => void) | undefined): { restart: () => void; unmount: () => void } {
  let stop = start();
  const restart = () => {
    stop?.();
    stop = start();
  };
  const lost = (event: Event) => {
    // Without this the browser never offers the context back.
    event.preventDefault();
    stop?.();
    stop = undefined;
    canvas.style.visibility = "hidden";
  };
  const restored = () => {
    canvas.style.visibility = "";
    restart();
  };
  canvas.addEventListener("webglcontextlost", lost);
  canvas.addEventListener("webglcontextrestored", restored);
  return {
    restart,
    unmount() {
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
      stop?.();
    },
  };
}

/**
 * Calls `frame` while the canvas is on screen and the tab is visible. Keeps the
 * drawing buffer at `scale` CSS pixels. Returns a function that stops it.
 */
export function animate(canvas: HTMLCanvasElement, scale: () => number, frame: (seconds: number, delta: number) => void): () => void {
  let handle = 0;
  let last = 0;
  let elapsed = 0;
  let visible = false;
  const tick = (now: number) => {
    const delta = last ? Math.min(0.05, (now - last) / 1000) : 0.016;
    last = now;
    elapsed += delta;
    const ratio = scale();
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    frame(elapsed, delta);
    handle = requestAnimationFrame(tick);
  };
  const sync = () => {
    const run = visible && !document.hidden;
    if (run && !handle) {
      last = 0;
      handle = requestAnimationFrame(tick);
    } else if (!run && handle) {
      cancelAnimationFrame(handle);
      handle = 0;
    }
  };
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  });
  observer.observe(canvas);
  document.addEventListener("visibilitychange", sync);
  return () => {
    observer.disconnect();
    document.removeEventListener("visibilitychange", sync);
    if (handle) cancelAnimationFrame(handle);
    handle = 0;
  };
}

/** "#rrggbb" to 0..1 channels; anything else falls back to a warm white. */
export function channels(hex: string): [number, number, number] {
  const match = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})/i.exec(hex.trim());
  if (!match) return [1, 0.92, 0.82];
  return [parseInt(match[1], 16) / 255, parseInt(match[2], 16) / 255, parseInt(match[3], 16) / 255];
}
