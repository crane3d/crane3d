import {
    getKernel,
    MockKernel,
    setKernelForTesting,
    SmlibKernel,
    type IKernel,
    type KernelResult,
} from '../../../src/kernel';

function unwrap<T>(res: KernelResult<T>): T {
    if (!res.ok) {
        throw new Error(`Kernel call failed (${res.error.code} in ${res.error.operation}): ${res.error.message}`);
    }
    return res.value;
}

describe('SMLib analytical primitive geometry', () => {
    let kernel: IKernel;

    beforeAll(() => {
        setKernelForTesting(new SmlibKernel());
        kernel = getKernel();
        const init = unwrap(kernel.lifecycle.init());
        expect(init.version).toBeTruthy();
    });

    afterEach(() => {
        unwrap(kernel.lifecycle.disposeAll());
    });

    afterAll(() => {
        setKernelForTesting(null);
    });

    test('Box(10, 20, 30) matches analytical volume, surface area, and Euler characteristic', () => {
        const handle = unwrap(kernel.primitives.createBox({ center: [0, 0, 0], size: [10, 20, 30] }));
        const props = unwrap(kernel.queries.computeMassProperties(handle));

        expect(Math.abs(props.volume - 6000)).toBeLessThan(1e-3);
        expect(Math.abs(props.surfaceArea - 2200)).toBeLessThan(1e-3);
        expect(props.faceCount).toBe(6);
        expect(props.edgeCount).toBe(12);
        expect(props.vertexCount).toBe(8);
        expect(props.isClosed).toBe(true);
        expect(props.isManifold).toBe(true);
        // Euler characteristic V - E + F = 2 for genus-0 closed solid
        expect(props.vertexCount - props.edgeCount + props.faceCount).toBe(2);

        const mesh = unwrap(kernel.tessellation.tessellate(handle, { quality: 'standard' }));
        expect(mesh.faces.length).toBe(6);
        expect(mesh.edges.length).toBe(12);
        expect(mesh.vertices.length).toBe(8);

        const faceInfo = unwrap(kernel.queries.getFaceInfo(handle, mesh.faces[0].faceId));
        expect(faceInfo.isPlanar).toBe(true);
        expect(faceInfo.surfaceType).toBe('plane');
        expect(faceInfo.area).toBeGreaterThan(0);

        const edgeInfo = unwrap(kernel.queries.getEdgeInfo(handle, mesh.edges[0].edgeId));
        expect(edgeInfo.curveType).toBe('line');
        expect(edgeInfo.length).toBeGreaterThan(0);
    });

    test('Sphere(r=5) matches analytical volume and surface area within 1e-2', () => {
        const r = 5;
        const expectedVolume = (4 / 3) * Math.PI * r * r * r; // ~523.5988
        const expectedArea = 4 * Math.PI * r * r; // ~314.1593

        const handle = unwrap(kernel.primitives.createSphere({ center: [0, 0, 0], radius: r }));
        const props = unwrap(kernel.queries.computeMassProperties(handle));

        expect(Math.abs(props.volume - expectedVolume)).toBeLessThan(1e-2);
        expect(Math.abs(props.surfaceArea - expectedArea)).toBeLessThan(1e-2);
        expect(props.isClosed).toBe(true);
        expect(props.isManifold).toBe(true);
    });

    test('Cylinder(r=4, h=10) matches analytical volume, surface area, and face count', () => {
        const r = 4;
        const h = 10;
        const expectedVolume = Math.PI * r * r * h; // 160 * pi ~ 502.6548
        const expectedArea = 2 * Math.PI * r * (r + h); // 112 * pi ~ 351.8584

        const handle = unwrap(
            kernel.primitives.createCylinder({
                origin: [0, 0, 0],
                axis: [0, 0, 1],
                radius: r,
                height: h,
            }),
        );
        const props = unwrap(kernel.queries.computeMassProperties(handle));

        expect(Math.abs(props.volume - expectedVolume)).toBeLessThan(1e-2);
        expect(Math.abs(props.surfaceArea - expectedArea)).toBeLessThan(1e-2);
        expect(props.faceCount).toBe(3);
        expect(props.isClosed).toBe(true);
        expect(props.isManifold).toBe(true);
    });

    test('Torus(R=10, r=2) matches analytical volume and surface area', () => {
        const R = 10;
        const r = 2;
        const expectedVolume = 2 * Math.PI * Math.PI * R * r * r; // 80 * pi^2 ~ 789.5684
        const expectedArea = 4 * Math.PI * Math.PI * R * r; // 80 * pi^2 ~ 789.5684

        const handle = unwrap(
            kernel.primitives.createTorus({
                center: [0, 0, 0],
                axis: [0, 0, 1],
                majorRadius: R,
                minorRadius: r,
            }),
        );
        const props = unwrap(kernel.queries.computeMassProperties(handle));

        expect(Math.abs(props.volume - expectedVolume)).toBeLessThan(1e-1);
        expect(Math.abs(props.surfaceArea - expectedArea)).toBeLessThan(1e-1);
        expect(props.isClosed).toBe(true);
        expect(props.isManifold).toBe(true);
    });

    test('Cone(r=4, topRadius=0, h=9) matches analytical volume', () => {
        const r = 4;
        const h = 9;
        const expectedVolume = (1 / 3) * Math.PI * r * r * h; // 48 * pi ~ 150.7964

        const handle = unwrap(
            kernel.primitives.createCone({
                origin: [0, 0, 0],
                axis: [0, 0, 1],
                bottomRadius: r,
                topRadius: 0,
                height: h,
            }),
        );
        const props = unwrap(kernel.queries.computeMassProperties(handle));

        expect(Math.abs(props.volume - expectedVolume)).toBeLessThan(1e-1);
        expect(props.isClosed).toBe(true);
    });

    test('MockKernel provides deterministic headless box mesh and mass properties', () => {
        const mock = new MockKernel();
        setKernelForTesting(mock);
        try {
            const active = getKernel();
            expect(active.backendName).toBe('mock');
            const h = unwrap(active.primitives.createBox({ center: [0, 0, 0], size: [10, 20, 30] }));
            const props = unwrap(active.queries.computeMassProperties(h));
            expect(props.volume).toBe(6000);
            expect(props.surfaceArea).toBe(2200);
            const mesh = unwrap(active.tessellation.tessellate(h, { quality: 'standard' }));
            expect(mesh.faces.length).toBe(6);
            unwrap(active.lifecycle.disposeHandle(h));
            expect(unwrap(active.lifecycle.getHandleStats()).activeBrepCount).toBe(0);
        } finally {
            setKernelForTesting(kernel);
        }
    });
});
