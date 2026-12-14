import { getKernel, RawHandle } from '../../../src/kernel/index';

const kernel = getKernel();

function disposeAll(handles: RawHandle[]) {
    for (const h of handles) {
        kernel.lifecycle.disposeHandle(h);
    }
}

beforeAll(() => {
    kernel.lifecycle.init();
});

describe('Untested SMLib KernelResult methods', () => {
    describe('kernel.queries.getBoundingBox', () => {
        test('returns accurate bounding box for unit/scaled box', () => {
            const created: RawHandle[] = [];
            try {
                const res = kernel.primitives.createBox({ center: [1, -2, 3], size: [4, 6, 2] });
                expect(res.ok).toBe(true);
                if (!res.ok) return;
                created.push(res.value);

                const bbox = kernel.queries.getBoundingBox(res.value);
                expect(bbox.ok).toBe(true);
                if (!bbox.ok) return;
                const [minX, minY, minZ, maxX, maxY, maxZ] = bbox.value;
                expect(minX).toBeCloseTo(-1, 4);
                expect(minY).toBeCloseTo(-5, 4);
                expect(minZ).toBeCloseTo(2, 4);
                expect(maxX).toBeCloseTo(3, 4);
                expect(maxY).toBeCloseTo(1, 4);
                expect(maxZ).toBeCloseTo(4, 4);
            } finally {
                disposeAll(created);
            }
        });

        test.each([
            { name: 'cylinder', make: () => kernel.primitives.createCylinder({ origin: [0, 0, 0], axis: [0, 0, 1], radius: 2, height: 5 }), expected: [-2, -2, 0, 2, 2, 5] },
            { name: 'sphere', make: () => kernel.primitives.createSphere({ center: [1, 2, 3], radius: 1.5 }), expected: [-0.5, 0.5, 1.5, 2.5, 3.5, 4.5] },
        ])('returns accurate bounding box for $name', ({ make, expected }) => {
            const created: RawHandle[] = [];
            try {
                const res = make();
                expect(res.ok).toBe(true);
                if (!res.ok) return;
                created.push(res.value);

                const bbox = kernel.queries.getBoundingBox(res.value);
                expect(bbox.ok).toBe(true);
                if (!bbox.ok) return;
                const [minX, minY, minZ, maxX, maxY, maxZ] = bbox.value;
                expect(minX).toBeCloseTo(expected[0], 3);
                expect(minY).toBeCloseTo(expected[1], 3);
                expect(minZ).toBeCloseTo(expected[2], 3);
                expect(maxX).toBeCloseTo(expected[3], 3);
                expect(maxY).toBeCloseTo(expected[4], 3);
                expect(maxZ).toBeCloseTo(expected[5], 3);
            } finally {
                disposeAll(created);
            }
        });
    });

    describe('kernel.solids.curveSweep', () => {
        test.each([
            { label: 'capped straight sweep', capEnds: true, length: 6, radius: 1 },
            { label: 'uncapped straight sweep', capEnds: false, length: 4, radius: 0.75 },
        ])('$label along line path produces valid geometry', ({ capEnds, length, radius }) => {
            const created: RawHandle[] = [];
            try {
                const profile = kernel.curves.createCircle({ center: [0, 0, 0], normal: [0, 0, 1], radius });
                expect(profile.ok).toBe(true);
                if (!profile.ok) return;
                created.push(profile.value);

                const path = kernel.curves.createLine({ start: [0, 0, 0], end: [0, 0, length] });
                expect(path.ok).toBe(true);
                if (!path.ok) return;
                created.push(path.value);

                const swept = kernel.solids.curveSweep({
                    profileHandles: [profile.value],
                    pathHandle: path.value,
                    capEnds,
                });
                expect(swept.ok).toBe(true);
                if (!swept.ok) return;
                created.push(swept.value.handle);

                const bbox = kernel.queries.getBoundingBox(swept.value.handle);
                expect(bbox.ok).toBe(true);
                if (bbox.ok) {
                    expect(bbox.value[5] - bbox.value[2]).toBeCloseTo(length, 2);
                }

                const props = kernel.queries.computeMassProperties(swept.value.handle);
                expect(props.ok).toBe(true);
                if (props.ok) {
                    if (capEnds) {
                        expect(props.value.isClosed).toBe(true);
                        expect(props.value.faceCount).toBe(3);
                        expect(props.value.volume).toBeCloseTo(Math.PI * radius * radius * length, 1);
                    } else {
                        expect(props.value.isClosed).toBe(false);
                        expect(props.value.faceCount).toBe(1);
                        expect(props.value.volume).toBeCloseTo(0, 4);
                        expect(props.value.surfaceArea).toBeCloseTo(2 * Math.PI * radius * length, 1);
                    }
                }
            } finally {
                disposeAll(created);
            }
        });
    });

    describe('kernel.solids.draftExtrude', () => {
        test.each([
            { label: 'zero draft angle (straight cylinder)', height: 5, draftAngleDeg: 0, capEnds: true },
            { label: 'positive inward draft angle', height: 4, draftAngleDeg: 10, capEnds: true },
            { label: 'negative outward draft angle', height: 4, draftAngleDeg: -10, capEnds: true },
            { label: 'uncapped positive draft', height: 3, draftAngleDeg: 5, capEnds: false },
        ])('$label produces expected solid/shell', ({ height, draftAngleDeg, capEnds }) => {
            const created: RawHandle[] = [];
            try {
                const profile = kernel.curves.createCircle({ center: [0, 0, 0], normal: [0, 0, 1], radius: 2 });
                expect(profile.ok).toBe(true);
                if (!profile.ok) return;
                created.push(profile.value);

                const extruded = kernel.solids.draftExtrude({
                    profileHandles: [profile.value],
                    height,
                    draftAngleDeg,
                    capEnds,
                });
                expect(extruded.ok).toBe(true);
                if (!extruded.ok) return;
                created.push(extruded.value.handle);

                const bbox = kernel.queries.getBoundingBox(extruded.value.handle);
                expect(bbox.ok).toBe(true);
                if (bbox.ok) {
                    expect(bbox.value[5] - bbox.value[2]).toBeCloseTo(height, 2);
                }

                if (capEnds) {
                    const props = kernel.queries.computeMassProperties(extruded.value.handle);
                    expect(props.ok).toBe(true);
                    if (props.ok) {
                        expect(props.value.volume).toBeGreaterThan(0);
                        if (draftAngleDeg === 0) {
                            expect(props.value.volume).toBeCloseTo(Math.PI * 4 * height, 1);
                        }
                    }
                }
            } finally {
                disposeAll(created);
            }
        });
    });

    describe('kernel.solids.offsetBrep', () => {
        test.each([
            { label: 'outward offset (+0.25)', distance: 0.25, expectedMinVolume: 27 },
            { label: 'inward offset (-0.2)', distance: -0.2, expectedMaxVolume: 27 },
        ])('$label on 3x3x3 box changes volume in expected direction', ({ distance, expectedMinVolume, expectedMaxVolume }) => {
            const created: RawHandle[] = [];
            try {
                const box = kernel.primitives.createBox({ center: [0, 0, 0], size: [3, 3, 3] });
                expect(box.ok).toBe(true);
                if (!box.ok) return;
                created.push(box.value);

                const offsetRes = kernel.solids.offsetBrep({ handle: box.value, distance });
                expect(offsetRes.ok).toBe(true);
                if (!offsetRes.ok) return;
                created.push(offsetRes.value.handle);

                const props = kernel.queries.computeMassProperties(offsetRes.value.handle);
                expect(props.ok).toBe(true);
                if (props.ok) {
                    expect(props.value.volume).toBeGreaterThan(0);
                    if (expectedMinVolume !== undefined) {
                        expect(props.value.volume).toBeGreaterThan(expectedMinVolume);
                    }
                    if (expectedMaxVolume !== undefined) {
                        expect(props.value.volume).toBeLessThan(expectedMaxVolume);
                    }
                }
            } finally {
                disposeAll(created);
            }
        });
    });
    describe('kernel.solids.cutBrep', () => {
        test('plane cut splits 4x4x4 box into valid half-volume BRep', () => {
            const created: RawHandle[] = [];
            try {
                const box = kernel.primitives.createBox({ center: [0, 0, 0], size: [4, 4, 4] });
                expect(box.ok).toBe(true);
                if (!box.ok) return;
                created.push(box.value);

                expect(kernel.solids.cutBrep).toBeDefined();
                const cutRes = kernel.solids.cutBrep!({
                    target: box.value,
                    planeOrigin: [0, 0, 0],
                    planeNormal: [1, 0, 0],
                });
                expect(cutRes.ok).toBe(true);
                if (!cutRes.ok) return;
                created.push(cutRes.value.handle);

                const props = kernel.queries.computeMassProperties(cutRes.value.handle);
                expect(props.ok).toBe(true);
                if (props.ok) {
                    // Native CutBrepByPlaneOp caps and stitches open planar cuts into a 6-face closed manifold solid.
                    expect(props.value.faceCount).toBe(6);
                    expect(props.value.surfaceArea).toBeCloseTo(64, 1);
                    expect(props.value.volume).toBeCloseTo(32, 1);
                    expect(props.value.isManifold).toBe(true);
                    expect(props.value.centroid[0]).toBeCloseTo(-1, 2);
                    expect(props.value.boundingBox[0]).toBeCloseTo(-2, 2);
                    expect(props.value.boundingBox[3]).toBeCloseTo(0, 2);
                    expect(props.value.isClosed).toBe(true);
                    expect(props.value.volume).toBeCloseTo(32, 1);
                }
            } finally {
                disposeAll(created);
            }
        });

        test('cutter BRep cut produces valid split result', () => {
            const created: RawHandle[] = [];
            try {
                const box = kernel.primitives.createBox({ center: [0, 0, 0], size: [4, 4, 4] });
                const cutter = kernel.primitives.createBox({ center: [2, 0, 0], size: [4, 6, 6] });
                expect(box.ok && cutter.ok).toBe(true);
                if (!box.ok || !cutter.ok) return;
                created.push(box.value, cutter.value);

                const cutRes = kernel.solids.cutBrep!({
                    target: box.value,
                    cutter: cutter.value,
                });
                expect(cutRes.ok).toBe(true);
                if (!cutRes.ok) return;
                created.push(cutRes.value.handle);

                const props = kernel.queries.computeMassProperties(cutRes.value.handle);
                expect(props.ok).toBe(true);
                if (props.ok) {
                    expect(props.value.volume).toBeGreaterThan(0);
                    expect(props.value.volume).toBeLessThan(64);
                    expect(props.value.isClosed).toBe(true);
                }
            } finally {
                disposeAll(created);
            }
        });
    });

    describe('kernel.solids.createPlanarRegion', () => {
        test('creates planar region from outer rectangle loop without holes', () => {
            const created: RawHandle[] = [];
            try {
                const outer = kernel.curves.createRectangle({
                    center: [0, 0, 0],
                    normal: [0, 0, 1],
                    xAxis: [1, 0, 0],
                    width: 6,
                    height: 4,
                });
                expect(outer.ok).toBe(true);
                if (!outer.ok) return;
                created.push(outer.value);

                expect(kernel.solids.createPlanarRegion).toBeDefined();
                const region = kernel.solids.createPlanarRegion!({
                    planeOrigin: [0, 0, 0],
                    planeNormal: [0, 0, 1],
                    outerLoopCurves: [outer.value],
                });
                expect(region.ok).toBe(true);
                if (!region.ok) return;
                created.push(region.value.handle);

                const props = kernel.queries.computeMassProperties(region.value.handle);
                expect(props.ok).toBe(true);
                if (props.ok) {
                    expect(props.value.surfaceArea).toBeCloseTo(24, 1);
                    expect(props.value.faceCount).toBe(1);
                }
            } finally {
                disposeAll(created);
            }
        });

        test('creates planar region with inner circular hole subtracting area accurately', () => {
            const created: RawHandle[] = [];
            try {
                const outer = kernel.curves.createRectangle({
                    center: [0, 0, 0],
                    normal: [0, 0, 1],
                    xAxis: [1, 0, 0],
                    width: 10,
                    height: 10,
                });
                const hole = kernel.curves.createCircle({
                    center: [0, 0, 0],
                    normal: [0, 0, 1],
                    radius: 2,
                });
                expect(outer.ok && hole.ok).toBe(true);
                if (!outer.ok || !hole.ok) return;
                created.push(outer.value, hole.value);

                const region = kernel.solids.createPlanarRegion!({
                    planeOrigin: [0, 0, 0],
                    planeNormal: [0, 0, 1],
                    outerLoopCurves: [outer.value],
                    innerHoleLoops: [[hole.value]],
                });
                expect(region.ok).toBe(true);
                if (!region.ok) return;
                created.push(region.value.handle);

                const props = kernel.queries.computeMassProperties(region.value.handle);
                expect(props.ok).toBe(true);
                if (props.ok) {
                    const expectedArea = 100 - Math.PI * 4;
                    expect(props.value.surfaceArea).toBeCloseTo(expectedArea, 1);
                    expect(props.value.faceCount).toBe(1);
                }
            } finally {
                disposeAll(created);
            }
        });
    });

    describe('kernel.lifecycle.transformHandle (curves)', () => {
        test('translates, rotates, and non-uniformly scales a curve handle', () => {
            const created: RawHandle[] = [];
            try {
                const line = kernel.curves.createLine({ start: [0, 0, 0], end: [2, 0, 0] });
                expect(line.ok).toBe(true);
                if (!line.ok) return;
                created.push(line.value);

                // Column-major 4x4: rotate +90deg around Z, scale (2, 1, 1) before rotation -> x'=-y, y'=2x, translate (1, 3, 5)
                const mat: [
                    number, number, number, number,
                    number, number, number, number,
                    number, number, number, number,
                    number, number, number, number,
                ] = [
                    0, 2, 0, 0,
                    -1, 0, 0, 0,
                    0, 0, 1, 0,
                    1, 3, 5, 1,
                ];
                const xform = kernel.lifecycle.transformHandle(line.value, mat);
                expect(xform.ok).toBe(true);
                if (!xform.ok) return;
                created.push(xform.value);

                const sampled = kernel.curves.sampleCurve({ handle: xform.value, chordTolerance: 0.05 });
                expect(sampled.ok).toBe(true);
                if (!sampled.ok) return;
                const pts = sampled.value.positions;
                expect(pts.length).toBeGreaterThanOrEqual(6);
                // Start point (0,0,0) -> (1, 3, 5)
                expect(pts[0]).toBeCloseTo(1, 3);
                expect(pts[1]).toBeCloseTo(3, 3);
                expect(pts[2]).toBeCloseTo(5, 3);
                // End point (2,0,0) -> (1, 3 + 4, 5) = (1, 7, 5)
                const n = pts.length;
                expect(pts[n - 3]).toBeCloseTo(1, 3);
                expect(pts[n - 2]).toBeCloseTo(7, 3);
                expect(pts[n - 1]).toBeCloseTo(5, 3);
            } finally {
                disposeAll(created);
            }
        });
    });

    describe('kernel.solids.mirrorHandle (curves)', () => {
        test('mirrors a 3D line and a circle across an offset plane', () => {
            const created: RawHandle[] = [];
            try {
                const line = kernel.curves.createLine({ start: [0, 0, 0], end: [1, 2, 3] });
                expect(line.ok).toBe(true);
                if (!line.ok) return;
                created.push(line.value);

                const mirLine = kernel.solids.mirrorHandle({
                    handle: line.value,
                    planeOrigin: [0, 0, 0],
                    planeNormal: [0, 1, 0],
                });
                expect(mirLine.ok).toBe(true);
                if (!mirLine.ok) return;
                expect(mirLine.value.handle.kind).toBe('curve');
                created.push(mirLine.value.handle);

                const sampledLine = kernel.curves.sampleCurve({ handle: mirLine.value.handle, chordTolerance: 0.05 });
                expect(sampledLine.ok).toBe(true);
                if (!sampledLine.ok) return;
                const lpts = sampledLine.value.positions;
                expect(lpts[0]).toBeCloseTo(0, 3);
                expect(lpts[1]).toBeCloseTo(0, 3);
                expect(lpts[2]).toBeCloseTo(0, 3);
                const ln = lpts.length;
                expect(lpts[ln - 3]).toBeCloseTo(1, 3);
                expect(lpts[ln - 2]).toBeCloseTo(-2, 3);
                expect(lpts[ln - 1]).toBeCloseTo(3, 3);

                const circle = kernel.curves.createCircle({ center: [5, 1, 0], normal: [0, 0, 1], radius: 1 });
                expect(circle.ok).toBe(true);
                if (!circle.ok) return;
                created.push(circle.value);

                const mirCircle = kernel.solids.mirrorHandle({
                    handle: circle.value,
                    planeOrigin: [10, 0, 0],
                    planeNormal: [1, 0, 0],
                });
                expect(mirCircle.ok).toBe(true);
                if (!mirCircle.ok) return;
                expect(mirCircle.value.handle.kind).toBe('curve');
                created.push(mirCircle.value.handle);

                const sampledCircle = kernel.curves.sampleCurve({ handle: mirCircle.value.handle, chordTolerance: 0.001 });
                expect(sampledCircle.ok).toBe(true);
                if (!sampledCircle.ok) return;
                const cpts = sampledCircle.value.positions;
                let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                for (let i = 0; i < cpts.length; i += 3) {
                    minX = Math.min(minX, cpts[i]);
                    maxX = Math.max(maxX, cpts[i]);
                    minY = Math.min(minY, cpts[i + 1]);
                    maxY = Math.max(maxY, cpts[i + 1]);
                }
                expect(minX).toBeCloseTo(14, 2);
                expect(maxX).toBeCloseTo(16, 2);
                expect(minY).toBeCloseTo(0, 2);
                expect(maxY).toBeCloseTo(2, 2);
            } finally {
                disposeAll(created);
            }
        });
    });

    describe('kernel.solids.imprintBrep', () => {
        test('imprints a sheet tool onto a single face of a unit box (6 -> 7 faces, volume preserved)', () => {
            const created: RawHandle[] = [];
            try {
                const box = kernel.primitives.createBox({ center: [0.5, 0.5, 0.5], size: [1, 1, 1] });
                expect(box.ok).toBe(true);
                if (!box.ok) return;
                created.push(box.value);

                const line = kernel.curves.createLine({ start: [-2, -2, -0.05], end: [2, 2, -0.05] });
                expect(line.ok).toBe(true);
                if (!line.ok) return;
                created.push(line.value);

                const sheet = kernel.solids.extrude({
                    profileHandle: line.value,
                    direction: [0, 0, 1],
                    distance: 0.1,
                    capEnds: false,
                });
                expect(sheet.ok).toBe(true);
                if (!sheet.ok) return;
                created.push(sheet.value.handle);

                expect(kernel.solids.imprintBrep).toBeDefined();
                const imprinted = kernel.solids.imprintBrep!({ target: box.value, tool: sheet.value.handle });
                expect(imprinted.ok).toBe(true);
                if (!imprinted.ok) return;
                created.push(imprinted.value.handle);

                const props = kernel.queries.computeMassProperties(imprinted.value.handle);
                expect(props.ok).toBe(true);
                if (props.ok) {
                    expect(props.value.faceCount).toBe(7);
                    expect(props.value.volume).toBeCloseTo(1.0, 4);
                    expect(props.value.surfaceArea).toBeCloseTo(6.0, 4);
                    expect(props.value.isClosed).toBe(true);
                }
            } finally {
                disposeAll(created);
            }
        });
    });
});
