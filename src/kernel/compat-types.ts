import * as KernelEnums from './compat-enums';
export * from './compat-enums';

export class KernelNotMigratedError extends Error {
    readonly code = 'NOT_YET_MIGRATED' as const;
    readonly symbolPath: string;

    constructor(symbolPath: string) {
        super(`Legacy kernel symbol "${symbolPath}" has not been migrated to SMLib yet.`);
        this.name = 'KernelNotMigratedError';
        this.symbolPath = symbolPath;
    }
}

const enumRecord = KernelEnums as Record<string, unknown>;

function createKernelCompatProxy(symbolPath: string): any {
    const childCache = new Map<string | symbol, any>();
    const target = function kernelCompatTarget() {};
    return new Proxy(target, {
        apply() {
            throw new KernelNotMigratedError(symbolPath);
        },
        construct() {
            throw new KernelNotMigratedError(symbolPath);
        },
        get(_target, prop) {
            if (prop === Symbol.hasInstance) {
                return () => false;
            }
            if (prop === Symbol.toPrimitive) {
                return () => `[KernelCompat:${symbolPath}]`;
            }
            if (prop === Symbol.toStringTag) {
                return `KernelCompat(${symbolPath})`;
            }
            if (prop === 'then' || prop === '__esModule' || prop === 'default') {
                return undefined;
            }
            if (symbolPath === 'kernel' && typeof prop === 'string' && Object.prototype.hasOwnProperty.call(enumRecord, prop)) {
                return enumRecord[prop];
            }
            let child = childCache.get(prop);
            if (!child) {
                child = createKernelCompatProxy(`${symbolPath}.${String(prop)}`);
                childCache.set(prop, child);
            }
            return child;
        },
    });
}

export const kernelCompat: any = createKernelCompatProxy('kernel');
export default kernelCompat;

export interface KernelCompatObject {
    Cast<T = any>(type?: any): T;
    Duplicate(): KernelCompatObject;
    IsA(): number;
    GetSpaceItem(): KernelCompatObject | null;
    GetSegment(...args: any[]): KernelCompatObject;
    GetCreator(...args: any[]): KernelCompatObject;
    GetCurve(...args: any[]): KernelCompatObject;
    GetBasisCurve(...args: any[]): KernelCompatObject;
    GetSurface(...args: any[]): KernelCompatObject;
    GetShell(...args: any[]): KernelCompatObject;
    GetMesh(...args: any[]): KernelCompatObject;
    GetItem(...args: any[]): KernelCompatObject;
    GetPolyCurve(...args: any[]): KernelCompatObject;
    GetPlaneCurve(...args: any[]): KernelCompatObject;
    GetContour(...args: any[]): KernelCompatObject;
    GetCurve3D(...args: any[]): KernelCompatObject;
    GetFace(...args: any[]): KernelCompatObject;
    GetEdge(...args: any[]): KernelCompatObject;
    GetPoints(...args: any[]): any[];
    GetControlPoints(...args: any[]): any[];
    GetPlaneItem(...args: any[]): KernelCompatObject | null;
    GetSegments(...args: any[]): KernelCompatObject[];
    GetUnderlying(...args: any[]): KernelCompatObject;
    [key: string]: any;
}

export type SimpleName = number;
export type AttributeContainer = any;
export interface MeshBuffer {
    index: Uint32Array;
    position: Float32Array;
    normal: Float32Array;
    indexBuffer?: Uint32Array;
    i: number;
    model: any;
    style?: number;
    color?: number;
    faces?: any;
    edges?: any;
    [key: string]: any;
}
export interface EdgeBuffer {
    index?: Uint32Array;
    position: Float32Array;
    i: number;
    model: any;
    style?: number;
    color?: number;
    [key: string]: any;
}
export interface SolidDuplicateBuffer {
    originalFaceIds: Int32Array;
    copyFaceIds: Int32Array;
    originalEdgeIds: Int32Array;
    copyEdgeIds: Int32Array;
    [key: string]: any;
}

export type RefItem = KernelCompatObject;
export const RefItem: any = kernelCompat.RefItem;
export type Function = KernelCompatObject;
export const Function: any = kernelCompat.Function;
export type CubicFunction = KernelCompatObject;
export const CubicFunction: any = kernelCompat.CubicFunction;
export type SpaceItem = KernelCompatObject;
export const SpaceItem: any = kernelCompat.SpaceItem;
export type ControlData3D = any;
export const ControlData3D: any = kernelCompat.ControlData3D;
export type Creator = KernelCompatObject;
export const Creator: any = kernelCompat.Creator;
export type Transactions = any;
export const Transactions: any = kernelCompat.Transactions;
export type Model = any;
export const Model: any = kernelCompat.Model;
export type Item = KernelCompatObject;
export const Item: any = kernelCompat.Item;
export type TopItem = KernelCompatObject;
export const TopItem: any = kernelCompat.TopItem;
export type Path = any;
export const Path: any = kernelCompat.Path;
export type Rect = any;
export const Rect: any = kernelCompat.Rect;
export type Cube = any;
export const Cube: any = kernelCompat.Cube;
export type BooleanFlags = any;
export const BooleanFlags: any = kernelCompat.BooleanFlags;
export type SurfaceOffsetCurveParams = any;
export const SurfaceOffsetCurveParams: any = kernelCompat.SurfaceOffsetCurveParams;
export interface Surface extends KernelCompatObject { readonly __surfaceBrand?: 'Surface'; }
export const Surface: { new (...args: any[]): Surface; [key: string]: any } = kernelCompat.Surface;
export interface Solid extends KernelCompatObject { readonly __solidBrand?: 'Solid'; }
export const Solid: { new (...args: any[]): Solid; [key: string]: any } = kernelCompat.Solid;
export type Assembly = KernelCompatObject;
export const Assembly: any = kernelCompat.Assembly;
export type RegTransform = any;
export const RegTransform: any = kernelCompat.RegTransform;
export type PlaneItem = KernelCompatObject;
export const PlaneItem: any = kernelCompat.PlaneItem;
export type Curve = KernelCompatObject;
export const Curve: any = kernelCompat.Curve;
export type PolyCurve = KernelCompatObject;
export const PolyCurve: any = kernelCompat.PolyCurve;
export type Hermit = KernelCompatObject;
export const Hermit: any = kernelCompat.Hermit;
export type CubicSpline = KernelCompatObject;
export const CubicSpline: any = kernelCompat.CubicSpline;
export type Polyline = KernelCompatObject;
export const Polyline: any = kernelCompat.Polyline;
export type Contour = KernelCompatObject;
export const Contour: any = kernelCompat.Contour;
export type ContourWithBreaks = KernelCompatObject;
export const ContourWithBreaks: any = kernelCompat.ContourWithBreaks;
export type PlanarCheckParams = any;
export const PlanarCheckParams: any = kernelCompat.PlanarCheckParams;
export type Rect1D = any;
export const Rect1D: any = kernelCompat.Rect1D;
export interface Curve3D extends KernelCompatObject { readonly __curve3DBrand?: 'Curve3D'; }
export const Curve3D: { new (...args: any[]): Curve3D; [key: string]: any } = kernelCompat.Curve3D;
export type Rect2D = any;
export const Rect2D: any = kernelCompat.Rect2D;
export type TrimmedCurve3D = KernelCompatObject;
export const TrimmedCurve3D: any = kernelCompat.TrimmedCurve3D;
export type TrimmedCurve = KernelCompatObject;
export const TrimmedCurve: any = kernelCompat.TrimmedCurve;
export type ReparamCurve3D = KernelCompatObject;
export const ReparamCurve3D: any = kernelCompat.ReparamCurve3D;
export type ReparamCurve = KernelCompatObject;
export const ReparamCurve: any = kernelCompat.ReparamCurve;
export type BridgeCurve3D = KernelCompatObject;
export const BridgeCurve3D: any = kernelCompat.BridgeCurve3D;
export type OffsetCurve3D = KernelCompatObject;
export const OffsetCurve3D: any = kernelCompat.OffsetCurve3D;
export type OffsetCurve = KernelCompatObject;
export const OffsetCurve: any = kernelCompat.OffsetCurve;
export type SurfaceCurve = KernelCompatObject;
export const SurfaceCurve: any = kernelCompat.SurfaceCurve;
export type Spiral = KernelCompatObject;
export const Spiral: any = kernelCompat.Spiral;
export type ConeSpiral = KernelCompatObject;
export const ConeSpiral: any = kernelCompat.ConeSpiral;
export type CurveSpiral = KernelCompatObject;
export const CurveSpiral: any = kernelCompat.CurveSpiral;
export type PlaneCurve = KernelCompatObject;
export const PlaneCurve: any = kernelCompat.PlaneCurve;
export interface Contour3D extends KernelCompatObject { readonly __contour3DBrand?: 'Contour3D'; }
export const Contour3D: { new (...args: any[]): Contour3D; [key: string]: any } = kernelCompat.Contour3D;
export type Plane = KernelCompatObject;
export const Plane: any = kernelCompat.Plane;
export type CartPoint = any;
export const CartPoint: any = kernelCompat.CartPoint;
export type CartPoint3D = any;
export const CartPoint3D: any = kernelCompat.CartPoint3D;
export type ElementarySurface = KernelCompatObject;
export const ElementarySurface: any = kernelCompat.ElementarySurface;
export type TorusSurface = KernelCompatObject;
export const TorusSurface: any = kernelCompat.TorusSurface;
export type FaceShell = KernelCompatObject;
export const FaceShell: any = kernelCompat.FaceShell;
export type EdgeFacesIndexes = any;
export const EdgeFacesIndexes: any = kernelCompat.EdgeFacesIndexes;
export type ShellHistory = any;
export const ShellHistory: any = kernelCompat.ShellHistory;
export type ElementarySolid = KernelCompatObject;
export const ElementarySolid: any = kernelCompat.ElementarySolid;
export type SphereSurface = KernelCompatObject;
export const SphereSurface: any = kernelCompat.SphereSurface;
export type Instance = KernelCompatObject;
export const Instance: any = kernelCompat.Instance;
export interface SpaceInstance extends KernelCompatObject { readonly __spaceInstanceBrand?: 'SpaceInstance'; }
export const SpaceInstance: { new (...args: any[]): SpaceInstance; [key: string]: any } = kernelCompat.SpaceInstance;
export interface PlaneInstance extends KernelCompatObject { readonly __planeInstanceBrand?: 'PlaneInstance'; }
export const PlaneInstance: { new (...args: any[]): PlaneInstance; [key: string]: any } = kernelCompat.PlaneInstance;
export type Region = KernelCompatObject;
export const Region: any = kernelCompat.Region;
export type Direction = any;
export const Direction: any = kernelCompat.Direction;
export type Line = KernelCompatObject;
export const Line: any = kernelCompat.Line;
export type LineSegment = KernelCompatObject;
export const LineSegment: any = kernelCompat.LineSegment;
export type Line3D = KernelCompatObject;
export const Line3D: any = kernelCompat.Line3D;
export type Vector = any;
export const Vector: any = kernelCompat.Vector;
export type Vector3D = any;
export const Vector3D: any = kernelCompat.Vector3D;
export type Axis3D = any;
export const Axis3D: any = kernelCompat.Axis3D;
export type Placement = any;
export const Placement: any = kernelCompat.Placement;
export type Placement3D = any;
export const Placement3D: any = kernelCompat.Placement3D;
export type FormNote = any;
export const FormNote: any = kernelCompat.FormNote;
export type FloatAxis3D = any;
export const FloatAxis3D: any = kernelCompat.FloatAxis3D;
export type FloatPoint3D = any;
export const FloatPoint3D: any = kernelCompat.FloatPoint3D;
export type Mesh = KernelCompatObject;
export const Mesh: any = kernelCompat.Mesh;
export type RegDuplicate = any;
export const RegDuplicate: any = kernelCompat.RegDuplicate;
export type AutoRegDuplicate = any;
export const AutoRegDuplicate: any = kernelCompat.AutoRegDuplicate;
export type NameMaker = any;
export const NameMaker: any = kernelCompat.NameMaker;
export type SNameMaker = any;
export const SNameMaker: any = kernelCompat.SNameMaker;
export type StepData = any;
export const StepData: any = kernelCompat.StepData;
export type Name = any;
export const Name: any = kernelCompat.Name;
export type Matrix = any;
export const Matrix: any = kernelCompat.Matrix;
export type Homogeneous3D = any;
export const Homogeneous3D: any = kernelCompat.Homogeneous3D;
export type Matrix3D = any;
export const Matrix3D: any = kernelCompat.Matrix3D;
export type TopologyItem = KernelCompatObject;
export const TopologyItem: any = kernelCompat.TopologyItem;
export type Edge = KernelCompatObject;
export const Edge: any = kernelCompat.Edge;
export type SurfaceIntersectionCurve = any;
export const SurfaceIntersectionCurve: any = kernelCompat.SurfaceIntersectionCurve;
export type CurveEdge = KernelCompatObject;
export const CurveEdge: any = kernelCompat.CurveEdge;
export type ContourOnSurface = any;
export const ContourOnSurface: any = kernelCompat.ContourOnSurface;
export type ContourOnPlane = any;
export const ContourOnPlane: any = kernelCompat.ContourOnPlane;
export type OrientedEdge = KernelCompatObject;
export const OrientedEdge: any = kernelCompat.OrientedEdge;
export type Loop = KernelCompatObject;
export const Loop: any = kernelCompat.Loop;
export type Face = KernelCompatObject;
export const Face: any = kernelCompat.Face;
export type Vertex = KernelCompatObject;
export const Vertex: any = kernelCompat.Vertex;
export type ModifyValues = any;
export const ModifyValues: any = kernelCompat.ModifyValues;
export type TransformValues = any;
export const TransformValues: any = kernelCompat.TransformValues;
export type SmoothValues = any;
export const SmoothValues: any = kernelCompat.SmoothValues;
export type ShellCuttingParams = any;
export const ShellCuttingParams: any = kernelCompat.ShellCuttingParams;
export type EdgeFunction = any;
export const EdgeFunction: any = kernelCompat.EdgeFunction;
export type FunctionFactory = any;
export const FunctionFactory: any = kernelCompat.FunctionFactory;
export type CharacterCurve = KernelCompatObject;
export const CharacterCurve: any = kernelCompat.CharacterCurve;
export type CharacterCurve3D = KernelCompatObject;
export const CharacterCurve3D: any = kernelCompat.CharacterCurve3D;
export type Arc3D = KernelCompatObject;
export const Arc3D: any = kernelCompat.Arc3D;
export type Arc = KernelCompatObject;
export const Arc: any = kernelCompat.Arc;
export type PolyCurve3D = KernelCompatObject;
export const PolyCurve3D: any = kernelCompat.PolyCurve3D;
export type Polyline3D = KernelCompatObject;
export const Polyline3D: any = kernelCompat.Polyline3D;
export type Bezier3D = KernelCompatObject;
export const Bezier3D: any = kernelCompat.Bezier3D;
export type Bezier = KernelCompatObject;
export const Bezier: any = kernelCompat.Bezier;
export type CubicSpline3D = KernelCompatObject;
export const CubicSpline3D: any = kernelCompat.CubicSpline3D;
export type Hermit3D = KernelCompatObject;
export const Hermit3D: any = kernelCompat.Hermit3D;
export type Nurbs3D = KernelCompatObject;
export const Nurbs3D: any = kernelCompat.Nurbs3D;
export type Nurbs = KernelCompatObject;
export const Nurbs: any = kernelCompat.Nurbs;
export type LineSegment3D = KernelCompatObject;
export const LineSegment3D: any = kernelCompat.LineSegment3D;
export type PointFrame = any;
export const PointFrame: any = kernelCompat.PointFrame;
export type EdgeSequence = any;
export const EdgeSequence: any = kernelCompat.EdgeSequence;
export type MergingFlags = any;
export const MergingFlags: any = kernelCompat.MergingFlags;
export type SweptValues = any;
export const SweptValues: any = kernelCompat.SweptValues;
export type LoftedValues = any;
export const LoftedValues: any = kernelCompat.LoftedValues;
export type EvolutionValues = any;
export const EvolutionValues: any = kernelCompat.EvolutionValues;
export type SweptSide = any;
export const SweptSide: any = kernelCompat.SweptSide;
export type SweptValuesAndSides = any;
export const SweptValuesAndSides: any = kernelCompat.SweptValuesAndSides;
export type RevolutionValues = any;
export const RevolutionValues: any = kernelCompat.RevolutionValues;
export type ExtrusionValues = any;
export const ExtrusionValues: any = kernelCompat.ExtrusionValues;
export type SweptData = any;
export const SweptData: any = kernelCompat.SweptData;
export type RegionBooleanParams = any;
export const RegionBooleanParams: any = kernelCompat.RegionBooleanParams;
export type SmoothSolid = any;
export const SmoothSolid: any = kernelCompat.SmoothSolid;
export type SimpleCreator = KernelCompatObject;
export const SimpleCreator: any = kernelCompat.SimpleCreator;
export type CurveSweptSolid = any;
export const CurveSweptSolid: any = kernelCompat.CurveSweptSolid;
export type CurveExtrusionSolid = any;
export const CurveExtrusionSolid: any = kernelCompat.CurveExtrusionSolid;
export type CurveRevolutionSolid = any;
export const CurveRevolutionSolid: any = kernelCompat.CurveRevolutionSolid;
export type CurveEvolutionSolid = any;
export const CurveEvolutionSolid: any = kernelCompat.CurveEvolutionSolid;
export type CurveLoftedSolid = any;
export const CurveLoftedSolid: any = kernelCompat.CurveLoftedSolid;
export type BooleanSolid = any;
export const BooleanSolid: any = kernelCompat.BooleanSolid;
export type CuttingSolid = any;
export const CuttingSolid: any = kernelCompat.CuttingSolid;
export type SymmetrySolid = any;
export const SymmetrySolid: any = kernelCompat.SymmetrySolid;
export type HoleSolid = any;
export const HoleSolid: any = kernelCompat.HoleSolid;
export type ChamferSolid = any;
export const ChamferSolid: any = kernelCompat.ChamferSolid;
export type FilletSolid = any;
export const FilletSolid: any = kernelCompat.FilletSolid;
export type ShellSolid = any;
export const ShellSolid: any = kernelCompat.ShellSolid;
export type DraftSolid = any;
export const DraftSolid: any = kernelCompat.DraftSolid;
export type RibSolid = any;
export const RibSolid: any = kernelCompat.RibSolid;
export type SplitShell = any;
export const SplitShell: any = kernelCompat.SplitShell;
export type NurbsBlockSolid = any;
export const NurbsBlockSolid: any = kernelCompat.NurbsBlockSolid;
export type FaceModifiedSolid = any;
export const FaceModifiedSolid: any = kernelCompat.FaceModifiedSolid;
export type ModifiedNurbsItem = any;
export const ModifiedNurbsItem: any = kernelCompat.ModifiedNurbsItem;
export type TransformedSolid = any;
export const TransformedSolid: any = kernelCompat.TransformedSolid;
export type ThinShellCreator = any;
export const ThinShellCreator: any = kernelCompat.ThinShellCreator;
export type UnionSolid = any;
export const UnionSolid: any = kernelCompat.UnionSolid;
export type DetachSolid = any;
export const DetachSolid: any = kernelCompat.DetachSolid;
export type DuplicationSolid = any;
export const DuplicationSolid: any = kernelCompat.DuplicationSolid;
export type ReverseCreator = any;
export const ReverseCreator: any = kernelCompat.ReverseCreator;
export type TransformationMaker = any;
export const TransformationMaker: any = kernelCompat.TransformationMaker;
export type ExtensionShell = any;
export const ExtensionShell: any = kernelCompat.ExtensionShell;
export type Graph = any;
export const Graph: any = kernelCompat.Graph;
export type CrossPoint = any;
export const CrossPoint: any = kernelCompat.CrossPoint;
export type PointOnCurve = any;
export const PointOnCurve: any = kernelCompat.PointOnCurve;
export type WireFrame = any;
export const WireFrame: any = kernelCompat.WireFrame;
export type Primitive = any;
export const Primitive: any = kernelCompat.Primitive;
export type Grid = KernelCompatObject;
export const Grid: any = kernelCompat.Grid;
export type Polygon3D = any;
export const Polygon3D: any = kernelCompat.Polygon3D;
export type ConvConvertorProperty3D = any;
export const ConvConvertorProperty3D: any = kernelCompat.ConvConvertorProperty3D;
export type Multiline = any;
export const Multiline: any = kernelCompat.Multiline;
export type VertexOfMultilineInfo = any;
export const VertexOfMultilineInfo: any = kernelCompat.VertexOfMultilineInfo;
export type MLTipParams = any;
export const MLTipParams: any = kernelCompat.MLTipParams;
export type ShellsIntersectionData = any;
export const ShellsIntersectionData: any = kernelCompat.ShellsIntersectionData;
export type ShellsDistanceData = any;
export const ShellsDistanceData: any = kernelCompat.ShellsDistanceData;
export type SpatialOffsetCurveParams = any;
export const SpatialOffsetCurveParams: any = kernelCompat.SpatialOffsetCurveParams;
export type DuplicationValues = any;
export const DuplicationValues: any = kernelCompat.DuplicationValues;
export type DuplicationMeshValues = any;
export const DuplicationMeshValues: any = kernelCompat.DuplicationMeshValues;
export type ExtensionValues = any;
export const ExtensionValues: any = kernelCompat.ExtensionValues;
export type HoleValues = any;
export const HoleValues: any = kernelCompat.HoleValues;
export type SlotValues = any;
export const SlotValues: any = kernelCompat.SlotValues;
export type SolidDuplicate = any;
export const SolidDuplicate: any = kernelCompat.SolidDuplicate;
export type SolidPool = any;
export const SolidPool: any = kernelCompat.SolidPool;

export const Enabler: any = kernelCompat.Enabler;
export const Action: any = kernelCompat.Action;
export const ActionSurface: any = kernelCompat.ActionSurface;
export const ActionSurfaceCurve: any = kernelCompat.ActionSurfaceCurve;
export const ActionSolid: any = kernelCompat.ActionSolid;
export const ActionPoint: any = kernelCompat.ActionPoint;
export const ActionDirect: any = kernelCompat.ActionDirect;
export const ActionPhantom: any = kernelCompat.ActionPhantom;
export const ActionCurve: any = kernelCompat.ActionCurve;
export const ActionCurve3D: any = kernelCompat.ActionCurve3D;
export const ActionRegion: any = kernelCompat.ActionRegion;
export const ActionMesh: any = kernelCompat.ActionMesh;
export const ActionShell: any = kernelCompat.ActionShell;
export const Mutex: any = kernelCompat.Mutex;
export const ContourGraph: any = kernelCompat.ContourGraph;
export const CurveEnvelope: any = kernelCompat.CurveEnvelope;
export const CurveTangent: any = kernelCompat.CurveTangent;
export const CurveUtil: any = kernelCompat.CurveUtil;
export const MeshGrid: any = kernelCompat.MeshGrid;
export const Writer: any = kernelCompat.Writer;
export const Registrator: any = kernelCompat.Registrator;
export const TriFace: any = kernelCompat.TriFace;
export const Conversion: any = kernelCompat.Conversion;
