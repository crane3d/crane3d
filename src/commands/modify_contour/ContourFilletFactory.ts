import * as THREE from 'three';
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type RawHandle } from '../../kernel/index';
import { GeometryFactory, ValidationError } from '../../command/GeometryFactory';
import { CornerAngle } from '../../util/Conversion';
import * as visual from '../../visual_model/VisualModel';

export interface FilletCurveParams {
    cornerAngles: CornerAngle[];
    radiuses: number[];
}

export interface SegmentAngle {
    origin: THREE.Vector3;
    normal: THREE.Vector3;
}

export function extractContourVertices(handle: HandleRef): { vertices: THREE.Vector3[]; isClosed: boolean } {
    const cpRes = getKernel().curves.getCurveControlPoints({ handle: handle.raw });
    if (!cpRes.ok) return { vertices: [], isClosed: false };

    const raw: THREE.Vector3[] = [];
    for (const pt of cpRes.value.points) {
        const v = new THREE.Vector3(pt[0], pt[1], pt[2]);
        if (raw.length === 0 || v.distanceTo(raw[raw.length - 1]) > 1e-5) {
            raw.push(v);
        }
    }
    const isClosed = cpRes.value.isClosed;
    if (isClosed && raw.length > 1 && raw[0].distanceTo(raw[raw.length - 1]) < 1e-4) {
        raw.pop();
    }
    return { vertices: raw, isClosed };
}

export function buildCurveFromVertices(vertices: THREE.Vector3[], isClosed: boolean): HandleRef {
    const kernel = getKernel();
    const segHandles: RawHandle[] = [];
    const segCount = isClosed ? vertices.length : vertices.length - 1;
    for (let i = 0; i < segCount; i++) {
        const a = vertices[i];
        const b = vertices[(i + 1) % vertices.length];
        if (a.distanceTo(b) < 1e-6) continue;
        const res = kernel.curves.createLine({
            start: [a.x, a.y, a.z],
            end: [b.x, b.y, b.z],
        });
        if (!res.ok) {
            for (const h of segHandles) kernel.lifecycle.disposeHandle(h);
            throw new ValidationError(res.error.message);
        }
        segHandles.push(res.value);
    }
    if (segHandles.length === 0) throw new ValidationError('No valid segments to build curve');
    if (segHandles.length === 1) {
        return new HandleRef(segHandles[0], (h) => { kernel.lifecycle.disposeHandle(h); });
    }
    const joined = kernel.curves.joinCurves({ handles: segHandles, tolerance: 1e-3 });
    for (const h of segHandles) kernel.lifecycle.disposeHandle(h);
    if (!joined.ok) throw new ValidationError(joined.error.message);
    return new HandleRef(joined.value, (h) => { kernel.lifecycle.disposeHandle(h); });
}

export class ContourFilletFactory extends GeometryFactory {
    radiuses: number[] = [];

    private _handle?: HandleRef;
    private _vertices: THREE.Vector3[] = [];
    private _isClosed = false;

    async calculate() {
        const { _vertices: verts, _isClosed: isClosed, radiuses } = this;
        if (verts.length < 3) throw new ValidationError('Not enough vertices to fillet contour');

        const kernel = getKernel();
        return getKernelQueue().enqueue(() => {
            const n = verts.length;
            const segCount = isClosed ? n : n - 1;
            const segHandles: RawHandle[] = [];
            const ownedHandles: RawHandle[] = [];

            const cleanup = () => {
                for (const h of ownedHandles) kernel.lifecycle.disposeHandle(h);
            };

            try {
                for (let i = 0; i < segCount; i++) {
                    const a = verts[i];
                    const b = verts[(i + 1) % n];
                    if (a.distanceTo(b) < 1e-6) {
                        throw new ValidationError('Degenerate zero-length contour segment');
                    }
                    const lineRes = kernel.curves.createLine({
                        start: [a.x, a.y, a.z],
                        end: [b.x, b.y, b.z],
                    });
                    if (!lineRes.ok) throw new ValidationError(lineRes.error.message);
                    segHandles.push(lineRes.value);
                    ownedHandles.push(lineRes.value);
                }

                // Corner ci corresponds to vertex idx:
                // - open contour: idx = 1 .. n - 2, between segment (idx - 1) and segment idx
                // - closed contour: idx = 0 .. n - 1, between segment (idx - 1 + n) % n and segment idx
                const cornerCount = isClosed ? n : n - 2;
                const filletArcs: (RawHandle | undefined)[] = new Array(cornerCount).fill(undefined);

                for (let ci = 0; ci < cornerCount; ci++) {
                    const r = radiuses[ci] ?? 0;
                    if (r <= 1e-6) continue;

                    const prevSegIdx = isClosed ? (ci - 1 + segCount) % segCount : ci;
                    const nextSegIdx = isClosed ? ci : ci + 1;

                    const filletRes = kernel.curves.filletCurves({
                        curve1: segHandles[prevSegIdx],
                        curve2: segHandles[nextSegIdx],
                        radius: r,
                        trim: true,
                        join: false,
                    });
                    if (!filletRes.ok) continue;

                    const { filletHandle, trimmedHandle1, trimmedHandle2 } = filletRes.value;
                    ownedHandles.push(filletHandle);
                    filletArcs[ci] = filletHandle;

                    if (trimmedHandle1) {
                        ownedHandles.push(trimmedHandle1);
                        segHandles[prevSegIdx] = trimmedHandle1;
                    }
                    if (trimmedHandle2) {
                        ownedHandles.push(trimmedHandle2);
                        segHandles[nextSegIdx] = trimmedHandle2;
                    }
                }

                const orderedPieces: RawHandle[] = [];
                if (isClosed) {
                    for (let i = 0; i < segCount; i++) {
                        if (filletArcs[i]) orderedPieces.push(filletArcs[i]!);
                        orderedPieces.push(segHandles[i]);
                    }
                } else {
                    orderedPieces.push(segHandles[0]);
                    for (let ci = 0; ci < cornerCount; ci++) {
                        if (filletArcs[ci]) orderedPieces.push(filletArcs[ci]!);
                        orderedPieces.push(segHandles[ci + 1]);
                    }
                }

                const joined = kernel.curves.joinCurves({ handles: orderedPieces, tolerance: 1e-3 });
                if (!joined.ok) throw new ValidationError(joined.error.message);
                const resultHandle = joined.value;
                cleanup();
                return new HandleRef(resultHandle, (h) => { kernel.lifecycle.disposeHandle(h); }) as unknown as gk.SpaceInstance;
            } catch (e) {
                cleanup();
                throw e;
            }
        });
    }

    private _contour!: gk.Contour3D;
    get contour(): gk.Contour3D { return this._contour; }
    set contour(inst: gk.Contour3D | gk.SpaceInstance | visual.SpaceInstance<visual.Curve3D> | HandleRef) {
        if (inst instanceof visual.SpaceInstance) {
            this.originalItem = inst;
            this._handle = this.db.lookupHandle?.(inst);
        } else if (inst instanceof HandleRef) {
            this._handle = inst;
        } else {
            this._contour = inst as gk.Contour3D;
        }

        if (this._handle) {
            const { vertices, isClosed } = extractContourVertices(this._handle);
            this._vertices = vertices;
            this._isClosed = isClosed;
            const cornerCount = isClosed ? vertices.length : Math.max(0, vertices.length - 2);
            this.radiuses = new Array<number>(cornerCount).fill(0);
        }
    }

    private _controlPoints: visual.ControlPoint[] = [];
    get controlPoints() { return this._controlPoints; }
    set controlPoints(controlPoints: visual.ControlPoint[]) {
        this._controlPoints = controlPoints;
    }

    get cornerAngles(): CornerAngle[] {
        const { _vertices: verts, _isClosed: isClosed, _controlPoints: controlPoints } = this;
        const allCorners = new Map<number, CornerAngle>();
        const n = verts.length;
        const startIdx = isClosed ? 0 : 1;
        const endIdx = isClosed ? n : n - 1;
        let cornerIndex = 0;

        for (let i = startIdx; i < endIdx; i++) {
            const prev = verts[(i - 1 + n) % n];
            const curr = verts[i];
            const next = verts[(i + 1) % n];
            const v1 = prev.clone().sub(curr).normalize();
            const v2 = next.clone().sub(curr).normalize();
            const tau = v1.clone().add(v2);
            if (tau.lengthSq() > 1e-8) tau.normalize();
            else tau.set(0, 1, 0);
            const axis = new THREE.Vector3().crossVectors(v1, v2);
            if (axis.lengthSq() > 1e-8) axis.normalize();
            else axis.set(0, 0, 1);
            const angle = Math.acos(Math.max(-1, Math.min(1, v1.dot(v2))));
            allCorners.set(i, { index: cornerIndex++, origin: curr.clone(), tau, axis, angle });
        }

        if (controlPoints.length > 0) {
            const result: CornerAngle[] = [];
            for (const point of controlPoints) {
                const c = allCorners.get(point.index);
                if (c) result.push(c);
            }
            return result;
        }
        return [...allCorners.values()];
    }

    private _original!: visual.SpaceInstance<visual.Curve3D>;
    set originalItem(original: visual.SpaceInstance<visual.Curve3D>) { this._original = original; }
    get originalItem() { return this._original; }
}
