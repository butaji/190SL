// Batch mesh decimation helper for tools/scans.py (run with node).
// usage: node tools/scans_simplify.cjs <in.bin> <out.bin>
// Needs the `meshoptimizer` npm package outside the repo: MESHOPT_DIR=<dir containing node_modules>.
// in.bin:  u32 jobCount, then per job: u32 nv, u32 ni, u32 targetTris, f32[nv*3] positions,
//          f32[nv*5] attributes (u, v, nx, ny, nz), u32[ni] indices.
// out.bin: per job: u32 newIndexCount, u32[newIndexCount] indices (into the same vertex array).
'use strict';
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

const dir = process.env.MESHOPT_DIR;
if (!dir) throw new Error('set MESHOPT_DIR to the directory holding node_modules/meshoptimizer');
const req = createRequire(path.join(dir, 'noop.js'));
const { MeshoptSimplifier } = req('meshoptimizer');

const [inFile, outFile] = process.argv.slice(2);
// SIMP_FLAGS=A,B overrides the simplifier flags
// Permissive lets collapses cross UV seams, which otherwise stall at ~80% of the target on open scans.
const flags = process.env.SIMP_FLAGS ? process.env.SIMP_FLAGS.split(',') : ['Permissive'];
const buf = fs.readFileSync(inFile);
const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
let off = 0;
const u32 = () => { const v = dv.getUint32(off, true); off += 4; return v; };
const take = (T, n) => { const a = new T(buf.buffer.slice(buf.byteOffset + off, buf.byteOffset + off + n * T.BYTES_PER_ELEMENT)); off += n * T.BYTES_PER_ELEMENT; return a; };

(async () => {
  await MeshoptSimplifier.ready;
  const jobs = u32();
  const parts = [];
  for (let j = 0; j < jobs; j++) {
    const nv = u32(), ni = u32(), target = u32();
    const pos = take(Float32Array, nv * 3);
    const att = take(Float32Array, nv * 5);
    const idx = take(Uint32Array, ni);
    const [out, err] = MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, att, 5, [0.5, 0.5, 0.5, 0.5, 0.5], null, target * 3, 0.5, flags);
    parts.push(out);
    process.stderr.write(`job ${j}: ${ni / 3} -> ${out.length / 3} tris (target ${target}, error ${err.toExponential(2)})\n`);
  }
  let size = 4;
  for (const p of parts) size += 4 + p.length * 4;
  const o = Buffer.alloc(size);
  let w = 0;
  o.writeUInt32LE(parts.length, w); w += 4;
  for (const p of parts) {
    o.writeUInt32LE(p.length, w); w += 4;
    for (let i = 0; i < p.length; i++) { o.writeUInt32LE(p[i], w); w += 4; }
  }
  fs.writeFileSync(outFile, o);
})();
