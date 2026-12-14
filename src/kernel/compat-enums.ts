// Geometry kernel compatibility enums (migrated from legacy enum definitions)

export enum ESides {
    SideNone = 0,
    SidePlus = 1,
    SideMinus = -1
}

export enum StepType {
    SpaceStep = 0x01,
    DeviationStep = 0x02,
    MetricStep = 0x04,
    ParamStep = 0x08,
    CollisionStep = 0x10,
    MipStep = 0x20,
}

export enum ElementaryShellType {
    Sphere = 0,
    Torus = 1,
    Cylinder = 2,
    Cone = 3,
    Block = 4,
    Wedge = 5,
    Prism = 6,
    Pyramid = 7,
    Plate = 8,
    Icosahedron = 9,
    Polyhedron = 10,
    Tetrapipe = 11,
    Octapipe = 12,
}

export enum SpaceType {
    Undefined = 0,
    SpaceItem = 1,

    Point3D = 101,
    FreePoint3D = 200,

    Curve3D = 201,
    Line3D = 202,
    LineSegment3D = 203,
    Arc3D = 204,
    Spiral = 205,
    ConeSpiral = 206,
    CurveSpiral = 207,
    CrookedSpiral = 208,
    PolyCurve3D = 209,
    Polyline3D = 210,
    Nurbs3D = 211,
    Bezier3D = 212,
    Hermit3D = 213,
    CubicSpline3D = 214,
    PlaneCurve = 215,
    OffsetCurve3D = 216,
    TrimmedCurve3D = 217,
    ReparamCurve3D = 218,
    BridgeCurve3D = 219,
    CharacterCurve3D = 220,
    ContourOnSurface = 221,
    ContourOnPlane = 222,
    SurfaceCurve = 223,
    SilhouetteCurve = 224,
    SurfaceIntersectionCurve = 225,
    BSpline = 226,
    Contour3D = 227,
    CoonsDerivative = 228,
    FreeCurve3D = 300,

    Surface = 301,
    ElementarySurface = 302,
    Plane = 303,
    ConeSurface = 304,
    CylinderSurface = 305,
    SphereSurface = 306,
    TorusSurface = 307,
    SweptSurface = 308,
    ExtrusionSurface = 309,
    RevolutionSurface = 310,
    EvolutionSurface = 311,
    ExactionSurface = 312,
    ExpansionSurface = 313,
    SpiralSurface = 314,
    RuledSurface = 315,
    SectorSurface = 316,
    PolySurface = 317,
    HermitSurface = 318,
    SplineSurface = 319,
    GridSurface = 320,
    TriBezierSurface = 321,
    TriSplineSurface = 322,
    OffsetSurface = 323,
    DeformedSurface = 324,
    NurbsSurface = 325,
    CornerSurface = 326,
    CoverSurface = 327,
    CoonsPatchSurface = 328,
    GregoryPatchSurface = 329,
    LoftedSurface = 330,
    ElevationSurface = 331,
    MeshSurface = 332,
    GregorySurface = 333,
    SmoothSurface = 334,
    ChamferSurface = 335,
    FilletSurface = 336,
    ChannelSurface = 337,
    FullFilletSurface = 338,
    JoinSurface = 339,
    CurveBoundedSurface = 340,
    BendedUnbendedSurface = 341,
    CylindricBendedSurface = 342,
    CylindricUnbendedSurface = 343,
    ConicBendedSurface = 344,
    ConicUnbendedSurface = 345,
    GregoryRibbonPatchSurface = 346,
    ExplorationSurface = 347,
    SectionSurface = 348,
    FreeSurface = 400,

    Legend = 401,
    Marker = 402,
    Thread = 403,
    Symbol = 404,
    PointsSymbol = 405,
    Rough = 406,
    Leader = 407,
    Dimension3D = 408,
    LinearDimension3D = 409,
    DiameterDimension3D = 410,
    RadialDimension3D = 411,
    AngularDimension3D = 412,
    FreeLegend = 500,

    Item = 501,
    AssistedItem = 502,
    PointFrame = 503,
    WireFrame = 504,
    Solid = 505,
    Instance = 506,
    Assembly = 507,
    Mesh = 508,
    SpaceInstance = 509,
    PlaneInstance = 510,
    Collection = 511,

    FreeItem = 600,
}

export enum CopyMode {
    Same = 0,
    KeepHistory,
    KeepSurface,
    Copy
}

export enum OperationType {
    Internal = -4,
    External = -3,
    Intersect = -2,
    Difference = -1,
    Unknown = 0,
    Union = 1,
    Base = 2,
    Variety = 3,
}

export enum SmoothForm {
    Span = -1,
    Fillet = 0,
    Chamfer = 1,
    Slant1 = 2,
    Slant2 = 3,
}

export enum ThreeStates {
    negative = -1,
    neutral = 0,
    positive = 1
}

export enum CornerForm {
    pointed = 0,
    either = 1,
    uniform = 2,
    sharp = 3,
}

export enum CreatorType {
    Undefined = 0,
    Creator = 1,

    PointsCreator = 101,

    Curve3DCreator = 201,
    Nurbs3DCreator = 202,
    SurfaceSplineCreator = 203,
    ProjectionCurveCreator = 204,
    OffsetCurveCreator = 205,
    IntersectionCurveCreator = 206,
    ConnectingCurveCreator = 207,

    ShellCreator = 501,
    SimpleCreator = 502,
    ElementarySolid = 503,
    CurveSweptSolid = 504,
    CurveExtrusionSolid = 505,
    CurveRevolutionSolid = 506,
    CurveEvolutionSolid = 507,
    CurveLoftedSolid = 508,
    BooleanSolid = 509,
    CuttingSolid = 510,
    SymmetrySolid = 511,
    HoleSolid = 512,
    SmoothSolid = 513,
    ChamferSolid = 514,
    FilletSolid = 515,
    FullFilletSolid = 516,
    ShellSolid = 517,
    DraftSolid = 518,
    RibSolid = 519,
    SplitShell = 520,
    NurbsBlockSolid = 521,
    FaceModifiedSolid = 522,
    ModifiedNurbsItem = 523,
    NurbsModification = 524,
    TransformedSolid = 525,
    ThinShellCreator = 526,
    UnionSolid = 527,
    DetachSolid = 528,
    DuplicationSolid = 529,
    ReverseCreator = 530,
    DividedShell = 531,

    SheetMetalSolid = 601,
    BendOverSegSolid = 602,
    JogSolid = 603,
    BendsByEdgesSolid = 604,
    BendUnbendSolid = 605,
    ClosedCornerSolid = 606,
    StampSolid = 607,
    SphericalStampSolid = 608,
    BeadSolid = 609,
    JalousieSolid = 610,
    JointBendSolid = 611,
    StitchedSolid = 612,
    RuledSolid = 613,
    RestoredEdgesSolid = 614,
    SheetUnionSolid = 615,
    StampRibSolid = 616,
    BendAnySolid = 617,
    SimplifyFlatSolid = 618,
    UserStampSolid = 619,
    RemoveOperationSolid = 620,
    BuildSheetMetalSolid = 621,

    JoinShell = 701,
    MeshShell = 702,
    RuledShell = 703,
    NurbsSurfacesShell = 704,
    TruncatedShell = 705,
    ExtensionShell = 706,
    PatchSetCreator = 707,
    FilletShell = 708,
    MedianShell = 709,
    SectionShell = 710,

    AttributeProvider = 801,

    FreeItem = 900,

}

export enum ModifyingType {
    Remove = 0,
    Create,
    Action,
    Offset,
    Fillet,
    Supple,
    Purify,
    Merger,
    United,
}

export enum FacePropagation {
    None = 0,
    All = 1,
    SmoothlyJointedAlong = 2,
    SmoothlyJointedOrtho = 3,
    SmoothlyJointed = 4,
};

export enum PlaneType {

    Undefined = 0,
    PlaneItem = 1,

    Curve = 201,
    Line = 202,
    LineSegment = 203,
    Arc = 204,
    Cosinusoid = 205,
    PolyCurve = 206,
    Polyline = 207,
    Bezier = 208,
    Hermit = 209,
    Nurbs = 210,
    CubicSpline = 211,
    TrimmedCurve = 212,
    OffsetCurve = 213,
    ReparamCurve = 214,
    PointCurve = 215,
    CharacterCurve = 216,
    ProjCurve = 217,
    SweptImageCurve = 218,
    TransformedCurve = 219,
    ConeBendedCurve = 220,
    ConeUnbendedCurve = 221,

    Contour = 301,
    ContourWithBreaks = 302,
    FreeCurve = 400,

    Multiline = 401,

    Region = 501,

    FreeItem = 600,

};

export enum RegionOperationType {
    Intersect = -2,
    Difference = -1,
    Unknown = 0,
    Union = 1,
};

export enum ResultType {
    Success = 0,

    Empty,
    ToManyAxis,
    ToFewAxis,
    ToManyContours,
    Stars,
    SelfIntersection,
    SelfIntWhenExtended,
    Intersection,
    NoIntersectSolid,
    NoIntersectSection,
    LibNotFound,
    MustBeClosed,
    MustBeOpen,
    AxisIntersection,
    DegenerateAxis,

    MultiSolid,
    CurveError,
    ContourError,
    SurfaceError,
    SolidError,
    ParameterError,
    ThicknessError,
    NoSequenceCurveAndSections,
    SelfIntersect,
    NoIntersect,
    OffsetIntersectError,
    BooleanError,
    NoEdges,
    PrepareError,
    ChamferError,
    FilletError,
    PartlyChamfer,
    PartlyFillet,
    ChamferSurfaceError,
    FilletSurfaceError,
    TooLargeChamfer,
    TooLargeFillet,
    SemiChamfer,
    SemiFillet,
    CuttingError,
    ThinError,
    OffsetError,
    FaceError,
    RibError,
    DraftError,
    NoObjectForDirection,
    AbsorptionSolid,
    Error,
    None,
    Intersect,
    InvalidType,
    NoConvertTextToNurbs,
    SplitWireNotSplitFace,
    SplitWireNotIntersectFace,
    MustBeOnlyOnePoint,
    InvalidPoleUsage,
    ThinWithPole,
    TopologyError,

    BeginOfInvalidRange,

    ErBodyCloosed = TopologyError + 2,
    OneEdge = ErBodyCloosed + 2,
    SomeEdge = OneEdge + 1,
    NoSuitedSketch = OneEdge,

    SketchNoProj = OneEdge + 1,
    NoSheetFace = OneEdge,
    ErHeight = OneEdge,
    ErSketch = ErHeight + 1,
    UpdatePlaceWrong = TopologyError + 2,
    ErDegree = TopologyError + 2,

    EndOfInvalidRange = BeginOfInvalidRange + 20,

    NoObjectInDirNormal,
    NoObjectInDirReverse,
    SolidAffectedByBoolean,
    HaveDegenerateSegment,
    NotAllSourcesFound,
    InvalidEmptyContour,

    UnnecessaryVariables,
    DomainMismatch,
    UnknownTranslatorError,
    UnknownParserError,
    UnknownSymbol,
    NoClosingBracket,
    NoOpeningBracket,
    ImpossibleOperation,
    LostObject,
    NotAllBendsProcessed,
    ValueScalingError,
    RatioScalingError,
    MultiSolidDeflected,
    MultiSolidDefused,
    TransitionError,
    MeshCrossingError,
    ClosedError,
    TooGreatCurve,
    ClosedOrUnClosedError,
    SketchNoSheet,
    BadSketch,
    ConnectionError,
    MeshSmoothError,
    NoIntersectContour,
    ErShMtHeight,
    DegenerateSurface,
    SurfaceEdgesIntersect,
    TooLargeExtension,
    TooSmallExtension,
    VertexExtensionError,
    SurfaceExtensionError,
    NoEdgesConection,
    TooManyPoints,
    TooManyPoints_1,
    DirectionExtensionError,
    ExtensionPoleError,
    MustBeOpenOrClosed,
    TooComplicatedItemsSet,
    NoAxesIntersection,
    TooFarItems,
    ProcessIsStopped,
    ContourSweptError,
    SomeContourError,
    SplitWireNotAllFaces,
    GeneratrixColinearGuide,
    NotEnoughMemory,
    BorderColinearCurve,
    ObjectNotFound,
    PoleBrokenError,
    ApproxError,
    AccuracyError,
    BadVariable,
    BadEdgesForChamfer,
    RevokeStopFillet,
    AdjacentTransitionError,
    ObjectAccessDenied,
    TooManySegments,
    GapShiftError,
    CutBySilhouetteError,
    DegeneratedProjection,
    NotAllContoursUsed,
    ChangedParameter,
    NotAllObjectsUsed,
    ZeroJumperError,
    FullFilletError,

    IncorrectData,
    IncorrectPolylines,
    IncorrectStructure,
    TooFewPoints,
    CoincidentPoints,
    TooSharpAngle,
    ReverseMotion,
    SharpTorsion,
    IncorrectFirstDirection,
    IncorrectLastDirection,
    FirstTangentVector,
    LastTangentVector,
    TangentVectorsUnsuitable,
    IncorrectBezier,
    NoIntersection,
    CriticalConfiguration,
    IncorrectInitialData,
    NotImplemented,
    InsufficientMemory,
    IncorrectFirstTangent,
    IncorrectLastTangent,
    StraightenLastSite,
    IncorrectPolylineStructure,
    IncorrectDataStructure,
    ObjectIsNotPolyline,
    MissingKnots,
    ClosedSpline,
    ObjectNotSelected,
    Reserved1,
    Reserved2,
    TooFewStartPoints,
    BanClosedConfiguration,
    IncorrectDeterminant,
    DimensionsPointsArrays,
    TangentsNotIntersect,
    PointsCoincided,
    FewPointsForClosed,
    TooFewPointsOnSite,
    PointsOnLine,
    TooManyApexes,
    SiteNotConvex,
    CurvatureRange,
    ObjectNotHermiteGD,
    ObjectNotNURBS,
    DerivativeContinuityErr,
    NotEnoughBuildData,
    InternalError,

    DerivativeGap = 198,
    DerivativeGapU,
    DerivativeGapV,

    ContourGapError,
    ContourSegmentsOverlapError,
    ContourSegmentsNoTangentJoint,

    ErrorTotal
}

export enum ArcCreateWay {

}

export enum LocalSystemType3D {
    CartesianSystem,
    CylindricalSystem,
    SphericalSystem,
};

export enum ConnectingType {
    Fillet = 0,
    OnSurface = 1,
    Spline = 2,
    Double = 3,
    Bridge = 4,
};

export enum ItemLocation {
    Undefined = -3,
    Unknown = -2,
    OutOfItem = -1,
    OnItem = 0,
    InItem = 1,
    ByItem = 2,
};

export enum Location {
    Undefined = ItemLocation.Unknown,
    Outside = ItemLocation.OutOfItem,
    OnCurve = ItemLocation.OnItem,
    Inside = ItemLocation.InItem,
};

export enum ProcessState {
    Error = -3,
    Skip = -2,
    Stop = -1,
    Success = 0,
    SelfIntersect = 24,
};

export enum TopologyType {
    Undefined = 0,
    TopItem = 1,

    Vertex = 101,

    Edge = 201,
    CurveEdge = 202,
    OrientedEdge = 203,

    Loop = 301,

    Face = 401,

    FaceShell = 501,

    FreeItem = 600,
};

export enum SurfaceProlongType {
    None = 0x00,
    Planar = 0x01,
    RevolutionAxis = 0x02,
    RevolutionAngle = 0x04,
    Revolution = 0x06,
    ExtrusionGeneratrix = 0x08,
    ExtrusionDistance = 0x10,
    Extrusion = 0x18,
    Contour = 0x20,
    RuledAlongGeneratrix = 0x40,
    RuledAcrossGeneratrix = 0x80,
    Ruled = 0xC0,
};

export enum SenseValue {
    BOTH = 0,
    FORWARD,
    BACK,
};

export enum RefType {
    RefItem = 0,
    PlaneItem,
    SpaceItem,
    TopItem,
    Creator,
    Attribute,
    Primitive,

};

export enum ConvResType {
    Success = 0,
    Error,
    UserCanceled,
    NoBody,
    NoObjects,
    FileOpenError,
    FileWriteError,
    FileDeleteError,
    ImpossibleReadAssembly,
    LicenseNotFound,
    NotEnoughMemory,
    UnknownExtension
};

export enum MLTipType {
    UndefTip,
    LinearTip,
    ArcTip,
    PolylineTip,
    ObliqueTip,

};

export enum SweptWay {
    scalarValue = -2,
    shell = -1,
    surface = 0,
};

export enum MatingType {

    None = -1,
    Position = 0,
    Tangent = 1,
    Normal = 2,
    SmoothG2 = 3,
    SmoothG3 = 4,
};

export enum ExtensionType {
    same = 0,
    tangent,
    direction,
};

export enum ExtensionWay {
    distance = -2,
    vertex = -1,
    shell = 0,
};

export enum LateralKind {
    normal = 0,
    prolong,
};

export enum HoleType {
    BorerValues = 0,
    PocketValues = 1,
    SlotValues = 2,
}

export enum SlotType {

    BallEnd = 0,

    Rectangular = 1,

    TShaped = 2,

    DoveTail = 3,
};

export enum ChangedType {
    Unchanged   = 0x0000,
    Modified    = 0x0001,
    Created     = 0x0002,
    Transformed = 0x0004,
    Reoriented  = 0x0008,
    Deleted     = 0x0010,
    Truncated   = 0x0020,
    Merged      = 0x0040,
    Replaced    = 0x0080,
    Added       = 0x0100,
    Renamed     = 0x0200,
};
