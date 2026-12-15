import * as THREE from "three";
import type { Vec3Like } from "../kernel/types";
import * as gk from '../kernel/kernel';
import { HandleRef } from '../kernel/smlib/handle-ref';

export function truncunit(x: number, precision?: number) {
    if (precision !== undefined) return trunc(unit(x), precision);
    else return unit(x);
}

export function trunc(x: number, precision: number) {
    return Math.trunc(x * precision) / precision;
}

export function unit(x: number): number {
    return x * 100;
}

export function deunit(x: number): number {
    return x / 100;
}

export function quat2axisAngle(quat: THREE.Quaternion): { axis: THREE.Vector3, angle: number } {
    const angle = 2 * Math.acos(quat.w);
    const d = Math.sqrt(1 - quat.w * quat.w);
    const axis = new THREE.Vector3(quat.x / d, quat.y / d, quat.z / d);
    return { axis, angle };
}

export function inst2curve(instance: gk.Item | HandleRef): gk.Curve3D | undefined {
    if (instance instanceof HandleRef) return instance as unknown as gk.Curve3D;
    return undefined;
}

export type ContourAndPlacement = { curve: gk.Curve, placement: gk.Placement3D, surface?: gk.Surface }

export interface ControlPointInfo {
    index: number;
    origin: Vec3Like;
    segmentIndex: number;
    limit: 'other' | 'first' | 'last';
}

export interface CornerAngle {
    index: number;
    origin: Vec3Like;
    tau: Vec3Like;
    axis: Vec3Like;
    angle: number;
}

export function composeMainName(type: gk.CreatorType, clock: number): number {
    type &= 0b1111111111;
    type <<= 32 - 10;
    type |= clock;
    return type;
}

export function decomposeMainName(mainName: number): [number, number] {
    let type = mainName;
    let clock = mainName;
    type >>= 32 - 10;
    type &= 0b1111111111;
    clock <<= 10;
    clock >>= 10;
    return [type, clock];
}

export function toArray<T>(x: T | T[] | undefined): T[] {
    if (x === undefined) return [];
    if (Array.isArray(x)) return x;
    else return [x];
}

export function deg2rad(degrees: number) {
    return 2 * Math.PI * (degrees / 360);
}

export function rad2deg(radians: number) {
    return (radians * 360) / (2 * Math.PI);
}
