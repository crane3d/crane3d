import * as THREE from 'three';
import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type Vec3 } from '../../kernel/index';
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
    const sampleRes = getKernel().curves.sampleCurve({ handle: handle.raw, chordTolerance: 0.01 });
    if (!sampleRes.ok) return { vertices: [], isClosed: false };
    const pos = sampleRes.value.positions;
    const raw: THREE.Vector3[] = [];
    for (let i = 0; i + 2 < pos.length; i += 3) {
        const p = new THREE.Vector3(pos[i], pos[i + 1], pos[i + 2]);
        if (raw.length === 0 || p.distanceTo(raw[raw.length - 1]) > 1e-5) {
            raw.push(p);
        }
    }
    const isClosed = sampleRes.value.isClosed;
    if (isClosed && raw.length > 1 && raw[0].distanceTo(raw[raw.length - 1]) < 1e-4) {
        raw.pop();
    }
    if (raw.length <= 2) return { vertices: raw, isClosed };

    // Simplify collinear intermediate points to recover polyline corners
    const vertices: THREE.Vector3[] = [];
    const n = raw.length;
    for (let i = 0; i < n; i++) {
        if (!isClosed && (i === 0 || i === n - 1)) {
            vertices.push(raw[i]);
            continue;
        }
        const prev = raw[(i - 1 + n) % n];
        const curr = raw[i];
        const next = raw[(i + 1) % n];
        const d1 = curr.clone().sub(prev).normalize();
        const d2 = next.clone().sub(curr).normalize();
        if (d1.dot(d2) < 1 - 1e-4) {
            vertices.push(curr);
        }
    }
    return { vertices: vertices.length >= 2 ? vertices : raw, isClosed };
}

export function buildCurveFromVertices(vertices: THREE.Vector3[], isClosed: boolean): HandleRef {
    const kernel = getKernel();
    const segHandles = [];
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
            const outPts: Vec3[] = [];
            const n = verts.length;

            const cornerIndices: number[] = [];
            if (isClosed) {
                for (let i = 0; i < n; i++) cornerIndices.push(i);
            } else {
                for (let i = 1; i < n - 1; i++) cornerIndices.push(i);
            }

            const pushPt = (p: THREE.Vector3) => {
                if (outPts.length === 0 || Math.hypot(p.x - outPts[outPts.length - 1][0], p.y - outPts[outPts.length - 1][1], p.z - outPts[outPts.length - 1][2]) > 1e-6) {
                    outPts.push([p.x, p.y, p.z]);
                }
            };

            if (!isClosed) pushPt(verts[0]);

            for (let ci = 0; ci < cornerIndices.length; ci++) {
                const idx = cornerIndices[ci];
                const prev = verts[(idx - 1 + n) % n];
                const curr = verts[idx];
                const next = verts[(idx + 1) % n];
                const r = radiuses[ci] ?? 0;

                if (r <= 1e-6) {
                    pushPt(curr);
                    continue;
                }

                const v1 = prev.clone().sub(curr);
                const v2 = next.clone().sub(curr);
                const l1 = v1.length();
                const l2 = v2.length();
                if (l1 < 1e-6 || l2 < 1e-6) {
                    pushPt(curr);
                    continue;
                }
                v1.divideScalar(l1);
                v2.divideScalar(l2);
                const cosTheta = Math.max(-1, Math.min(1, v1.dot(v2)));
                const halfAngle = Math.acos(cosTheta) / 2;
                const tanHalf = Math.tan(halfAngle);
                if (tanHalf < 1e-5) {
                    pushPt(curr);
                    continue;
                }
                const maxTrim = Math.min(l1, l2) * 0.45;
                const trimDist = Math.min(r / tanHalf, maxTrim);
                const actualR = trimDist * tanHalf;

                const t1 = curr.clone().addScaledVector(v1, trimDist);
                const t2 = curr.clone().addScaledVector(v2, trimDist);
                const bisector = v1.clone().add(v2).normalize();
                const centerDist = actualR / Math.sin(halfAngle);
                const center = curr.clone().addScaledVector(bisector, centerDist);

                const u = t1.clone().sub(center).normalize();
                const normal = new THREE.Vector3().crossVectors(v1, v2).normalize();
                const w = new THREE.Vector3().crossVectors(normal, u).normalize();
                const vEnd = t2.clone().sub(center).normalize();
                const totalAngle = Math.atan2(vEnd.dot(w), vEnd.dot(u));

                const arcSteps = 8;
                for (let s = 0; s <= arcSteps; s++) {
                    const a = (totalAngle * s) / arcSteps;
                    const pt = center.clone()
                        .addScaledVector(u, Math.cos(a) * actualR)
                        .addScaledVector(w, Math.sin(a) * actualR);
                    pushPt(pt);
                }
            }

            if (!isClosed) pushPt(verts[n - 1]);

            const res = kernel.curves.createInterpolatedSpline({ points: outPts, closed: isClosed });
            if (!res.ok) throw new ValidationError(res.error.message);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); }) as unknown as gk.SpaceInstance;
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
