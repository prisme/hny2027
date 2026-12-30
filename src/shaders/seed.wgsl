// Semis des particules : une particule par point d'encre de « 2026 » et/ou « 2027 ».
// Particules = les points d'encre imprimés de l'année. Semis (seed) : chaque cellule de la
// grille d'impression dont le masque dépasse le seuil de tramage devient une particule, avec
// sa position de repos 2026 et 2027 (même règle que la passe d'impression -> passation exacte).
// Mise à jour (update) : sans état, fonction de la progression `trans` (0 = 2026, 1 = 2027).

struct SeedU {
  grid: vec4f, // cols, rows, cellPx (px appareil), aspect (W/H)
  res: vec4f,  // W, H, 0, 0
  mask: vec4f, // MASKW, MASKH, 0, 0
};

struct UpdU {
  grid: vec4f, // cols, rows, cellPx, aspect (W/H)
  tr: vec4f,   // trans, temps, dt, 0
  au: vec4f,   // bass, beat, level, 0
};

@group(0) @binding(0) var<uniform> su: SeedU;
@group(0) @binding(1) var mask26: texture_2d<f32>;
@group(0) @binding(2) var mask27: texture_2d<f32>;
@group(0) @binding(3) var<storage, read_write> parts: array<Particle>;

@compute @workgroup_size(64)
fn seed(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  let cols = u32(su.grid.x);
  let rows = u32(su.grid.y);
  if (i >= cols * rows) {
    return;
  }
  let gx = i % cols;
  let gy = i / cols;
  let g = vec2f(f32(gx), f32(gy));
  let center = (g + 0.5) * su.grid.z;
  let uvc = center / su.res.xy;

  let mt = clamp(vec2i(floor(uvc * su.mask.xy)), vec2i(0), vec2i(i32(su.mask.x) - 1, i32(su.mask.y) - 1));
  let c26 = textureLoad(mask26, mt, 0).r;
  let c27 = textureLoad(mask27, mt, 0).r;
  let by = bayer8(g);
  let i26 = c26 > by;
  let i27 = c27 > by;

  let h = hash22(g + vec2f(3.1, 7.7));
  let h2 = hash22(g * 1.7 + vec2f(11.3, 5.1));
  let aspect = su.grid.w;

  var p: Particle;
  p.vel = vec2f(0.0);
  p.pos = vec2f(-1.0);
  p.h26 = vec2f(-1.0);
  p.h27 = vec2f(-1.0);
  p.info = vec4f(h.x, 3.0, 0.0, 0.0); // morte par défaut

  if (i26 || i27) {
    let cls = select(0.0, 1.0, hash12(g + 29.0) < 0.12);
    if (i26 && i27) {
      p.h26 = uvc;
      p.h27 = uvc;
      p.info = vec4f(h.x, 0.0, cls, 1.0);
    } else if (i26) {
      // seulement 2026 : la particule s'échappe vers l'extérieur et s'efface
      let dir = normalize(uvc - vec2f(0.5) + (h - 0.5) * 0.3 + vec2f(1e-4, 1e-4));
      p.h26 = uvc;
      p.h27 = uvc + dir * (0.16 + 0.24 * h.y);
      p.info = vec4f(h.x, 1.0, cls, 1.0);
    } else {
      // seulement 2027 : la particule naît sur un anneau autour du centre et file à sa place
      let ang = h.x * TAU;
      let rad = 0.03 + 0.15 * h2.x;
      p.h26 = vec2f(0.5) + vec2f(cos(ang) * rad / aspect, sin(ang) * rad);
      p.h27 = uvc;
      p.info = vec4f(h.x, 2.0, cls, 1.0);
    }
    p.pos = p.h26;
  }
  parts[i] = p;
}
