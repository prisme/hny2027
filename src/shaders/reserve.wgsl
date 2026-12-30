// Masque de réserve : union dilatée des deux années (les lettres restent sur papier net).
struct ResU { size: vec4f };
@group(0) @binding(0) var<uniform> ru: ResU;
@group(0) @binding(1) var mask26: texture_2d<f32>;
@group(0) @binding(2) var mask27: texture_2d<f32>;

@vertex
fn shader_vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

fn at(px: vec2i, d: vec2i, lim: vec2i) -> f32 {
  let q = clamp(px + d, vec2i(0), lim);
  return clamp(textureLoad(mask26, q, 0).r + textureLoad(mask27, q, 0).r, 0.0, 1.0);
}

@fragment
fn shader_fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let px = vec2i(pos.xy);
  let lim = vec2i(i32(ru.size.x) - 1, i32(ru.size.y) - 1);
  var v = at(px, vec2i(0, 0), lim);
  // dilatation : 8 voisins à 3 texels (anneau) + 4 à 6 texels
  v = max(v, at(px, vec2i(3, 0), lim));
  v = max(v, at(px, vec2i(-3, 0), lim));
  v = max(v, at(px, vec2i(0, 3), lim));
  v = max(v, at(px, vec2i(0, -3), lim));
  v = max(v, at(px, vec2i(3, 3), lim));
  v = max(v, at(px, vec2i(-3, 3), lim));
  v = max(v, at(px, vec2i(3, -3), lim));
  v = max(v, at(px, vec2i(-3, -3), lim));
  v = max(v, at(px, vec2i(6, 0), lim));
  v = max(v, at(px, vec2i(-6, 0), lim));
  v = max(v, at(px, vec2i(0, 6), lim));
  v = max(v, at(px, vec2i(0, -6), lim));
  // marge pour le mouvement de la typo (tilt ±9 px, rebond ±7 px dans le masque 1024)
  v = max(v, at(px, vec2i(9, 0), lim));
  v = max(v, at(px, vec2i(-9, 0), lim));
  v = max(v, at(px, vec2i(0, 9), lim));
  v = max(v, at(px, vec2i(0, -9), lim));
  v = max(v, at(px, vec2i(12, 0), lim));
  v = max(v, at(px, vec2i(-12, 0), lim));
  v = max(v, at(px, vec2i(0, 12), lim));
  v = max(v, at(px, vec2i(0, -12), lim));
  return vec4f(v, 0.0, 0.0, 1.0);
}
