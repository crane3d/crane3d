import * as gk from '../../kernel/kernel';
import { getKernel, getKernelQueue, HandleRef, type Vec3 } from '../../kernel/index';
import { GeometryFactory, ValidationError } from '../../command/GeometryFactory';
import { deunit } from '../../util/Conversion';

export interface CharacterCurveParams {
    tMin: number;
    tMax: number;
    argument: string;
    xFunction: string;
    yFunction: string;
    zFunction: string;
}

function compileMathExpr(expr: string, argName: string): (t: number) => number {
    const cleaned = expr.trim();
    if (!cleaned) throw new ValidationError('Empty analytical expression');
    // Support standard math functions like sin, cos, tan, sqrt, abs, exp, log, pow, pi
    const fn = new Function(
        argName,
        `const { sin, cos, tan, asin, acos, atan, atan2, sinh, cosh, tanh, sqrt, cbrt, abs, exp, log, log10, pow, min, max, floor, ceil, round, PI, E } = Math;
         const pi = PI;
         return (${cleaned});`,
    ) as (t: number) => number;
    const testVal = fn(0);
    if (typeof testVal !== 'number' || Number.isNaN(testVal)) {
        throw new ValidationError(`Invalid analytical expression: ${expr}`);
    }
    return fn;
}

export default class CharacterCurveFactory extends GeometryFactory {
    tMin = 0;
    tMax = Math.PI * 2;
    argument = "t";
    xFunction = "sin(t)";
    yFunction = "t";
    zFunction = "2";

    async calculate() {
        const { tMin, tMax, argument, xFunction, yFunction, zFunction } = this;
        if (!Number.isFinite(tMin) || !Number.isFinite(tMax) || tMax <= tMin) {
            throw new ValidationError('Invalid parameter range [tMin, tMax]');
        }

        const fx = compileMathExpr(xFunction, argument);
        const fy = compileMathExpr(yFunction, argument);
        const fz = compileMathExpr(zFunction, argument);

        const steps = 64;
        const pts: Vec3[] = [];
        for (let i = 0; i <= steps; i++) {
            const t = tMin + ((tMax - tMin) * i) / steps;
            const x = fx(t);
            const y = fy(t);
            const z = fz(t);
            if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
                throw new ValidationError(`Non-finite curve value at ${argument}=${t}`);
            }
            pts.push([deunit(x), deunit(y), deunit(z)]);
        }

        const kernel = getKernel();
        return getKernelQueue().enqueue(() => {
            const res = kernel.curves.createInterpolatedSpline({ points: pts, closed: false });
            if (!res.ok) throw new ValidationError(res.error.message);
            return new HandleRef(res.value, (h) => { kernel.lifecycle.disposeHandle(h); }) as unknown as gk.SpaceInstance;
        });
    }
}
