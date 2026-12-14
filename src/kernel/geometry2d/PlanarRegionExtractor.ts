import type { IKernel } from '../interfaces';
import type { KernelResult, RawHandle, Vec2, Vec3 } from '../types';

export interface RegionDescriptor {
    readonly planeOrigin: Vec3;
    readonly planeNormal: Vec3;
    readonly outerLoop: readonly RawHandle[];
    readonly holeLoops: readonly (readonly RawHandle[])[];
    readonly area: number;
    /** Exact Sheet BRep handle (kind: 'region') if constructed via createPlanarRegion */
    readonly brepHandle?: RawHandle;
}

export interface PlanarRegionExtractionOptions {
    /** Plane grouping tolerance (default 1e-4) */
    readonly planeTolerance?: number;
    /** Vertex welding tolerance (default 1e-5) */
    readonly weldTolerance?: number;
    /** Intersection tolerance (default 1e-5) */
    readonly intersectionTolerance?: number;
    /** Whether to also build exact SMLib Sheet BRep handles for each region (default true) */
    readonly buildBreps?: boolean;
}

interface PlaneFrame {
    readonly origin: Vec3;
    readonly normal: Vec3;
    readonly xAxis: Vec3;
    readonly yAxis: Vec3;
    readonly d: number;
}

interface SampledCurveItem {
    readonly handle: RawHandle;
    readonly points3D: Vec3[];
    readonly points2D: Vec2[];
    readonly isClosed: boolean;
    readonly length: number;
    readonly bbox2D: [number, number, number, number];
}

interface AtomicSegment {
    readonly handle: RawHandle;
    readonly ownedHandle: boolean;
    readonly startPt: Vec2;
    readonly endPt: Vec2;
    readonly startTangent: Vec2;
    readonly endTangent: Vec2;
    readonly polyline2D: Vec2[];
}

interface Vertex {
    readonly id: number;
    readonly pos: Vec2;
    outEdges: number[];
    removed: boolean;
}

interface HalfEdge {
    readonly id: number;
    readonly twin: number;
    readonly origin: number;
    readonly dest: number;
    readonly startAngle: number;
    readonly curveHandle: RawHandle;
    readonly polyline2D: Vec2[]; // oriented origin -> dest
    visited: boolean;
    removed: boolean;
}

interface TracedCycle {
    readonly polyline2D: Vec2[];
    readonly curveHandles: RawHandle[];
    readonly signedArea: number;
}

const EPS = 1e-9;

function dot3(a: Vec3, b: Vec3): number {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function sub3(a: Vec3, b: Vec3): Vec3 {
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
    return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ];
}

function len3(v: Vec3): number {
    return Math.hypot(v[0], v[1], v[2]);
}

function normalize3(v: Vec3): Vec3 | null {
    const l = len3(v);
    if (!Number.isFinite(l) || l < EPS) return null;
    return [v[0] / l, v[1] / l, v[2] / l];
}

function canonicalizeNormal(n: Vec3): Vec3 {
    // Force first non-zero component to be positive
    for (let i = 0; i < 3; i++) {
        if (Math.abs(n[i]) > 1e-6) {
            return n[i] < 0 ? [-n[0], -n[1], -n[2]] : n;
        }
    }
    return n;
}

function buildPlaneFrame(origin: Vec3, normal: Vec3): PlaneFrame {
    const n = canonicalizeNormal(normalize3(normal) ?? [0, 0, 1]);
    const ref: Vec3 = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const xAxis = normalize3(cross3(ref, n)) ?? [1, 0, 0];
    const yAxis = normalize3(cross3(n, xAxis)) ?? [0, 1, 0];
    const d = dot3(n, origin);
    const frameOrigin: Vec3 = [n[0] * d, n[1] * d, n[2] * d];
    return { origin: frameOrigin, normal: n, xAxis, yAxis, d };
}

function projectTo2D(p: Vec3, frame: PlaneFrame): Vec2 {
    const rel = sub3(p, frame.origin);
    return [dot3(rel, frame.xAxis), dot3(rel, frame.yAxis)];
}

function projectVecTo2D(v: Vec3, frame: PlaneFrame): Vec2 {
    return [dot3(v, frame.xAxis), dot3(v, frame.yAxis)];
}

function fitPlaneToPoints(points: readonly Vec3[], tol: number): { origin: Vec3; normal: Vec3 } | null {
    if (points.length < 2) return null;
    const p0 = points[0];
    // Find point farthest from p0
    let p1 = p0;
    let maxDist = 0;
    for (const p of points) {
        const d = len3(sub3(p, p0));
        if (d > maxDist) {
            maxDist = d;
            p1 = p;
        }
    }
    if (maxDist < EPS) return null;
    const v1 = normalize3(sub3(p1, p0));
    if (!v1) return null;

    // Find point with largest perpendicular distance to line (p0, v1)
    let bestCross: Vec3 | null = null;
    let maxArea = 0;
    for (const p of points) {
        const c = cross3(v1, sub3(p, p0));
        const a = len3(c);
        if (a > maxArea) {
            maxArea = a;
            bestCross = c;
        }
    }
    if (!bestCross || maxArea < 1e-6) {
        // Collinear (e.g. a straight line segment): plane not uniquely determined yet
        return null;
    }
    const n = canonicalizeNormal(normalize3(bestCross)!);
    // Verify all points are coplanar within tolerance
    const d0 = dot3(n, p0);
    for (const p of points) {
        if (Math.abs(dot3(n, p) - d0) > tol) return null;
    }
    return { origin: p0, normal: n };
}

function computeBBox2D(pts: readonly Vec2[]): [number, number, number, number] {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of pts) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
    }
    return [minX, minY, maxX, maxY];
}

function bboxesOverlap(a: [number, number, number, number], b: [number, number, number, number], pad: number): boolean {
    return !(a[2] + pad < b[0] || b[2] + pad < a[0] || a[3] + pad < b[1] || b[3] + pad < a[1]);
}

function computeSignedArea2D(poly: readonly Vec2[]): number {
    if (poly.length < 3) return 0;
    let sum = 0;
    for (let i = 0; i < poly.length; i++) {
        const [x1, y1] = poly[i];
        const [x2, y2] = poly[(i + 1) % poly.length];
        sum += x1 * y2 - x2 * y1;
    }
    return 0.5 * sum;
}

function pointInPolygon2D(pt: Vec2, poly: readonly Vec2[]): boolean {
    const [px, py] = pt;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i];
        const [xj, yj] = poly[j];
        const intersect = ((yi > py) !== (yj > py)) &&
            (px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-30) + xi);
        if (intersect) inside = !inside;
    }
    return inside;
}

function dist2D(a: Vec2, b: Vec2): number {
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function sampleSegmentBetweenParams(
    kernel: IKernel,
    handle: RawHandle,
    t0: number,
    t1: number,
    steps: number,
): Vec3[] {
    const pts: Vec3[] = [];
    for (let i = 0; i <= steps; i++) {
        const u = t0 + (t1 - t0) * (i / steps);
        const ev = kernel.curves.evaluateCurve({ handle, t: u });
        if (ev.ok) {
            pts.push(ev.value.point);
        }
    }
    return pts;
}

function buildSubCurveHandle(
    kernel: IKernel,
    sourceHandle: RawHandle,
    t0: number,
    t1: number,
): { handle: RawHandle; points3D: Vec3[]; owned: boolean } | null {
    const evStart = kernel.curves.evaluateCurve({ handle: sourceHandle, t: t0 });
    const evMid = kernel.curves.evaluateCurve({ handle: sourceHandle, t: 0.5 * (t0 + t1) });
    const evEnd = kernel.curves.evaluateCurve({ handle: sourceHandle, t: t1 });
    if (!evStart.ok || !evMid.ok || !evEnd.ok) return null;

    const p0 = evStart.value.point;
    const pm = evMid.value.point;
    const p1 = evEnd.value.point;

    // Check if collinear -> create exact line
    const chord = sub3(p1, p0);
    const chordLen = len3(chord);
    if (chordLen < 1e-7) return null;

    const midDev = len3(cross3(sub3(pm, p0), chord)) / chordLen;
    if (midDev < 1e-5) {
        const lineRes = kernel.curves.createLine({ start: p0, end: p1 });
        if (!lineRes.ok) return null;
        return { handle: lineRes.value, points3D: [p0, p1], owned: true };
    }

    // Curved segment: sample densely and build interpolated spline
    const pts = sampleSegmentBetweenParams(kernel, sourceHandle, t0, t1, 16);
    if (pts.length < 2) return null;
    const splineRes = kernel.curves.createInterpolatedSpline({ points: pts, closed: false });
    if (!splineRes.ok) return null;
    return { handle: splineRes.value, points3D: pts, owned: true };
}

/**
 * 2D Planar Region Extraction Engine (DCEL).
 *
 * Implements the 6-stage pipeline:
 * 1. Coplanar bucketing (canonicalized normal & plane offset d, tol 1e-4)
 * 2. Pairwise 2D bbox filter + exact `intersectCurves` splitting into atomic segments
 * 3. Vertex welding (1e-5) + iterative dangling edge pruning (out-degree <= 1)
 * 4. Polar angle sorting & minimal-cycle (minimum left-turn) DCEL face traversal
 * 5. Signed area classification (CCW outer loops vs CW holes) + ray-casting hole nesting
 * 6. Exact Sheet BRep region creation via `kernel.solids.createPlanarRegion`
 */
export class PlanarRegionExtractor {
    constructor(private readonly kernel: IKernel) {}

    extractRegions(
        curveHandles: readonly RawHandle[],
        options: PlanarRegionExtractionOptions = {},
    ): KernelResult<RegionDescriptor[]> {
        const planeTol = options.planeTolerance ?? 1e-4;
        const weldTol = options.weldTolerance ?? 1e-5;
        const intTol = options.intersectionTolerance ?? 1e-5;
        const buildBreps = options.buildBreps ?? true;

        if (curveHandles.length === 0) {
            return { ok: true, value: [] };
        }

        // Sample all input curves in 3D
        const rawSamples: Array<{
            handle: RawHandle;
            points3D: Vec3[];
            isClosed: boolean;
            length: number;
            plane: { origin: Vec3; normal: Vec3 } | null;
        }> = [];

        for (const handle of curveHandles) {
            const sampled = this.kernel.curves.sampleCurve({ handle, chordTolerance: 0.02 });
            if (!sampled.ok) continue;
            const pos = sampled.value.positions;
            const pts3D: Vec3[] = [];
            for (let i = 0; i + 2 < pos.length; i += 3) {
                pts3D.push([pos[i], pos[i + 1], pos[i + 2]]);
            }
            if (pts3D.length < 2) continue;
            const plane = fitPlaneToPoints(pts3D, planeTol);
            rawSamples.push({
                handle,
                points3D: pts3D,
                isClosed: sampled.value.isClosed,
                length: sampled.value.length,
                plane,
            });
        }

        if (rawSamples.length === 0) {
            return { ok: true, value: [] };
        }

        // Step 1: Coplanar bucketing
        const buckets: Array<{ frame: PlaneFrame; items: typeof rawSamples }> = [];

        // First create buckets from curves that define a unique plane
        for (const item of rawSamples) {
            if (!item.plane) continue;
            const frame = buildPlaneFrame(item.plane.origin, item.plane.normal);
            const existing = buckets.find(
                (b) =>
                    Math.abs(dot3(b.frame.normal, frame.normal)) > 1 - 1e-4 &&
                    Math.abs(b.frame.d - frame.d) <= planeTol,
            );
            if (existing) {
                existing.items.push(item);
            } else {
                buckets.push({ frame, items: [item] });
            }
        }

        // Assign straight-line (plane === null) curves to existing buckets, or form new plane buckets from pairs of lines
        const unassignedLines = rawSamples.filter((s) => s.plane === null);
        const remainingLines: typeof rawSamples = [];
        for (const line of unassignedLines) {
            let placed = false;
            for (const b of buckets) {
                if (line.points3D.every((p) => Math.abs(dot3(b.frame.normal, p) - b.frame.d) <= planeTol)) {
                    b.items.push(line);
                    placed = true;
                    break;
                }
            }
            if (!placed) remainingLines.push(line);
        }

        // Group remaining straight lines into coplanar buckets by pairing non-collinear segments
        while (remainingLines.length > 0) {
            const seed = remainingLines.shift()!;
            let formedFrame: PlaneFrame | null = null;
            for (const other of remainingLines) {
                const combined = [...seed.points3D, ...other.points3D];
                const fitted = fitPlaneToPoints(combined, planeTol);
                if (fitted) {
                    formedFrame = buildPlaneFrame(fitted.origin, fitted.normal);
                    break;
                }
            }
            if (!formedFrame) continue;
            const group = [seed];
            for (let i = remainingLines.length - 1; i >= 0; i--) {
                const cand = remainingLines[i];
                if (cand.points3D.every((p) => Math.abs(dot3(formedFrame!.normal, p) - formedFrame!.d) <= planeTol)) {
                    group.push(cand);
                    remainingLines.splice(i, 1);
                }
            }
            buckets.push({ frame: formedFrame, items: group });
        }

        // Process each coplanar bucket independently
        const allRegions: RegionDescriptor[] = [];
        for (const bucket of buckets) {
            const bucketRegions = this.extractBucketRegions(
                bucket.frame,
                bucket.items,
                weldTol,
                intTol,
                buildBreps,
            );
            allRegions.push(...bucketRegions);
        }

        return { ok: true, value: allRegions };
    }

    private extractBucketRegions(
        frame: PlaneFrame,
        rawItems: ReadonlyArray<{
            handle: RawHandle;
            points3D: Vec3[];
            isClosed: boolean;
            length: number;
        }>,
        weldTol: number,
        intTol: number,
        buildBreps: boolean,
    ): RegionDescriptor[] {
        const items: SampledCurveItem[] = rawItems.map((r) => {
            const pts2D = r.points3D.map((p) => projectTo2D(p, frame));
            return {
                handle: r.handle,
                points3D: r.points3D,
                points2D: pts2D,
                isClosed: r.isClosed,
                length: r.length,
                bbox2D: computeBBox2D(pts2D),
            };
        });

        // Step 2: Pairwise intersection collection
        const splitParams: number[][] = items.map(() => []);
        for (let i = 0; i < items.length; i++) {
            for (let j = i + 1; j < items.length; j++) {
                if (!bboxesOverlap(items[i].bbox2D, items[j].bbox2D, intTol * 10)) continue;
                const interRes = this.kernel.queries.intersectCurves({
                    curveA: items[i].handle,
                    curveB: items[j].handle,
                    tolerance: intTol,
                });
                if (!interRes.ok) continue;
                for (const pt of interRes.value) {
                    if (pt.paramA >= -1e-6 && pt.paramA <= 1 + 1e-6) {
                        splitParams[i].push(Math.max(0, Math.min(1, pt.paramA)));
                    }
                    if (pt.paramB >= -1e-6 && pt.paramB <= 1 + 1e-6) {
                        splitParams[j].push(Math.max(0, Math.min(1, pt.paramB)));
                    }
                }
            }
        }

        const standaloneClosedCycles: TracedCycle[] = [];
        const segments: AtomicSegment[] = [];
        const tempHandlesToDispose: RawHandle[] = [];

        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            // Deduplicate and sort split parameters
            const rawParams = splitParams[i].slice().sort((a, b) => a - b);
            const uniqueParams: number[] = [];
            for (const p of rawParams) {
                if (uniqueParams.length === 0 || Math.abs(p - uniqueParams[uniqueParams.length - 1]) > 1e-5) {
                    uniqueParams.push(p);
                }
            }

            if (item.isClosed) {
                // Remove duplicate 0 / 1 seam parameter
                const interior = uniqueParams.filter((p) => p > 1e-5 && p < 1 - 1e-5);
                if (interior.length < 2) {
                    // Standalone closed loop (e.g. a full circle or closed rectangle with no splitting crossings)
                    let poly = item.points2D.slice();
                    if (poly.length >= 2 && dist2D(poly[0], poly[poly.length - 1]) < weldTol * 10) {
                        poly.pop();
                    }
                    const area = computeSignedArea2D(poly);
                    if (Math.abs(area) > 1e-7) {
                        // Store as positive CCW cycle for uniform nesting analysis
                        const orientedPoly = area < 0 ? poly.slice().reverse() : poly;
                        standaloneClosedCycles.push({
                            polyline2D: orientedPoly,
                            curveHandles: [item.handle],
                            signedArea: Math.abs(area),
                        });
                    }
                    continue;
                }
                // Split closed curve into atomic arcs between consecutive interior parameters
                const splits = uniqueParams.filter((p) => p < 1 - 1e-5);
                for (let k = 0; k < splits.length; k++) {
                    const t0 = splits[k];
                    const t1 = k + 1 < splits.length ? splits[k + 1] : splits[0] + 1.0;
                    const seg = this.makeSegment(item.handle, t0, t1 > 1 ? 1.0 : t1, frame, tempHandlesToDispose);
                    if (seg) segments.push(seg);
                }
                continue;
            }

            // Open curve: ensure 0 and 1 endpoints are included
            const pts: number[] = [0];
            for (const p of uniqueParams) {
                if (p > 1e-5 && p < 1 - 1e-5) pts.push(p);
            }
            pts.push(1);

            for (let k = 0; k + 1 < pts.length; k++) {
                const t0 = pts[k];
                const t1 = pts[k + 1];
                if (t1 - t0 < 1e-6) continue;
                const seg = this.makeSegment(item.handle, t0, t1, frame, tempHandlesToDispose);
                if (seg) segments.push(seg);
            }
        }

        // Steps 3 & 4: Build DCEL from atomic segments, weld vertices, prune dangling edges, trace minimal cycles
        const dcelCycles = this.traceDCELCycles(segments, weldTol);

        // Combine standalone closed loops + DCEL positive-area cycles
        // Note: For DCEL cycles, positive area (A > 0) = CCW candidate region; negative area (A < 0) = CW exterior or hole
        const positiveCycles: TracedCycle[] = [...standaloneClosedCycles];
        const negativeCycles: TracedCycle[] = [];

        for (const c of dcelCycles) {
            if (c.signedArea > 1e-7) {
                positiveCycles.push(c);
            } else if (c.signedArea < -1e-7) {
                negativeCycles.push(c);
            }
        }

        // Step 5: Outer-loop / inner-hole nesting
        // Sort positive cycles by ascending area so innermost enclosing loop is found first
        positiveCycles.sort((a, b) => a.signedArea - b.signedArea);

        // Detect standalone concentric loops: a smaller standalone closed loop strictly inside a larger one acts as a hole
        // for the enclosing outer loop (and also may or may not be a region depending on nesting parity).
        // Specifically, for concentric circles (outer R, inner r), even-odd parity yields 1 annular region (outer with 1 hole)
        // when the user has 2 concentric curves representing a ring with hole, or we classify by nesting depth!
        const holesByOuterIdx: Map<number, TracedCycle[]> = new Map();
        const consumedAsHole = new Set<number>();

        // Check negative DCEL cycles (excluding the outermost unbounded exterior cycle per connected component)
        if (negativeCycles.length > 0) {
            // Sort negative cycles by |area| descending; the largest negative cycle is the unbounded exterior
            negativeCycles.sort((a, b) => Math.abs(b.signedArea) - Math.abs(a.signedArea));
            for (let k = 1; k < negativeCycles.length; k++) {
                const hole = negativeCycles[k];
                const samplePt = hole.polyline2D[0];
                for (let p = 0; p < positiveCycles.length; p++) {
                    if (pointInPolygon2D(samplePt, positiveCycles[p].polyline2D)) {
                        const list = holesByOuterIdx.get(p) ?? [];
                        list.push(hole);
                        holesByOuterIdx.set(p, list);
                        break;
                    }
                }
            }
        }

        // Also check standalone closed loops nested inside larger positive loops (e.g. concentric circles)
        for (let i = 0; i < positiveCycles.length; i++) {
            const inner = positiveCycles[i];
            const samplePt = inner.polyline2D[0];
            for (let j = i + 1; j < positiveCycles.length; j++) {
                if (pointInPolygon2D(samplePt, positiveCycles[j].polyline2D)) {
                    const list = holesByOuterIdx.get(j) ?? [];
                    list.push(inner);
                    holesByOuterIdx.set(j, list);
                    consumedAsHole.add(i);
                    break;
                }
            }
        }

        // Step 6: Build RegionDescriptors & exact BRep Region handles
        const regions: RegionDescriptor[] = [];
        for (let i = 0; i < positiveCycles.length; i++) {
            if (consumedAsHole.has(i)) continue;
            const outer = positiveCycles[i];
            const holes = holesByOuterIdx.get(i) ?? [];
            const holeAreaSum = holes.reduce((acc, h) => acc + Math.abs(h.signedArea), 0);
            const netArea = Math.max(0, outer.signedArea - holeAreaSum);

            let brepHandle: RawHandle | undefined;
            if (buildBreps) {
                const brepRes = this.kernel.solids.createPlanarRegion({
                    planeOrigin: frame.origin,
                    planeNormal: frame.normal,
                    outerLoopCurves: outer.curveHandles,
                    innerHoleLoops: holes.map((h) => h.curveHandles),
                });
                if (brepRes.ok) {
                    brepHandle = brepRes.value.handle;
                }
            }

            regions.push({
                planeOrigin: frame.origin,
                planeNormal: frame.normal,
                outerLoop: outer.curveHandles,
                holeLoops: holes.map((h) => h.curveHandles),
                area: netArea,
                brepHandle,
            });
        }

        // Clean up temporary sub-curve handles if BRep regions were built (keep if caller wants raw loops)
        if (buildBreps) {
            for (const h of tempHandlesToDispose) {
                this.kernel.lifecycle.disposeHandle(h);
            }
        }

        return regions;
    }

    private makeSegment(
        sourceHandle: RawHandle,
        t0: number,
        t1: number,
        frame: PlaneFrame,
        tempHandlesToDispose: RawHandle[],
    ): AtomicSegment | null {
        const sub = buildSubCurveHandle(this.kernel, sourceHandle, t0, t1);
        if (!sub) return null;
        if (sub.owned) tempHandlesToDispose.push(sub.handle);

        const poly2D = sub.points3D.map((p) => projectTo2D(p, frame));
        if (poly2D.length < 2) return null;

        const ev0 = this.kernel.curves.evaluateCurve({ handle: sourceHandle, t: t0 });
        const ev1 = this.kernel.curves.evaluateCurve({ handle: sourceHandle, t: t1 });
        const tan0: Vec2 = ev0.ok
            ? projectVecTo2D(ev0.value.tangent, frame)
            : [poly2D[1][0] - poly2D[0][0], poly2D[1][1] - poly2D[0][1]];
        const tan1: Vec2 = ev1.ok
            ? projectVecTo2D(ev1.value.tangent, frame)
            : [
                  poly2D[poly2D.length - 1][0] - poly2D[poly2D.length - 2][0],
                  poly2D[poly2D.length - 1][1] - poly2D[poly2D.length - 2][1],
              ];

        return {
            handle: sub.handle,
            ownedHandle: sub.owned,
            startPt: poly2D[0],
            endPt: poly2D[poly2D.length - 1],
            startTangent: tan0,
            endTangent: tan1,
            polyline2D: poly2D,
        };
    }

    private traceDCELCycles(segments: readonly AtomicSegment[], weldTol: number): TracedCycle[] {
        if (segments.length === 0) return [];

        const vertices: Vertex[] = [];
        const halfEdges: HalfEdge[] = [];

        const findOrAddVertex = (pt: Vec2): number => {
            for (const v of vertices) {
                if (dist2D(v.pos, pt) <= weldTol) return v.id;
            }
            const id = vertices.length;
            vertices.push({ id, pos: pt, outEdges: [], removed: false });
            return id;
        };

        // Create paired half-edges for each atomic segment
        for (const seg of segments) {
            const u = findOrAddVertex(seg.startPt);
            const v = findOrAddVertex(seg.endPt);
            if (u === v) continue;

            const fwdId = halfEdges.length;
            const revId = fwdId + 1;
            const fwdAngle = Math.atan2(seg.startTangent[1], seg.startTangent[0]);
            const revAngle = Math.atan2(-seg.endTangent[1], -seg.endTangent[0]);

            halfEdges.push({
                id: fwdId,
                twin: revId,
                origin: u,
                dest: v,
                startAngle: fwdAngle,
                curveHandle: seg.handle,
                polyline2D: seg.polyline2D,
                visited: false,
                removed: false,
            });
            halfEdges.push({
                id: revId,
                twin: fwdId,
                origin: v,
                dest: u,
                startAngle: revAngle,
                curveHandle: seg.handle,
                polyline2D: seg.polyline2D.slice().reverse(),
                visited: false,
                removed: false,
            });
            vertices[u].outEdges.push(fwdId);
            vertices[v].outEdges.push(revId);
        }

        // Step 3: Iteratively prune vertices with out-degree <= 1 (removes open/dangling edges)
        let changed = true;
        while (changed) {
            changed = false;
            for (const v of vertices) {
                if (v.removed) continue;
                const activeOut = v.outEdges.filter((eid) => !halfEdges[eid].removed);
                v.outEdges = activeOut;
                if (activeOut.length <= 1) {
                    v.removed = true;
                    for (const eid of activeOut) {
                        const he = halfEdges[eid];
                        he.removed = true;
                        halfEdges[he.twin].removed = true;
                    }
                    v.outEdges = [];
                    changed = true;
                }
            }
        }

        // Step 4: Sort outgoing half-edges at each remaining vertex by ascending polar angle [-pi, pi)
        for (const v of vertices) {
            if (v.removed) continue;
            v.outEdges = v.outEdges.filter((eid) => !halfEdges[eid].removed);
            v.outEdges.sort((a, b) => halfEdges[a].startAngle - halfEdges[b].startAngle);
        }

        // Trace minimal cycles: for half-edge e = (u -> v), at v pick predecessor of twin(e) in sorted outEdges
        const cycles: TracedCycle[] = [];
        for (const startEdge of halfEdges) {
            if (startEdge.removed || startEdge.visited) continue;

            const cycleEdges: HalfEdge[] = [];
            let curr: HalfEdge | null = startEdge;
            let guard = 0;
            const maxSteps = halfEdges.length + 2;

            while (curr !== null && !curr.visited && guard++ < maxSteps) {
                curr.visited = true;
                cycleEdges.push(curr);

                const destV: Vertex = vertices[curr.dest];
                const out: number[] = destV.outEdges;
                if (out.length === 0) {
                    curr = null;
                    break;
                }
                const twinIdx: number = out.indexOf(curr.twin);
                if (twinIdx === -1) {
                    curr = null;
                    break;
                }
                // Predecessor of twin in CCW-sorted outgoing list = minimum left turn
                const nextEdgeId: number = out[(twinIdx - 1 + out.length) % out.length];
                curr = halfEdges[nextEdgeId];
            }

            if (curr === startEdge && cycleEdges.length >= 2) {
                const poly: Vec2[] = [];
                const handles: RawHandle[] = [];
                for (const he of cycleEdges) {
                    handles.push(he.curveHandle);
                    for (let i = 0; i < he.polyline2D.length - 1; i++) {
                        poly.push(he.polyline2D[i]);
                    }
                }
                const area = computeSignedArea2D(poly);
                if (Math.abs(area) > 1e-7) {
                    cycles.push({
                        polyline2D: poly,
                        curveHandles: handles,
                        signedArea: area,
                    });
                }
            }
        }

        return cycles;
    }
}
