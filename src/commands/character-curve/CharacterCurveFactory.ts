import * as gk from '../../kernel/kernel';
import { GeometryFactory } from '../../command/GeometryFactory';

export interface CharacterCurveParams {
    tMin: number;
    tMax: number;
    argument: string;
    xFunction: string;
    yFunction: string;
    zFunction: string;
}

export default class CharacterCurveFactory extends GeometryFactory {
    tMin = 0;
    tMax = Math.PI*2;
    argument = "t";
    xFunction = "sin(t)";
    yFunction = "t";
    zFunction = "2";

    async calculate() {
        const { tMin, tMax, argument, xFunction, yFunction, zFunction } = this;

        const ff = new gk.FunctionFactory();
        const x = ff.CreateAnalyticalFunction(xFunction, argument, tMin, tMax);
        const y = ff.CreateAnalyticalFunction(yFunction, argument, tMin, tMax);
        const z = ff.CreateAnalyticalFunction(zFunction, argument, tMin, tMax);

        if (x === null || y === null || z === null) throw new Error("invalid");

        const placement = new gk.Placement3D();
        const curve = new gk.CharacterCurve3D(x, y, z, gk.LocalSystemType3D.CartesianSystem, placement, tMin, tMax);
        return new gk.SpaceInstance(curve);
    }
}
