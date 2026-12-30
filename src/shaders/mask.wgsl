// Passe « masque » : rasterise les glyphes ultra-text (atlas SDF + instances) dans une texture
// de couverture 0..1, une fois pour « 2026 » et une fois pour « 2027 ».
struct MaskU {
  bbox: vec4f, // minx, miny, maxx, maxy en px locaux de la capture
  dst: vec4f,  // cx, cy (px du masque), echelle (px masque / px local), pad
  atl: vec4f,  // atlasW, atlasH, pxRange, nombre de glyphes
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
  let lx = bc.x + (pos.x - mu.dst.x) / mu.dst.z;
  let ly = bc.y + (pos.y - mu.dst.y) / mu.dst.z;
  let count = i32(mu.atl.w);
  let pad = 3.0 / mu.dst.z;
  var cov = 0.0;
  for (var i = 0; i < count; i++) {
    let r = glyphs[i * 2];
    let t = glyphs[i * 2 + 1]; // u0, vA, u1, vB
    if (lx >= r.x - pad && lx <= r.z + pad && ly >= r.y - pad && ly <= r.w + pad) {
      let fx = clamp((lx - r.x) / (r.z - r.x), 0.0, 1.0);
      let fy = clamp((ly - r.y) / (r.w - r.y), 0.0, 1.0);
      // atlas ultra-text : u inversé et v rangé v0 (bas) -> v1 (haut) : on remet dans le bon sens
      // (sinon les glyphes sortent en miroir / à l'envers)
      let uv = vec2f(mix(t.z, t.x, fx), mix(t.w, t.y, fy));
      let s = textureSampleLevel(atlasTex, atlasSmp, uv, 0.0).r;
      // distance (texels d'atlas) -> pixels du masque
      let atlPerLocal = (t.z - t.x) * mu.atl.x / max(r.z - r.x, 1e-3);
      let k = mu.atl.z * mu.dst.z / max(atlPerLocal, 1e-4);
      cov = max(cov, clamp(0.5 + k * (s - 0.5), 0.0, 1.0));
    }
  }
  return vec4f(cov, 0.0, 0.0, 1.0);
}
