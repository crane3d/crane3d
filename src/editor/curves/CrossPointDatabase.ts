import * as THREE from 'three';
import * as gk from '../../kernel/kernel';
import { getKernel } from '../../kernel';
import { HandleRef } from '../../kernel/smlib/handle-ref';
import { CrossPointMemento, MementoOriginator } from '../History';
import { Transaction } from './ContourManager';

export interface InfiniteLineCurve {
    readonly kind: 'line';
    readonly origin: THREE.Vector3;
    readonly direction: THREE.Vector3;
}

export type CrossableCurve = HandleRef | InfiniteLineCurve;

function isInfiniteLine(c: CrossableCurve): c is InfiniteLineCurve {
    return !(c instanceof HandleRef) && (c as InfiniteLineCurve)?.kind === 'line';
}

function intersectInfiniteLines(
    a: InfiniteLineCurve,
    b: InfiniteLineCurve,
    tol = 1e-3,
): { point: THREE.Vector3; tA: number; tB: number } | undefined {
    const d1 = a.direction;
    const d2 = b.direction;
    const w = new THREE.Vector3().subVectors(a.origin, b.origin);
    const bDot = d1.dot(d2);
    const denom = 1 - bDot * bDot;
    if (denom < 1e-10) return undefined; // parallel or collinear

    const d = d1.dot(w);
    const e = d2.dot(w);
    const tA = (bDot * e - d) / denom;
    const tB = (e - bDot * d) / denom;

    const p1 = a.origin.clone().addScaledVector(d1, tA);
    const p2 = b.origin.clone().addScaledVector(d2, tB);
    if (p1.distanceTo(p2) > tol) return undefined;

    return { point: p1.add(p2).multiplyScalar(0.5), tA, tB };
}

function intersectLineWithHandle(
    line: InfiniteLineCurve,
    curve: HandleRef,
    tol = 1e-3,
): Array<{ point: THREE.Vector3; tLine: number; tCurve: number }> {
    const kernel = getKernel();
    const bboxRes = kernel.queries.getBoundingBox(curve.raw);
    let center = line.origin.clone();
    let halfLen = 1000;
    if (bboxRes.ok) {
        const [minX, minY, minZ, maxX, maxY, maxZ] = bboxRes.value;
        const min = new THREE.Vector3(minX, minY, minZ);
        const max = new THREE.Vector3(maxX, maxY, maxZ);
        const boxCenter = min.clone().add(max).multiplyScalar(0.5);
        const diag = min.distanceTo(max);
        const proj = boxCenter.clone().sub(line.origin).dot(line.direction);
        center = line.origin.clone().addScaledVector(line.direction, proj);
        halfLen = Math.max(1000, diag * 5 + 10);
    }

    const start = center.clone().addScaledVector(line.direction, -halfLen);
    const end = center.clone().addScaledVector(line.direction, halfLen);
    const segRes = kernel.curves.createLine({
        start: [start.x, start.y, start.z],
        end: [end.x, end.y, end.z],
    });
    if (!segRes.ok) return [];

    try {
        const intRes = kernel.queries.intersectCurves({
            curveA: segRes.value,
            curveB: curve.raw,
            tolerance: tol,
        });
        if (!intRes.ok) return [];
        const results: Array<{ point: THREE.Vector3; tLine: number; tCurve: number }> = [];
        for (const hit of intRes.value) {
            const pt = new THREE.Vector3(hit.point[0], hit.point[1], hit.point[2]);
            const tLine = pt.clone().sub(line.origin).dot(line.direction);
            results.push({ point: pt, tLine, tCurve: hit.paramB });
        }
        return results;
    } finally {
        kernel.lifecycle.disposeHandle(segRes.value);
    }
}

export class CrossPointDatabase implements MementoOriginator<CrossPointMemento> {
    private readonly curve2touched = new Map<gk.SimpleName, ReadonlySet<gk.SimpleName>>();
    private readonly id2cross = new Map<gk.SimpleName, ReadonlySet<CrossPoint>>();
    private readonly id2curve = new Map<gk.SimpleName, CrossableCurve>();
    private readonly _crosses: Set<CrossPoint> = new Set();
    get crosses(): ReadonlySet<CrossPoint> { return this._crosses }

    constructor(other?: CrossPointDatabase) {
        if (other !== undefined) {
            this.restoreFromMemento(other.saveToMemento());
        }
    }

    add(id: gk.SimpleName, curve: CrossableCurve) {
        const { curve2touched, _crosses: allCrosses, id2cross } = this;
        const { crosses: newCrosses, touched } = this.calculate(id, curve);

        this.id2curve.set(id, curve);
        id2cross.set(id, new Set());
        curve2touched.set(id, touched);
        for (const touchee of touched) {
            const orig = curve2touched.get(touchee)!;
            const other = new Set(orig);
            other.add(id);
            // updating the touched curves is copy-on-write to allow for nesting CrossPointDatabases
            curve2touched.set(touchee, other);
        }

        for (const cross of newCrosses) {
            const orig1 = new Set(id2cross.get(cross.on1.id));
            orig1.add(cross);
            id2cross.set(cross.on1.id, orig1);

            const orig2 = new Set(id2cross.get(cross.on2.id));
            orig2.add(cross);
            id2cross.set(cross.on2.id, orig2);

            allCrosses.add(cross);
        }
        return newCrosses;
    }

    private calculate(name: gk.SimpleName, curve: CrossableCurve): { crosses: Set<CrossPoint>, touched: Set<gk.SimpleName> } {
        const { allCurves } = this;
        const touched = new Set<gk.SimpleName>();
        const crosses = new Set<CrossPoint>();
        const kernel = getKernel();

        for (const { id: otherName, curve: other } of allCurves) {
            if (isInfiniteLine(curve) && isInfiniteLine(other)) {
                const hit = intersectInfiniteLines(curve, other, 1e-3);
                if (hit) {
                    touched.add(otherName);
                    crosses.add(new CrossPoint(
                        hit.point,
                        new PointOnCurve(name, hit.tA, -Infinity, Infinity),
                        new PointOnCurve(otherName, hit.tB, -Infinity, Infinity),
                    ));
                }
            } else if (isInfiniteLine(curve) && other instanceof HandleRef) {
                const hits = intersectLineWithHandle(curve, other, 1e-3);
                if (hits.length > 0) {
                    touched.add(otherName);
                    for (const hit of hits) {
                        crosses.add(new CrossPoint(
                            hit.point,
                            new PointOnCurve(name, hit.tLine, -Infinity, Infinity),
                            new PointOnCurve(otherName, hit.tCurve, 0, 1),
                        ));
                    }
                }
            } else if (curve instanceof HandleRef && isInfiniteLine(other)) {
                const hits = intersectLineWithHandle(other, curve, 1e-3);
                if (hits.length > 0) {
                    touched.add(otherName);
                    for (const hit of hits) {
                        crosses.add(new CrossPoint(
                            hit.point,
                            new PointOnCurve(name, hit.tCurve, 0, 1),
                            new PointOnCurve(otherName, hit.tLine, -Infinity, Infinity),
                        ));
                    }
                }
            } else if (curve instanceof HandleRef && other instanceof HandleRef) {
                const intRes = kernel.queries.intersectCurves({
                    curveA: curve.raw,
                    curveB: other.raw,
                    tolerance: 1e-3,
                });
                if (intRes.ok && intRes.value.length > 0) {
                    touched.add(otherName);
                    for (const hit of intRes.value) {
                        crosses.add(new CrossPoint(
                            new THREE.Vector3(hit.point[0], hit.point[1], hit.point[2]),
                            new PointOnCurve(name, hit.paramA, 0, 1),
                            new PointOnCurve(otherName, hit.paramB, 0, 1),
                        ));
                    }
                }
            }
        }
        return { crosses, touched };
    }

    private get allCurves() {
        return [...this.id2curve.entries()].map(([id, curve]) => { return { id, curve } });
    }

    remove(id: gk.SimpleName) {
        const data = this.cascade(id);

        const readd = new Map<gk.SimpleName, CrossableCurve>();
        for (const touchee of data.dirty) {
            readd.set(touchee, this.id2curve.get(touchee)!);
            this.removeInfo(touchee);
        }
        for (const touchee of data.deleted) {
            if (data.dirty.has(touchee)) continue;
            this.removeInfo(touchee);
        }
        for (const touchee of data.dirty) {
            if (data.deleted.has(touchee)) continue;
            this.add(touchee, readd.get(touchee)!);
        }
    }

    private cascade(id: gk.SimpleName, transaction: Transaction = { dirty: new Set(), deleted: new Set(), added: new Set() }) {
        const { curve2touched } = this;
        const { dirty, deleted } = transaction;

        deleted.add(id);

        const touched = curve2touched.get(id)!;
        if (touched === undefined) return transaction;

        const visited = dirty;
        let toVisit = [...touched];
        while (toVisit.length > 0) {
            const touchee = toVisit.pop()!;
            if (visited.has(touchee)) continue;

            visited.add(touchee);
            toVisit = toVisit.concat([...curve2touched.get(touchee)!]);
        }

        return transaction;
    }

    private removeInfo(id: gk.SimpleName) {
        const { curve2touched, id2curve, id2cross, _crosses: crosses } = this;
        id2curve.delete(id);
        curve2touched.delete(id);
        const invalidatedCrosses = id2cross.get(id)!;
        if (invalidatedCrosses === undefined) return;

        for (const cross of invalidatedCrosses) {
            crosses.delete(cross);
        }
        id2cross.delete(id);
    }

    validate() {
        console.assert(this.curve2touched.size === this.id2cross.size, "maps should have same size", this.curve2touched, this.id2cross);
        console.assert(this.id2cross.size === this.id2curve.size, "maps should have same size", this.id2cross, this.id2curve);
        if (this.curve2touched.size === 0) {
            console.assert(this._crosses.size === 0, "crosses should have be empty", this._crosses);
        }
    }

    saveToMemento(): CrossPointMemento {
        return new CrossPointMemento(
            new Map(this.curve2touched),
            new Map(this.id2cross),
            new Map(this.id2curve),
            new Set(this.crosses)
        );
    }

    restoreFromMemento(m: CrossPointMemento) {
        (this.curve2touched as CrossPointDatabase['curve2touched']) = new Map(m.curve2touched);
        (this.id2cross as CrossPointDatabase['id2cross']) = new Map(m.id2cross);
        (this.id2curve as CrossPointDatabase['id2curve']) = new Map(m.id2curve);
        (this._crosses as CrossPointDatabase['crosses']) = new Set(m.crosses);
    }

    clear() {
        this.curve2touched.clear();
        this.id2cross.clear();
        this.id2curve.clear();
        this._crosses.clear();
    }

    debug(): void { }
}


export class PointOnCurve {
    constructor(
        readonly id: gk.SimpleName,
        readonly t: number,
        readonly tmin: number,
        readonly tmax: number
    ) { }

    get isTmin() { return this.t === this.tmin }
    get isTmax() { return this.t === this.tmax }
}


export class CrossPoint {
    constructor(
        readonly position: THREE.Vector3,
        readonly on1: PointOnCurve,
        readonly on2: PointOnCurve
    ) { }
}