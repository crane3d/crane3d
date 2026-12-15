import type { Mat4, MutableVec3Like, QuatLike, Vec3, Vec3Like } from './types';

export interface Mat4Like {
    readonly elements: readonly number[];
}

export const V3_ZERO: Vec3Like = Object.freeze({ x: 0, y: 0, z: 0 });
export const V3_X: Vec3Like = Object.freeze({ x: 1, y: 0, z: 0 });
export const V3_Y: Vec3Like = Object.freeze({ x: 0, y: 1, z: 0 });
export const V3_Z: Vec3Like = Object.freeze({ x: 0, y: 0, z: 1 });

export function v3(x = 0, y = 0, z = 0): MutableVec3Like {
    return { x, y, z };
}

export function v3Clone(a: Vec3Like): MutableVec3Like {
    return { x: a.x, y: a.y, z: a.z };
}

export function v3Add(a: Vec3Like, b: Vec3Like): MutableVec3Like {
    return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function v3Sub(a: Vec3Like, b: Vec3Like): MutableVec3Like {
    return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function v3Scale(a: Vec3Like, s: number): MutableVec3Like {
    return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function v3AddScaled(a: Vec3Like, b: Vec3Like, s: number): MutableVec3Like {
    return { x: a.x + b.x * s, y: a.y + b.y * s, z: a.z + b.z * s };
}

export function v3Mid(a: Vec3Like, b: Vec3Like): MutableVec3Like {
    return { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5, z: (a.z + b.z) * 0.5 };
}

export function v3Neg(a: Vec3Like): MutableVec3Like {
    return { x: -a.x, y: -a.y, z: -a.z };
}

export function v3Dot(a: Vec3Like, b: Vec3Like): number {
    return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function v3Cross(a: Vec3Like, b: Vec3Like): MutableVec3Like {
    return {
        x: a.y * b.z - a.z * b.y,
        y: a.z * b.x - a.x * b.z,
        z: a.x * b.y - a.y * b.x,
    };
}

export function v3LenSq(a: Vec3Like): number {
    return a.x * a.x + a.y * a.y + a.z * a.z;
}

export function v3Len(a: Vec3Like): number {
    return Math.hypot(a.x, a.y, a.z);
}

export function v3Dist(a: Vec3Like, b: Vec3Like): number {
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function v3Manhattan(a: Vec3Like, b: Vec3Like = V3_ZERO): number {
    return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.z - b.z);
}

export function v3Norm(a: Vec3Like): MutableVec3Like {
    const len = v3Len(a);
    if (len < 1e-12) return { x: 0, y: 0, z: 0 };
    return { x: a.x / len, y: a.y / len, z: a.z / len };
}

export function v3ApplyQuat(v: Vec3Like, q: QuatLike): MutableVec3Like {
    const ix = q.w * v.x + q.y * v.z - q.z * v.y;
    const iy = q.w * v.y + q.z * v.x - q.x * v.z;
    const iz = q.w * v.z + q.x * v.y - q.y * v.x;
    const iw = -q.x * v.x - q.y * v.y - q.z * v.z;
    return {
        x: ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
        y: iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
        z: iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
    };
}

export function quatIdentity(): QuatLike {
    return { x: 0, y: 0, z: 0, w: 1 };
}

export function quatInvert(q: QuatLike): QuatLike {
    return { x: -q.x, y: -q.y, z: -q.z, w: q.w };
}

export function quatMultiply(a: QuatLike, b: QuatLike): QuatLike {
    return {
        x: a.x * b.w + a.w * b.x + a.y * b.z - a.z * b.y,
        y: a.y * b.w + a.w * b.y + a.z * b.x - a.x * b.z,
        z: a.z * b.w + a.w * b.z + a.x * b.y - a.y * b.x,
        w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    };
}

export function quatFromAxisAngle(axis: Vec3Like, angle: number): QuatLike {
    const n = v3Norm(axis);
    const half = angle * 0.5;
    const s = Math.sin(half);
    return { x: n.x * s, y: n.y * s, z: n.z * s, w: Math.cos(half) };
}

export function quatFromUnitVectors(from: Vec3Like, to: Vec3Like): QuatLike {
    const f = v3Norm(from);
    const t = v3Norm(to);
    let r = v3Dot(f, t) + 1;
    let x: number, y: number, z: number, w: number;
    if (r < 1e-6) {
        r = 0;
        if (Math.abs(f.x) > Math.abs(f.z)) {
            x = -f.y; y = f.x; z = 0; w = 0;
        } else {
            x = 0; y = -f.z; z = f.y; w = 0;
        }
    } else {
        x = f.y * t.z - f.z * t.y;
        y = f.z * t.x - f.x * t.z;
        z = f.x * t.y - f.y * t.x;
        w = r;
    }
    const len = Math.hypot(x, y, z, w);
    if (len < 1e-12) return quatIdentity();
    return { x: x / len, y: y / len, z: z / len, w: w / len };
}

export function mat4Identity(): Mat4 {
    return [
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        0, 0, 0, 1,
    ];
}

export function mat4IsIdentity(m: readonly number[], eps = 1e-9): boolean {
    const id = mat4Identity();
    for (let i = 0; i < 16; i++) {
        if (Math.abs(m[i] - id[i]) > eps) return false;
    }
    return true;
}

export function mat4MakeTranslation(x: number, y: number, z: number): Mat4 {
    return [
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        x, y, z, 1,
    ];
}

export function mat4MakeScale(x: number, y: number, z: number): Mat4 {
    return [
        x, 0, 0, 0,
        0, y, 0, 0,
        0, 0, z, 0,
        0, 0, 0, 1,
    ];
}

export function mat4MakeRotationFromQuat(q: QuatLike): Mat4 {
    const { x, y, z, w } = q;
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2;
    const yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;
    return [
        1 - (yy + zz), xy + wz, xz - wy, 0,
        xy - wz, 1 - (xx + zz), yz + wx, 0,
        xz + wy, yz - wx, 1 - (xx + yy), 0,
        0, 0, 0, 1,
    ];
}

export function mat4MakeRotationAxis(axis: Vec3Like, angle: number): Mat4 {
    return mat4MakeRotationFromQuat(quatFromAxisAngle(axis, angle));
}

export function mat4Multiply(a: readonly number[], b: readonly number[]): Mat4 {
    const out = new Array<number>(16);
    for (let col = 0; col < 4; col++) {
        for (let row = 0; row < 4; row++) {
            out[col * 4 + row] =
                a[0 * 4 + row] * b[col * 4 + 0] +
                a[1 * 4 + row] * b[col * 4 + 1] +
                a[2 * 4 + row] * b[col * 4 + 2] +
                a[3 * 4 + row] * b[col * 4 + 3];
        }
    }
    return out as unknown as Mat4;
}

export function mat4Transpose(m: readonly number[]): Mat4 {
    return [
        m[0], m[4], m[8], m[12],
        m[1], m[5], m[9], m[13],
        m[2], m[6], m[10], m[14],
        m[3], m[7], m[11], m[15],
    ];
}

export function makeBasisMat4(ex: Vec3Like, ey: Vec3Like, ez: Vec3Like, origin: Vec3Like = V3_ZERO): Mat4Like {
    const elements: Mat4 = [
        ex.x, ex.y, ex.z, 0,
        ey.x, ey.y, ey.z, 0,
        ez.x, ez.y, ez.z, 0,
        origin.x, origin.y, origin.z, 1,
    ];
    return { elements };
}

export function degToRad(deg: number): number {
    return deg * (Math.PI / 180);
}

export function radToDeg(rad: number): number {
    return rad * (180 / Math.PI);
}

export function toTuple(v: Vec3Like | Vec3): Vec3 {
    return 'x' in v ? [v.x, v.y, v.z] : [v[0], v[1], v[2]];
}

export function v3ApplyAxisAngle(v: Vec3Like, axis: Vec3Like, angle: number): MutableVec3Like {
    return v3ApplyQuat(v, quatFromAxisAngle(axis, angle));
}

export function v3ApplyMat4(v: Vec3Like, m: readonly number[]): MutableVec3Like {
    const x = v.x, y = v.y, z = v.z;
    const w = 1 / (m[3] * x + m[7] * y + m[11] * z + m[15]);
    return {
        x: (m[0] * x + m[4] * y + m[8] * z + m[12]) * w,
        y: (m[1] * x + m[5] * y + m[9] * z + m[13]) * w,
        z: (m[2] * x + m[6] * y + m[10] * z + m[14]) * w,
    };
}

export function v3AngleBetween(a: Vec3Like, b: Vec3Like): number {
    const na = v3Norm(a);
    const nb = v3Norm(b);
    return Math.acos(Math.max(-1, Math.min(1, v3Dot(na, nb))));
}

export function atan2Rad(y: number, x: number): number {
    return Math.atan2(y, x);
}
