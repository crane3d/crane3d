export type Vec3 = readonly [number, number, number];
export type Vec2 = readonly [number, number];

/** Column-major 4x4 transformation matrix (identical layout to THREE.Matrix4.elements, length 16). */
export type Mat4 = readonly [
    number, number, number, number,
    number, number, number, number,
    number, number, number, number,
    number, number, number, number,
];

/** [minX, minY, minZ, maxX, maxY, maxZ] */
export type BoundingBox3 = readonly [number, number, number, number, number, number];

export type KernelEntityKind = 'solid' | 'sheet' | 'curve' | 'region';
export type TessellationQuality = 'preview' | 'standard' | 'fine';

export interface RawHandle {
    readonly id: number;          // uint32 HandleTable slot index
    readonly generation: number;  // uint32 generation counter
    readonly kind: KernelEntityKind;
}

export type KernelErrorCode =
    | 'INVALID_INPUT'
    | 'INVALID_HANDLE'
    | 'NON_MANIFOLD_TOPOLOGY'
    | 'BOOLEAN_FAILED'
    | 'FILLET_FAILED'
    | 'SHELL_FAILED'
    | 'TESSELLATION_FAILED'
    | 'IO_ERROR'
    | 'NOT_YET_MIGRATED'
    | 'CANCELLED'
    | 'INTERNAL_ERROR';

export interface KernelError {
    readonly code: KernelErrorCode;
    readonly smStatus?: number;
    readonly operation: string;
    readonly message: string;
    readonly failingTopologyIds?: number[];
}

export type KernelResult<T> =
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: KernelError };

export interface FaceMeshChunk {
    readonly faceId: number;            // Stable topology ID (replaces legacy SimpleName)
    readonly positions: Float32Array;   // xyz * vertexCount (V8 managed)
    readonly normals: Float32Array;     // nxnynz * vertexCount (V8 managed)
    readonly indices: Uint32Array;      // 3 * triangleCount (V8 managed)
    readonly boundingBox: BoundingBox3;
}

export interface EdgePolylineChunk {
    readonly edgeId: number;
    readonly positions: Float32Array;   // xyz * pointCount (V8 managed)
    readonly startVertexId: number;
    readonly endVertexId: number;
}

export interface VertexPoint {
    readonly vertexId: number;
    readonly position: Vec3;
}

export interface KernelMeshData {
    readonly faces: FaceMeshChunk[];
    readonly edges: EdgePolylineChunk[];
    readonly vertices: VertexPoint[];
}

export interface KernelMassProperties {
    readonly volume: number;
    readonly surfaceArea: number;
    readonly centroid: Vec3;
    readonly boundingBox: BoundingBox3;
    readonly faceCount: number;
    readonly edgeCount: number;
    readonly vertexCount: number;
    readonly shellCount: number;
    readonly isClosed: boolean;
    readonly isManifold: boolean;
}

export interface KernelFaceInfo {
    readonly faceId: number;
    readonly surfaceType: 'plane' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'nurbs' | 'other';
    readonly area: number;
    readonly centroid: Vec3;
    readonly normalAtCentroid: Vec3;
    readonly isPlanar: boolean;
    readonly planeOrigin?: Vec3;
    readonly planeNormal?: Vec3;
    readonly adjacentEdgeIds: number[];
}

export interface KernelEdgeInfo {
    readonly edgeId: number;
    readonly curveType: 'line' | 'circle' | 'arc' | 'ellipse' | 'nurbs' | 'other';
    readonly length: number;
    readonly isClosed: boolean;
    readonly startPoint: Vec3;
    readonly endPoint: Vec3;
    readonly midpoint: Vec3;
    readonly adjacentFaceIds: number[];
}

export interface TopologyChangeRecord {
    /** Split old topology ID -> corresponding list of new child topology IDs */
    readonly splitFaces: Record<number, number[]>;
    readonly splitEdges: Record<number, number[]>;
    /** Newly created topology IDs (e.g., fillet faces, extrusion side faces) */
    readonly createdFaceIds: number[];
    readonly createdEdgeIds: number[];
    /** Deleted topology IDs */
    readonly deletedFaceIds: number[];
    readonly deletedEdgeIds: number[];
}

export interface SolidOperationOutput {
    readonly handle: RawHandle;
    readonly changes?: TopologyChangeRecord;
}

export interface ClosestPointResult {
    readonly point: Vec3;
    readonly distance: number;
    readonly parameterU: number;
    readonly parameterV?: number;
    readonly normal?: Vec3;
    readonly tangent?: Vec3;
}

export interface CurveIntersectionPoint {
    readonly point: Vec3;
    readonly paramA: number;
    readonly paramB: number;
}

export interface TessellationOptions {
    readonly quality: TessellationQuality;
    /** Optional override: chord height tolerance (world units) */
    readonly chordHeightTolerance?: number;
    /** Optional override: normal angle tolerance (degrees) */
    readonly normalAngleDegrees?: number;
    /** Optional override: max 3D edge length (>0 absolute world units, <0 relative to bbox diagonal, 0 ignore) */
    readonly maxEdgeLength?: number;
    /** Optional override: max polygon aspect ratio (0 ignore) */
    readonly maxAspectRatio?: number;
}

export interface HandleStats {
    readonly activeBrepCount: number;
    readonly activeCurveCount: number;
    readonly activeSurfaceCount: number;
    readonly totalAllocated: number;
    readonly totalDisposed: number;
}

export interface ProcessMemoryStats {
    readonly rssBytes: number;
    readonly privateBytes: number;
    readonly virtualBytes: number;
}

export interface NativeCallRecord {
    readonly seq: number;
    readonly startTimeMs: number;
    readonly durationUs: number;
    readonly opName: string;
    readonly primaryHandleId: number;
    readonly statusCode: number;
}

export interface CurveControlPointsResult {
    readonly points: readonly Vec3[];
    readonly weights: readonly number[];
    readonly degree: number;
    readonly isRational: boolean;
    readonly isClosed: boolean;
}

export interface FilletCurvesResult {
    readonly filletHandle: RawHandle;
    readonly trimmedHandle1?: RawHandle;
    readonly trimmedHandle2?: RawHandle;
}

export interface CurveCanonicalInfo {
    readonly curveType: 'line' | 'circle' | 'arc' | 'ellipse' | 'nurbs' | 'other';
    readonly isClosed: boolean;
    readonly isPlanar: boolean;
    readonly length: number;
    readonly startPoint: Vec3;
    readonly endPoint: Vec3;
    readonly midpoint: Vec3;
    readonly center?: Vec3;
    readonly normal?: Vec3;
    readonly xAxis?: Vec3;
    readonly radius?: number;
    readonly majorRadius?: number;
    readonly minorRadius?: number;
    readonly startAngleRad?: number;
    readonly endAngleRad?: number;
    readonly planeOrigin?: Vec3;
    readonly planeNormal?: Vec3;
}

export interface CurveDerivativesResult {
    readonly point: Vec3;
    readonly firstDerivative: Vec3;
    readonly secondDerivative: Vec3;
    readonly tangent: Vec3;
    readonly normal: Vec3;
    readonly curvature: number;
    readonly parameter: number;
}

export interface Vec3Like {
    readonly x: number;
    readonly y: number;
    readonly z: number;
}

export interface MutableVec3Like {
    x: number;
    y: number;
    z: number;
}

export interface QuatLike {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly w: number;
}

export function toVec3(v: Vec3Like | Vec3): Vec3 {
    return 'x' in v ? [v.x, v.y, v.z] : [v[0], v[1], v[2]];
}

export function fromVec3(v: Vec3): MutableVec3Like {
    return { x: v[0], y: v[1], z: v[2] };
}

export function vec3Equal(a: Vec3Like, b: Vec3Like, eps = 1e-6): boolean {
    return Math.abs(a.x - b.x) <= eps && Math.abs(a.y - b.y) <= eps && Math.abs(a.z - b.z) <= eps;
}

export interface LineIntersectionResult {
    readonly point: Vec3;
    readonly tA: number;
    readonly tB: number;
}

export interface LineCurveIntersectionResult {
    readonly point: Vec3;
    readonly tLine: number;
    readonly tCurve: number;
}

export interface PlaneIntersectionResult {
    readonly origin: Vec3;
    readonly direction: Vec3;
}

export type BrepPlaneClassification = 'front' | 'back' | 'straddling' | 'coplanar';

export interface CombinedBoundingBoxResult {
    readonly min: Vec3;
    readonly max: Vec3;
    readonly center: Vec3;
    readonly size: Vec3;
}

export interface ContourCornerInfo {
    readonly origin: Vec3;
    readonly bisector: Vec3;
    readonly axis: Vec3;
    readonly angleRad: number;
    readonly maxRadius: number;
}

export interface ContourVertexRadiusParam {
    readonly vertexIndex: number;
    readonly radius: number;
}
