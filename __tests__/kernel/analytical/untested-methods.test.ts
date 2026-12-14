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
});
