import { BetterRaycastingPointsMaterial } from "../src/visual_model/VisualModelRaycasting";
import * as THREE from "three";
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import type * as gk from '../src/kernel/kernel';
import MaterialDatabase from "../src/editor/MaterialDatabase";
import { MaterialMemento } from "../src/editor/History";

const line = new LineMaterial({ resolution: new THREE.Vector2(1, 1) });
const highlight = new LineMaterial({ resolution: new THREE.Vector2(1, 1) });
const hover = new LineMaterial({ resolution: new THREE.Vector2(1, 1) });
const mesh = new THREE.Material();
const surface = new THREE.Material();
const region = new THREE.Material();
const controlPoint = new BetterRaycastingPointsMaterial();
controlPoint.userData.resolution = new THREE.Vector2(1, 1);

export class FakeMaterials implements MaterialDatabase {
    line(_o?: any) { return line }
    lineDashed() { return new LineMaterial({ resolution: new THREE.Vector2(1, 1) }) }
    point(_o?: any) { return new THREE.Material() }
    mesh() { return mesh }
    surface(_o?: any) { return surface }
    controlPoint() { return controlPoint }
    region() { return region }

    highlight(o: gk.Edge): LineMaterial;
    highlight(o: gk.Curve3D): LineMaterial;
    highlight(o: gk.Face): THREE.Material;
    highlight(o: gk.PlaneInstance): THREE.Material;
    highlight(o: gk.SpaceInstance): LineMaterial;
    highlight(o: number): THREE.Color;
    highlight(o: any): THREE.Material | THREE.Color { return highlight }

    hover(o: gk.Edge): LineMaterial;
    hover(o: gk.Curve3D): LineMaterial;
    hover(o: gk.SpaceInstance): LineMaterial;
    hover(o: gk.Face): THREE.Material;
    hover(o: gk.PlaneInstance): THREE.Material;
    hover(o: gk.TopologyItem): THREE.Material;
    hover(o: gk.Item): THREE.Material;
    hover(o: number): THREE.Color;
    hover(o: any): THREE.Material | THREE.Color {
        return hover
    }
    clear() {}

    private readonly material = new Map<number, THREE.Material & { color: THREE.Color }>();
    private counter = 0;
    add(name: string, m: THREE.Material & { color: THREE.Color }): number {
        this.material.set(this.counter, m);
        return this.counter++;
    }

    get(id: number) { return this.material.get(id)! }

    setResolution(_size: THREE.Vector2) { }

    saveToMemento(): MaterialMemento {
        return null as any;
    }
    restoreFromMemento(m: MaterialMemento): void {
    }
    validate(): void {
    }
    debug(): void {
    }
}
