import * as THREE from 'three';
import * as gk from '../../kernel/kernel';
import { GeometryFactory, ValidationError } from '../../command/GeometryFactory';
import { CornerAngle, cornerInfo, inst2curve, unit } from '../../util/Conversion';
import * as visual from '../../visual_model/VisualModel';

/**
 * Filleting curves is idiosyncratic. The underlying kernel method uses Contours only. Thus, to fillet a polyline, it
 * has to be converted to a contour first. Polyline and Contours can be treated somewhat uniformly.
 */

export interface FilletCurveParams {
    cornerAngles: CornerAngle[];
    radiuses: number[];
}

export interface SegmentAngle {
    origin: THREE.Vector3;
    normal: THREE.Vector3;
}

export class ContourFilletFactory extends GeometryFactory {
    radiuses!: number[];

    async calculate() {
        const { contour, radiuses } = this;

        const result = gk.ActionSurfaceCurve.CreateContourFillets(contour, radiuses.map(unit), gk.ConnectingType.Fillet);
        return new gk.SpaceInstance(result);
    }

    private _contour!: gk.Contour3D;
    get contour(): gk.Contour3D { return this._contour }
    set contour(inst: gk.Contour3D | gk.SpaceInstance | visual.SpaceInstance<visual.Curve3D>) {
        if (inst instanceof gk.SpaceInstance) {
            const curve = inst2curve(inst);
            if (!(curve instanceof gk.Contour3D)) throw new ValidationError("Contour expected");
            this._contour = curve;
        } else if (inst instanceof visual.SpaceInstance) {
            this.contour = this.db.lookup(inst);
            this.originalItem = inst;
            return;
        } else this._contour = inst;

        let fillNumber = this.contour.GetSegmentsCount();
        fillNumber -= this.contour.IsClosed() ? 0 : 1;
        this.radiuses = new Array<number>(fillNumber);
        this.radiuses.fill(0);
    }

    private _controlPoints: visual.ControlPoint[] = [];
    get controlPoints() { return this._controlPoints }
    set controlPoints(controlPoints: visual.ControlPoint[]) {
        this._controlPoints = controlPoints;
    }

    get cornerAngles(): CornerAngle[] {
        const controlPoints = this._controlPoints;

        const contour = this._contour;
        const allCorners = cornerInfo(contour);

        OnlyCornersForSelectedControlPoints: {
            if (controlPoints.length > 0) {
                const result = [];
                for (const point of controlPoints) {
                    result.push(allCorners.get(point.index)!);
                }
                return result;
            } else {
                return [...allCorners.values()];
            }
        }
    }

    private _original!: visual.SpaceInstance<visual.Curve3D>;
    set originalItem(original: visual.SpaceInstance<visual.Curve3D>) { this._original = original }
    get originalItem() { return this._original }
}
