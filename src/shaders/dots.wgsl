// Rendu des particules : un carré d'une cellule d'impression par particule, encre plate,
// alpha prémultiplié, découpé par la fenêtre du chiffre (l'ouverture du compteur mécanique).
struct DotU {
  grid: vec4f, // cols, rows, 0, 0
  cink: vec4f,
  chot: vec4f,
  win: vec4f,  // fenêtre du chiffre en UV (x0, y0, x1, y1)
};

@group(0) @binding(0) var<uniform> du: DotU;
@group(0) @binding(1) var<storage, read> parts: array<Particle>;

struct VOut {
  @builtin(position) pos: vec4f,
  @location(0) alpha: f32,
  @location(1) cls: f32,
  @location(2) uv: vec2f,
};

@vertex
fn shader_vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VOut {
  var out: VOut;
  let p = parts[ii];
  let a = p.info.w;
  if (a <= 0.002) {
    out.pos = vec4f(2.0, 2.0, 0.0, 1.0); // hors écran
    out.alpha = 0.0;
    out.cls = 0.0;
    out.uv = vec2f(0.0);
    return out;
  }
  let qx = select(-1.0, 1.0, vi == 1u || vi == 4u || vi == 5u);
  let qy = select(-1.0, 1.0, vi == 2u || vi == 3u || vi == 5u);
  let half = vec2f(0.5 / du.grid.x, 0.5 / du.grid.y);
  let uv = p.pos + vec2f(qx, qy) * half;
  out.pos = vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
  out.alpha = a;
  out.cls = p.info.z;
  out.uv = uv;
  return out;
}

@fragment
fn shader_fs(in: VOut) -> @location(0) vec4f {
  // découpe à la fenêtre du chiffre (les points sortent/entrent par l'ouverture)
  if (in.uv.x < du.win.x || in.uv.y < du.win.y || in.uv.x > du.win.z || in.uv.y > du.win.w) {
    return vec4f(0.0);
  }
  let c = select(du.cink.rgb, du.chot.rgb, in.cls > 0.5);
  let a = clamp(in.alpha, 0.0, 1.0);
  return vec4f(c * a, a);
}
