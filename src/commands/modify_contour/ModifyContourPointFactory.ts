import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type Vec3, type Vec3Like } from '../../kernel/index';
import { degToRad, radToDeg, v3, v3Add, v3ApplyAxisAngle, v3ApplyMat4, v3Clone, v3Manhattan, v3Sub } from '../../kernel/math';
import * as visual from '../../visual_model/VisualModel';
import { ControlPointInfo } from '../../util/Conversion';
import { GeometryFactory, NoOpError, ValidationError } from '../../command/GeometryFactory';
import { FreestyleScaleFactory, FreestyleScaleFactoryLike, MoveFactoryLike, MoveParams, RotateFactoryLike, ScaleParams } from "../translate/TranslateItemFactory";
import { buildCurveFromVertices, extractContourVertices } from "./ContourFilletFactory";

export interface ModifyContourPointParams {
    get controlPointInfo(): ControlPointInfo[];
    set controlPoints(cps: number[] | visual.ControlPoint[]);
}

abstract class ContourPointFactory extends GeometryFactory {
    private _controlPoints: number[] = [];
    get controlPoints(): number[] { return this._controlPoints; }
    set controlPoints(controlPoints: visual.ControlPoint[] | number[]) {
        const result = [];
        for (const cp of controlPoints) {
            if (cp instanceof visual.ControlPoint) result.push(cp.index);
            else result.push(cp);
        }
        this._controlPoints = result;
    }

    async prepare(view: visual.SpaceInstance<visual.Curve3D>) {
        const handle = this.db.lookupHandle?.(view);
        if (!handle) throw new ValidationError("Curve missing SMLib HandleRef");
        return handle as unknown as gk.Contour3D;
    }

    protected _handle?: HandleRef;
    protected _vertices: Vec3Like[] = [];
    protected _isClosed = false;
    protected _rawControlPointCount = 0;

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
            const cpRes = getKernel().curves.getCurveControlPoints({ handle: this._handle.raw });
            this._rawControlPointCount = cpRes.ok ? cpRes.value.points.length : 0;
            const { vertices, isClosed } = extractContourVertices(this._handle);
            this._vertices = vertices;
            this._isClosed = isClosed;
            this._controlPointInfo = vertices.map((v, idx) => ({
                index: idx,
                origin: v3Clone(v),
                segmentIndex: Math.min(idx, Math.max(0, vertices.length - 1)),
                limit: idx === 0 ? 'first' : (!isClosed && idx === vertices.length - 1 ? 'last' : 'other'),
            }));
        } else {
            this._rawControlPointCount = 0;
            this._controlPointInfo = [];
        }
    }

    private _controlPointInfo: ControlPointInfo[] = [];
    get controlPointInfo() { return this._controlPointInfo; }

    private _original!: visual.SpaceInstance<visual.Curve3D>;
    set originalItem(original: visual.SpaceInstance<visual.Curve3D>) { this._original = original; }
    get originalItem() { return this._original; }
}

abstract class ModifyContourPointFactory extends ContourPointFactory implements ModifyContourPointParams {
    async calculate() {
        const { controlPoints, controlPointInfo, _vertices, _isClosed, _handle, _rawControlPointCount } = this;
        this.validate();
        if (_vertices.length < 2) throw new ValidationError("Contour has fewer than 2 vertices");

        const updated = _vertices.map(v => v3Clone(v));
        for (const cpIdx of controlPoints) {
            const info = controlPointInfo[cpIdx];
            if (!info || cpIdx < 0 || cpIdx >= updated.length) continue;
            updated[cpIdx] = v3Clone(this.computeDestination(info));
        }

        const kernel = getKernel();
        return getKernelQueue().enqueue(() => {
            if (_handle && (_rawControlPointCount === updated.length || (_isClosed && _rawControlPointCount === updated.length + 1))) {
                const pts: Vec3[] = updated.map(v => [v.x, v.y, v.z]);
                if (_isClosed && _rawControlPointCount === updated.length + 1) {
                    pts.push([updated[0].x, updated[0].y, updated[0].z]);
                }
                const editRes = kernel.curves.editCurveControlPoints({
                    handle: _handle.raw,
                    points: pts,
                });
                if (editRes.ok) {
                    return new HandleRef(editRes.value, (h) => { kernel.lifecycle.disposeHandle(h); }) as unknown as gk.SpaceInstance;
                }
            }
            return buildCurveFromVertices(updated, _isClosed) as unknown as gk.SpaceInstance;
        });
    }

    protected abstract computeDestination(info: ControlPointInfo): Vec3Like;
    protected abstract validate(): void;
}

export interface MoveContourPointParams extends ModifyContourPointParams, MoveParams {
    pivot: Vec3Like;
    move: Vec3Like;
}

export class MoveContourPointFactory extends ModifyContourPointFactory implements ModifyContourPointParams, MoveFactoryLike {
    pivot: Vec3Like = v3();
    move: Vec3Like = v3();

    protected computeDestination(info: ControlPointInfo): Vec3Like {
        return v3Add(info.origin, this.move);
    }

    validate() {
        if (v3Manhattan(this.move) < 10e-5) throw new NoOpError();
    }

    async showPhantoms() { }

    get items() { return []; }
}

const identityScale: Vec3Like = v3(1, 1, 1);

export class ScaleContourPointFactory extends ModifyContourPointFactory implements ScaleParams {
    pivot: Vec3Like = v3();
    scale: Vec3Like = v3(1, 1, 1);

    protected computeDestination(info: ControlPointInfo): Vec3Like {
        const d = v3Sub(info.origin, this.pivot);
        return v3(
            d.x * this.scale.x + this.pivot.x,
            d.y * this.scale.y + this.pivot.y,
            d.z * this.scale.z + this.pivot.z
        );
    }

    validate() {
        if (v3Manhattan(this.scale, identityScale) < 10e-5) throw new NoOpError();
    }
}

export class FreestyleScaleContourPointFactory extends ModifyContourPointFactory implements FreestyleScaleFactoryLike {
    private readonly freestyle = new FreestyleScaleFactory(this.db, this.materials, this.signals);

    scale: Vec3Like = v3(1, 1, 1);

    protected computeDestination(info: ControlPointInfo): Vec3Like {
        return v3ApplyMat4(info.origin, this.freestyle.deunitMatrix);
    }

    validate() { }

    get pivot(): Vec3Like { return this.freestyle.pivot; }
    set pivot(pivot: Vec3Like) { this.freestyle.pivot = pivot; }
    from(p1: Vec3Like, p2: Vec3Like) { this.freestyle.from(p1, p2); }
    to(p1: Vec3Like, p2: Vec3Like) { this.freestyle.to(p1, p2); }
    get ref(): Vec3Like { return this.freestyle.ref; }
    async showPhantoms() { }
}

export class RotateContourPointFactory extends ModifyContourPointFactory implements RotateFactoryLike {
    pivot: Vec3Like = v3();
    axis: Vec3Like = v3(1, 0, 0);
    angle = 0;

    get degrees() { return radToDeg(this.angle); }
    set degrees(degrees: number) {
        this.angle = degToRad(degrees);
    }

    protected computeDestination(info: ControlPointInfo): Vec3Like {
        const rel = v3Sub(info.origin, this.pivot);
        return v3Add(v3ApplyAxisAngle(rel, this.axis, this.angle), this.pivot);
    }

    validate() {
        if (Math.abs(this.angle) < 10e-5) throw new NoOpError();
    }

    async showPhantoms() { }
}

export class RemoveContourPointFactory extends ContourPointFactory {
    async calculate(): Promise<gk.SpaceInstance[]> {
        const { controlPoints, _vertices, _isClosed } = this;
        const removeSet = new Set(controlPoints);
        const remaining = _vertices.filter((_, idx) => !removeSet.has(idx));
        if (remaining.length < 2) return [];

        const ref = await getKernelQueue().enqueue(() =>
            buildCurveFromVertices(remaining, _isClosed && remaining.length >= 3) as unknown as gk.SpaceInstance,
        );
        return [ref];
    }
}