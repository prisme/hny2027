// Passe « masque » : rasterise les glyphes ultra-text (atlas SDF + instances) dans une texture
// de couverture 0..1. Relancée à chaque frame avec une transformation par glyphe :
//   P(mask px) = dst + motion.xy + motion.w * rot2((L_local - centreBloc) * echelle, motion.z)
// (les bords restent nets : SDF + ré-échantillonnage, et la trame de 2 px reste fixe).
struct MaskU {
  bbox: vec4f,             // minx, miny, maxx, maxy en px locaux de la capture
  dst: vec4f,              // cx, cy = centre du bloc dans le masque (px), echelle (px masque / px local)
  atl: vec4f,              // atlasW, atlasH, pxRange, nombre de glyphes
  motion: array<vec4f, 24>, // par glyphe : tx, ty (px du masque), rot (rad), echelle (autour du centre du bloc)
};

@group(0) @binding(0) var<uniform> mu: MaskU;
@group(0) @binding(1) var atlasTex: texture_2d<f32>;
@group(0) @binding(2) var atlasSmp: sampler;
@group(0) @binding(3) var<storage, read> glyphs: array<vec4f>;

@vertex
fn shader_vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn shader_fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let bc = 0.5 * (mu.bbox.xy + mu.bbox.zw);
  let count = min(i32(mu.atl.w), 24);
  var cov = 0.0;
  for (var i = 0; i < count; i++) {
    let m = mu.motion[i];
    let r = glyphs[i * 2];
    let t = glyphs[i * 2 + 1]; // u0, v1, u1, v0
    // inverse de la transformation du glyphe : masque -> local
    let d = pos.xy - mu.dst.xy - m.xy;
    let q = rot2(d, -m.z) / max(m.w, 1e-3);
    let lx = bc.x + q.x / mu.dst.z;
    let ly = bc.y + q.y / mu.dst.z;
    let pad = 3.0 / (mu.dst.z * max(m.w, 1e-3));
    if (lx >= r.x - pad && lx <= r.z + pad && ly >= r.y - pad && ly <= r.w + pad) {
      let fx = clamp((lx - r.x) / (r.z - r.x), 0.0, 1.0);
      let fy = clamp((ly - r.y) / (r.w - r.y), 0.0, 1.0);
      // sens de lecture de l'atlas ultra-text (vérifié contre un rendu DOM Anton de référence) :
      // u croissant normal, v de v0 (bas de l'atlas) vers v1
      let uv = vec2f(mix(t.x, t.z, fx), mix(t.w, t.y, fy));
      let s = textureSampleLevel(atlasTex, atlasSmp, uv, 0.0).r;
      // distance (texels d'atlas) -> pixels du masque
      let atlPerLocal = (t.z - t.x) * mu.atl.x / max(r.z - r.x, 1e-3);
      let k = mu.atl.z * mu.dst.z * m.w / max(atlPerLocal, 1e-4);
      cov = max(cov, clamp(0.5 + k * (s - 0.5), 0.0, 1.0));
    }
  }
  return vec4f(cov, 0.0, 0.0, 1.0);
}
