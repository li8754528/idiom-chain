import { ThemePreset as T } from "./theme.js";
export const serif =
  '"Kaiti SC","STKaiti","KaiTi","Songti SC","Noto Serif CJK SC",serif';
const vertex = `#version 300 es
in vec3 position;
in vec3 normal;
in vec4 tile;
in vec4 surface;
uniform vec2 screen;
uniform float pitch;
out vec2 uv;
out vec3 light;
flat out vec4 style;
void main(){
 float c=cos(pitch),s=sin(pitch);
 vec3 v=position*tile.z;
 float y=v.y*1.23*c-v.z*s;
 vec2 p=tile.xy+vec2(v.x,y)+vec2(0.,tile.w);
 gl_Position=vec4(p/screen*vec2(2.,-2.)+vec2(-1.,1.),.5-.6*p.y/screen.y-v.z*.001,1.);
 uv=position.xy+.5;style=surface;
 light=normal;
}`;
const fragment = `#version 300 es
precision highp float;
in vec2 uv;
in vec3 light;
flat in vec4 style;
uniform sampler2D glyphs;
uniform vec3 wood,jade,gold;
uniform float ambient;
out vec4 color;
const vec3 L=vec3(-.3408,-.5207,.7858);
const vec3 H=vec3(-.2584,-.4472,.8548);
void main(){
 float slot=style.x;
 vec2 cell=vec2(mod(slot,16.),floor(slot/16.));
 float glyph=texture(glyphs,(cell+clamp(uv,.005,.995))/16.).a;
 vec3 n=normalize(light);float face=smoothstep(.85,.99,n.z);
 float k=style.y;
 vec3 base=k<.5?wood:(k<1.5?jade:(k<2.5?gold:vec3(.77,.16,.09)));
 if(k<.5){
  float grain=sin(uv.x*91.+sin(uv.y*11.+slot)*2.+sin(uv.y*6.+uv.x*20.)*4.);
  base+=vec3(.035,.019,.012)*grain;
 }else{
  base+=vec3(.055)*sin(uv.y*10.+sin(uv.x*7.)+slot);
 }
 float shade=ambient+.38*dot(n,L);
 float sp=max(dot(n,H),0.);sp*=sp;sp*=sp;sp*=sp;sp*=sp;
 vec3 paint=(base*shade+vec3(.22)*sp)*(.64+.36*n.z);
 float frame=max(abs(uv.x-.5),abs(uv.y-.5));
 paint=mix(paint,k<.5?vec3(.85,.59,.35):vec3(.28,.40,.31),.65*(1.-smoothstep(.004,.012,abs(frame-.408)))*face);
 vec3 ink=k<.5||k>2.5?vec3(1.,.931,.749):vec3(.063,.201,.166);
 paint=mix(paint,ink,glyph*face);
 color=vec4(paint,style.z);
}`;
// Three rings form the vertical wall, rolled rim and flat carved face.
function bevel() {
  const data = [],
    ring = (r, z) =>
      Array.from({ length: 20 }, (_, i) => {
        const q = Math.floor(i / 5),
          a = (q * Math.PI) / 2 + ((i % 5) * Math.PI) / 8;
        return [
          Math.sign(Math.cos((q * Math.PI) / 2 + 0.78)) * 0.393 +
            r * Math.cos(a),
          Math.sign(Math.sin((q * Math.PI) / 2 + 0.78)) * 0.393 +
            r * Math.sin(a),
          z,
        ];
      });
  const a = ring(0.107, -0.19),
    b = ring(0.107, -0.045),
    c = ring(0.062, 0);
  function tri(p, q, r) {
    const [x, y, z] = q.map((v, i) => v - p[i]),
      [u, v, w] = r.map((v, i) => v - p[i]);
    const n = [y * w - z * v, z * u - x * w, x * v - y * u];
    for (const t of [p, q, r])
      data.push(...t, ...n.map((h) => h / Math.hypot(...n)));
  }
  for (let i = 0; i < a.length; i++) {
    const j = (i + 1) % a.length;
    for (const [l, h] of [
      [a, b],
      [b, c],
    ]) {
      tri(l[i], l[j], h[j]);
      tri(l[i], h[j], h[i]);
    }
    tri([0, 0, 0], c[i], c[j]);
  }
  return new Float32Array(data);
}
class Atlas {
  constructor(gl) {
    this.g = gl;
    this.entries = new Map();
    this.cell = 64;
    this.canvas = Object.assign(document.createElement("canvas"), {
      width: 64,
      height: 64,
    });
    this.ctx = this.canvas.getContext("2d");
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1024,
      1024,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  }
  get(char) {
    const m = this.entries,
      g = this.g,
      c = this.ctx,
      s = this.cell;
    if (m.has(char)) {
      const i = m.get(char);
      m.delete(char);
      m.set(char, i);
      return i;
    }
    let i = m.size;
    if (i >= 256) {
      const old = m.keys().next().value;
      i = m.get(old);
      m.delete(old);
    }
    c.clearRect(0, 0, s, s);
    c.font = "bold 44px " + serif;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(char, s / 2, s * 0.54);
    g.texSubImage2D(
      g.TEXTURE_2D,
      0,
      (i % 16) * s,
      Math.floor(i / 16) * s,
      g.RGBA,
      g.UNSIGNED_BYTE,
      this.canvas,
    );
    m.set(char, i);
    return i;
  }
}
export class InstancedMesh {
  constructor(el) {
    const g = (this.g = el.getContext("webgl2", {
      alpha: true,
      antialias: (devicePixelRatio || 1) < 1.5,
      premultipliedAlpha: false,
    }));
    if (!g) {
      this.flat = el.getContext("2d");
      return;
    }
    const p = (this.program = g.createProgram());
    for (const [type, src] of [
      [g.VERTEX_SHADER, vertex],
      [g.FRAGMENT_SHADER, fragment],
    ]) {
      const shader = g.createShader(type);
      g.shaderSource(shader, src);
      g.compileShader(shader);
      if (!g.getShaderParameter(shader, g.COMPILE_STATUS))
        throw Error(g.getShaderInfoLog(shader));
      g.attachShader(p, shader);
    }
    g.linkProgram(p);
    if (!g.getProgramParameter(p, g.LINK_STATUS))
      throw Error(g.getProgramInfoLog(p));
    g.useProgram(p);
    const attr = (name, n, stride, offset, d = 0) => {
      const i = g.getAttribLocation(p, name);
      g.enableVertexAttribArray(i);
      g.vertexAttribPointer(i, n, g.FLOAT, false, stride, offset);
      g.vertexAttribDivisor(i, d);
    };
    const verts = bevel();
    this.count = verts.length / 6;
    g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
    g.bufferData(g.ARRAY_BUFFER, verts, g.STATIC_DRAW);
    attr("position", 3, 24, 0);
    attr("normal", 3, 24, 12);
    g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
    attr("tile", 4, 32, 0, 1);
    attr("surface", 4, 32, 16, 1);
    for (const [k, c] of Object.entries(T.tileMaterial))
      g.uniform3fv(
        g.getUniformLocation(p, k),
        c
          .slice(1)
          .match(/../g)
          .map((x) => parseInt(x, 16) / 255),
      );
    g.uniform1f(g.getUniformLocation(p, "ambient"), T.lightingRig.ambient);
    this.screen = g.getUniformLocation(p, "screen");
    this.pitch = g.getUniformLocation(p, "pitch");
    this.atlas = new Atlas(g);
    this.buffer = new Float32Array(256 * 8);
    g.enable(g.BLEND);
    g.blendFuncSeparate(
      g.SRC_ALPHA,
      g.ONE_MINUS_SRC_ALPHA,
      g.ONE,
      g.ONE_MINUS_SRC_ALPHA,
    );
  }
  draw(items, w, h, pitch) {
    const g = this.g;
    if (!g) {
      const c = this.flat;
      c.setTransform(c.canvas.width / w, 0, 0, c.canvas.height / h, 0, 0);
      c.clearRect(0, 0, w, h);
      for (const [x, y, s, char, k, alpha] of items) {
        c.globalAlpha = alpha;
        c.fillStyle = [...Object.values(T.tileMaterial), T.ink.accent][k];
        c.beginPath();
        c.roundRect(x - s / 2, y - s / 2, s, s, s * 0.1);
        c.fill();
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.font = "bold " + s * 0.7 + "px " + serif;
        c.fillStyle = k === 0 || k === 3 ? "#fff1d5" : T.ink.text;
        c.fillText(char, x, y + 1);
      }
      return;
    }
    g.viewport(0, 0, g.canvas.width, g.canvas.height);
    g.clear(g.COLOR_BUFFER_BIT);
    g.uniform2f(this.screen, w, h);
    g.uniform1f(this.pitch, (pitch * Math.PI) / 180);
    let offset = 0;
    for (const [x, y, size, char, k, a = 1] of items) {
      const data = this.buffer;
      data[offset++] = x;
      data[offset++] = y;
      data[offset++] = size;
      data[offset++] = 0;
      data[offset++] = this.atlas.get(char);
      data[offset++] = k;
      data[offset++] = a;
      data[offset++] = 0;
    }
    g.bufferData(g.ARRAY_BUFFER, this.buffer, g.DYNAMIC_DRAW, 0, offset);
    g.drawArraysInstanced(g.TRIANGLES, 0, this.count, items.length);
  }
}
