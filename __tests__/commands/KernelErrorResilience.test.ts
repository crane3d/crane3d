import * as THREE from 'three';
import * as fs from 'fs';
import * as path from 'path';
import {
    GeometryFactory,
    KernelOperationError,
    NoOpError,
    PhantomInfo,
    ValidationError,
} from '../../src/command/GeometryFactory';
import CylinderFactory from '../../src/commands/cylinder/CylinderFactory';
import { EditorSignals } from '../../src/editor/EditorSignals';
import { v3 } from '../../src/kernel/math';

function createStubDb(overrides: Record<string, any> = {}): any {
    return {
        addTemporaryItem: jest.fn(async () => ({
            underlying: new THREE.Object3D(),
            show: jest.fn(),
            hide: jest.fn(),
            cancel: jest.fn(),
        })),
        replaceWithTemporaryItem: jest.fn(async () => ({
            underlying: new THREE.Object3D(),
            show: jest.fn(),
            hide: jest.fn(),
            cancel: jest.fn(),
        })),
        addPhantom: jest.fn(async () => ({
            underlying: new THREE.Object3D(),
            show: jest.fn(),
            hide: jest.fn(),
            cancel: jest.fn(),
        })),
        ...overrides,
    };
}

class FailingPreviewFactory extends GeometryFactory {
    failMode: 'none' | 'kernel' | 'tessellate' = 'none';
    phantomFail = false;
    private readonly _orig = new THREE.Object3D() as any;

    get originalItem() {
        return this._orig;
    }

    async calculate(): Promise<any> {
        if (this.failMode === 'kernel') {
            throw new KernelOperationError('booleanSubtract failed', 'BOOLEAN_FAILED');
        }
        return { stub: true };
    }

    async calculatePhantoms(): Promise<PhantomInfo[]> {
        if (this.phantomFail) {
            throw new NoOpError();
        }
        return [];
    }
}

describe('Interactive modeling factory error resilience', () => {
    test('GeometryFactory.update absorbs KernelOperationError and TESSELLATION_FAILED without throwing uncaught rejections', async () => {
        const signals = new EditorSignals();
        const failedSpy = jest.fn();
        signals.factoryUpdateFailed.add(failedSpy);

        const tessErr = Object.assign(
            new Error('Tessellation failed (TESSELLATION_FAILED): tessellate failed with SmApiStatus=1001'),
            { isKernelError: true, code: 'TESSELLATION_FAILED' },
        );
        const db = createStubDb({
            replaceWithTemporaryItem: jest.fn(async () => {
                throw tessErr;
            }),
        });

        const factory = new FailingPreviewFactory(db, {} as any, signals);
        factory.failMode = 'tessellate';

        await expect(factory.update()).resolves.toBeUndefined();
        expect(failedSpy).toHaveBeenCalledTimes(1);
        expect(failedSpy).toHaveBeenCalledWith(tessErr);
        expect(factory.originalItem.visible).toBe(true);

        factory.failMode = 'kernel';
        await expect(factory.update()).resolves.toBeUndefined();
        expect(failedSpy).toHaveBeenCalledTimes(2);
    });

    test('GeometryFactory.update during rapid mouse drag (case updating + doPhantoms error) does not throw uncaught rejection', async () => {
        const signals = new EditorSignals();
        let resolveCalc!: (val: any) => void;

        class SlowFactory extends GeometryFactory {
            phantomShouldFail = false;
            async calculate(): Promise<any> {
                return new Promise((resolve) => {
                    resolveCalc = resolve;
                });
            }
            async calculatePhantoms(): Promise<PhantomInfo[]> {
                if (this.phantomShouldFail) {
                    throw new KernelOperationError('transient phantom failure', 'BOOLEAN_FAILED');
                }
                return [];
            }
        }

        const factory = new SlowFactory(createStubDb(), {} as any, signals);
        const firstUpdate = factory.update();

        // Wait a microtask so initial doPhantoms completes and state.step becomes 'phantoms-completed'
        await new Promise((r) => setTimeout(r, 10));

        // Simulate rapid pointermove while first calculate() is still running, with doPhantoms throwing
        factory.phantomShouldFail = true;
        await expect(factory.update()).resolves.toBeUndefined();

        // Finish first update and follow-up update cleanly
        factory.phantomShouldFail = false;
        resolveCalc({ stub: true });
        await new Promise((r) => setTimeout(r, 10));
        if (resolveCalc) resolveCalc({ stub: true });
        await expect(firstUpdate).resolves.toBeUndefined();
    });

    test('CylinderFactory rejects sub-tolerance drag dimensions with ValidationError instead of sending degenerate geometry to SMLib', async () => {
        const signals = new EditorSignals();
        const cyl = new CylinderFactory(createStubDb(), {} as any, signals);
        cyl.p0 = v3(0, 0, 0);
        cyl.p1 = v3(1e-6, 0, 0);
        cyl.p2 = v3(0, 0, 1);
        await expect(cyl.calculate()).rejects.toThrow(ValidationError);

        cyl.p1 = v3(1, 0, 0);
        cyl.p2 = v3(0, 0, 1e-6);
        await expect(cyl.calculate()).rejects.toThrow(ValidationError);
    });

    test('All modeling factories in src/commands/ tag kernel failures with KernelOperationError or ValidationError (no raw Error(res.error.message))', () => {
        const commandsDir = path.resolve(__dirname, '../../src/commands');
        const violations: string[] = [];
        const rawKernelThrow = /throw\s+new\s+Error\(\s*[A-Za-z_][A-Za-z0-9_]*\.error\.message\s*\)/;

        function walk(dir: string) {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    walk(full);
                } else if (entry.name.endsWith('Factory.ts')) {
                    const content = fs.readFileSync(full, 'utf-8');
                    const lines = content.split('\n');
                    lines.forEach((line, idx) => {
                        if (rawKernelThrow.test(line)) {
                            violations.push(`${path.relative(commandsDir, full)}:${idx + 1}: ${line.trim()}`);
                        }
                    });
                }
            }
        }

        walk(commandsDir);
        expect(violations).toEqual([]);
    });
});
