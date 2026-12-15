import * as fs from 'fs';
import * as path from 'path';
import { Chunkifier } from '../../../src/editor/serialization/Chunkifier';
import { getKernel } from '../../../src/kernel/index';

describe('SMLib tessellation face-level winding consistency', () => {
    test('thin curved NURBS loft solids (flying crane wings) have zero inconsistent shared edges and positive signed volume', () => {
        const cranePath = path.resolve(__dirname, '../../../resource/flying-red-crowned-crane.crane');
        expect(fs.existsSync(cranePath)).toBe(true);

        const buf = fs.readFileSync(cranePath);
        const { geometry } = Chunkifier.load(buf);
        const kernel = getKernel();

        const dv = new DataView(geometry.buffer, geometry.byteOffset, geometry.byteLength);
        const count = dv.getUint32(8, true);
        expect(count).toBeGreaterThan(0);

        let off = 12;
        let totalBadEdges = 0;

        for (let i = 0; i < count; i++) {
            const len = dv.getUint32(off, true);
            off += 4;
            const slice = geometry.subarray(off, off + len);
            off += len;

            const des = kernel.io.deserializeFromSmb(slice);
            expect(des.ok).toBe(true);
            if (!des.ok) continue;

            const h = des.value;
            try {
                const tess = kernel.tessellation.tessellate(h, { quality: 'standard' });
                expect(tess.ok).toBe(true);
                if (!tess.ok) continue;

                let vol6 = 0;
                for (const face of tess.value.faces) {
                    const { indices, positions } = face;
                    const nt = Math.floor(indices.length / 3);
                    const quantize = (v: number) =>
                        `${Math.round(positions[3 * v] * 1e5)},${Math.round(positions[3 * v + 1] * 1e5)},${Math.round(positions[3 * v + 2] * 1e5)}`;

                    const edgeMap = new Map<string, boolean[]>();
                    for (let t = 0; t < nt; t++) {
                        const i0 = indices[3 * t];
                        const i1 = indices[3 * t + 1];
                        const i2 = indices[3 * t + 2];
                        const vs = [quantize(i0), quantize(i1), quantize(i2)];
                        for (let e = 0; e < 3; e++) {
                            const u = vs[e];
                            const v = vs[(e + 1) % 3];
                            const fwd = u < v;
                            const key = fwd ? `${u}|${v}` : `${v}|${u}`;
                            let arr = edgeMap.get(key);
                            if (!arr) {
                                arr = [];
                                edgeMap.set(key, arr);
                            }
                            arr.push(fwd);
                        }

                        const x0 = positions[3 * i0], y0 = positions[3 * i0 + 1], z0 = positions[3 * i0 + 2];
                        const x1 = positions[3 * i1], y1 = positions[3 * i1 + 1], z1 = positions[3 * i1 + 2];
                        const x2 = positions[3 * i2], y2 = positions[3 * i2 + 1], z2 = positions[3 * i2 + 2];
                        vol6 += x0 * (y1 * z2 - y2 * z1) - y0 * (x1 * z2 - x2 * z1) + z0 * (x1 * y2 - x2 * y1);
                    }

                    for (const dirs of edgeMap.values()) {
                        if (dirs.length === 2 && dirs[0] === dirs[1]) {
                            totalBadEdges++;
                        }
                    }
                }
                expect(vol6).toBeGreaterThan(0);
            } finally {
                kernel.lifecycle.disposeHandle(h);
            }
        }

        expect(totalBadEdges).toBe(0);
    });
});
