import * as THREE from "three";

declare global {
    namespace jest {
        interface Matchers<R> {
            toHaveQuaternion(quat: THREE.Quaternion): R;
            toApproximatelyEqual(vec: THREE.Vector3): R;
            toHaveCentroidNear(vec: THREE.Vector3): R;
        }
    }
}

expect.extend({
    toHaveQuaternion(received: { quaternion?: { x: number; y: number; z: number; w: number }; orientation?: { x: number; y: number; z: number; w: number }; x?: number; y?: number; z?: number; w?: number }, other: { x: number; y: number; z: number; w: number }) {
        const q = (received as any).quaternion ?? (received as any).orientation ?? received;
        const dot = q.x * other.x + q.y * other.y + q.z * other.z + q.w * other.w;
        const pass = Math.abs(dot) > 1 - 10e-6;
        const qArr = [q.x, q.y, q.z, q.w];
        const oArr = [other.x, other.y, other.z, other.w];
        if (pass) {
            return {
                message: () => `expected quaternion ${qArr} not to equal ${oArr}`,
                pass: pass && !this.isNot,
            }
        } else {
            return {
                message: () => `expected quaternion ${qArr} to equal ${oArr}`,
                pass: pass && !this.isNot,
            }
        }
    }
});
expect.extend({
    toApproximatelyEqual(received: { x: number; y: number; z: number }, other: { x: number; y: number; z: number }) {
        const dist = Math.hypot(received.x - other.x, received.y - other.y, received.z - other.z);
        const pass = dist < 0.01;
        const rArr = [received.x, received.y, received.z];
        const oArr = [other.x, other.y, other.z];
        if (pass) {
            return {
                message: () => `expected vec3 ${rArr} not to equal ${oArr}`,
                pass: pass && !this.isNot,
            }
        } else {
            return {
                message: () => `expected vec3 ${rArr} to equal ${oArr}`,
                pass: pass && !this.isNot,
            }
        }
    }
});
expect.extend({
    toHaveCentroidNear(received: THREE.Object3D, other: THREE.Vector3) {
        const bbox = new THREE.Box3().setFromObject(received);
        const center = new THREE.Vector3();
        bbox.getCenter(center);
        const pass = center.distanceTo(other) < 0.005;
        if (pass) {
            return {
                message: () => `expected vec3 ${center.toArray()} not to equal ${other.toArray()}`,
                pass: pass && !this.isNot,
            }
        } else {
            return {
                message: () => `expected vec3 ${center.toArray()} to equal ${other.toArray()}`,
                pass: pass && !this.isNot,
            }
        }
    }
});


export default {}

performance.mark = jest.fn();
performance.measure = jest.fn();
