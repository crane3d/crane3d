import { getKernel, RawHandle } from '../../../src/kernel';

describe('T2.3 Analytical Solid Features & Booleans', () => {
    const handles: RawHandle[] = [];

    afterEach(() => {
        const kernel = getKernel();
        for (const h of handles.splice(0)) {
            kernel.lifecycle.disposeHandle(h);
        }
    });

    it('10x10x10 box minus centered 4x4x10 through-hole yields V = 840, watertight manifold', () => {
        const kernel = getKernel();
        const outer = kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 10, 10] });
        const hole = kernel.primitives.createBox({ center: [0, 0, 0], size: [4, 4, 12] });
        expect(outer.ok && hole.ok).toBe(true);
        if (!outer.ok || !hole.ok) return;
        handles.push(outer.value, hole.value);

        const sub = kernel.solids.booleanSubtract({ target: outer.value, tools: [hole.value] });
        expect(sub.ok).toBe(true);
        if (!sub.ok) return;
        handles.push(sub.value.handle);

        const props = kernel.queries.computeMassProperties(sub.value.handle);
        expect(props.ok).toBe(true);
        if (!props.ok) return;

        expect(Math.abs(props.value.volume - 840.0)).toBeLessThan(1e-2);
        expect(props.value.isClosed).toBe(true);
        expect(props.value.isManifold).toBe(true);
        // With a through-hole (genus 1), top & bottom faces have inner loops (2 inner loops)
        // Euler-Poincare: V - E + F - innerLoops = 2(1 - G) = 0 -> V - E + F = 2 (with 2 holes) or 0 (if split)
        const euler = props.value.vertexCount - props.value.edgeCount + props.value.faceCount;
        expect([0, 2]).toContain(euler);
    });

    it('two 10^3 boxes overlapping by 5 along X: Union=1500, Subtract=500, Intersect=500', () => {
        const kernel = getKernel();
        const boxA = kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 10, 10] });
        const boxB = kernel.primitives.createBox({ center: [5, 0, 0], size: [10, 10, 10] });
        expect(boxA.ok && boxB.ok).toBe(true);
        if (!boxA.ok || !boxB.ok) return;
        handles.push(boxA.value, boxB.value);

        const u = kernel.solids.booleanUnion({ target: boxA.value, tools: [boxB.value] });
        const s = kernel.solids.booleanSubtract({ target: boxA.value, tools: [boxB.value] });
        const i = kernel.solids.booleanIntersect({ target: boxA.value, tools: [boxB.value] });
        expect(u.ok && s.ok && i.ok).toBe(true);
        if (!u.ok || !s.ok || !i.ok) return;
        handles.push(u.value.handle, s.value.handle, i.value.handle);

        const uProps = kernel.queries.computeMassProperties(u.value.handle);
        const sProps = kernel.queries.computeMassProperties(s.value.handle);
        const iProps = kernel.queries.computeMassProperties(i.value.handle);
        expect(uProps.ok && sProps.ok && iProps.ok).toBe(true);
        if (!uProps.ok || !sProps.ok || !iProps.ok) return;

        expect(Math.abs(uProps.value.volume - 1500.0)).toBeLessThan(1e-2);
        expect(Math.abs(sProps.value.volume - 500.0)).toBeLessThan(1e-2);
        expect(Math.abs(iProps.value.volume - 500.0)).toBeLessThan(1e-2);
    });

    it('extruding radius-5 circle along Z by height 10 yields V = 250*pi (~785.398)', () => {
        const kernel = getKernel();
        const circle = kernel.curves.createCircle({ center: [0, 0, 0], normal: [0, 0, 1], radius: 5 });
        expect(circle.ok).toBe(true);
        if (!circle.ok) return;
        handles.push(circle.value);

        const ext = kernel.solids.extrude({
            profileHandle: circle.value,
            direction: [0, 0, 1],
            distance: 10,
            capEnds: true,
        });
        expect(ext.ok).toBe(true);
        if (!ext.ok) return;
        handles.push(ext.value.handle);

        const props = kernel.queries.computeMassProperties(ext.value.handle);
        expect(props.ok).toBe(true);
        if (!props.ok) return;
        expect(Math.abs(props.value.volume - 250 * Math.PI)).toBeLessThan(1e-1);
        expect(props.value.isClosed).toBe(true);
    });

    it('revolve and mirrorHandle produce accurate volume and reflected centroid', () => {
        const kernel = getKernel();
        // Revolve a 2x4 rectangle offset from Y axis by 360 degrees -> hollow cylinder / washer
        const rect = kernel.curves.createRectangle({
            center: [5, 0, 0],
            normal: [0, 0, 1],
            xAxis: [1, 0, 0],
            width: 2,
            height: 4,
        });
        expect(rect.ok).toBe(true);
        if (!rect.ok) return;
        handles.push(rect.value);

        const rev = kernel.solids.revolve({
            profileHandle: rect.value,
            axisOrigin: [0, 0, 0],
            axisDir: [0, 1, 0],
            angleRad: 2 * Math.PI,
        });
        expect(rev.ok).toBe(true);
        if (rev.ok) {
            handles.push(rev.value.handle);
            const rProps = kernel.queries.computeMassProperties(rev.value.handle);
            expect(rProps.ok).toBe(true);
            if (rProps.ok) {
                // Pappus centroid theorem: V = area * 2*pi*R = (2*4) * 2*pi*5 = 80*pi ~ 251.327
                expect(Math.abs(rProps.value.volume - 80 * Math.PI)).toBeLessThan(1.0);
            }
        }

        // Mirror box at (+10, 0, 0) across YZ plane (origin 0, normal [1,0,0]) -> centroid at (-10, 0, 0)
        const box = kernel.primitives.createBox({ center: [10, 0, 0], size: [4, 4, 4] });
        expect(box.ok).toBe(true);
        if (!box.ok) return;
        handles.push(box.value);

        const mirrored = kernel.solids.mirrorHandle({
            handle: box.value,
            planeOrigin: [0, 0, 0],
            planeNormal: [1, 0, 0],
        });
        expect(mirrored.ok).toBe(true);
        if (!mirrored.ok) return;
        handles.push(mirrored.value.handle);

        const mProps = kernel.queries.computeMassProperties(mirrored.value.handle);
        expect(mProps.ok).toBe(true);
        if (!mProps.ok) return;
        expect(Math.abs(mProps.value.volume - 64.0)).toBeLessThan(1e-2);
        expect(mProps.value.centroid[0]).toBeCloseTo(-10.0, 3);
    });
});
