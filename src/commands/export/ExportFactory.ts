import * as fs from 'fs';
import * as THREE from 'three';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import * as BufferGeometryUtils from 'three/addons/utils/BufferGeometryUtils.js';
import * as gk from '../../kernel/kernel';
import { getKernel, HandleRef } from '../../kernel/index';
import * as visual from '../../visual_model/VisualModel';
import { deunit } from '../../util/Conversion';
import { GeometryFactory } from '../../command/GeometryFactory';
import { TemporaryObject } from '../../editor/DatabaseLike';

export interface ExportParams {
    sag: number;
    angle: number;
    length: number;
    maxCount: number;
    stepType: gk.StepType;
}

export class ExportFactory extends GeometryFactory {
    filePath!: string;

    private models!: gk.Solid[];
    private _solids!: visual.Solid[];
    get solids() { return this._solids }
    set solids(solids: visual.Solid[]) {
        this._solids = solids;
        this.models = solids.map(solid => this.db.lookup(solid));
    }

    sag = 0.5;
    angle = 1;
    length = 200;
    maxCount = 50;
    stepType = gk.StepType.SpaceStep;

    async doUpdate(): Promise<TemporaryObject[]> {
        const { db, solids } = this;

        const objects = await this.calc();

        const temps: TemporaryObject[] = objects.map((object, i) => {
            db.temporaryObjects.add(object);
            object.visible = false;
            return {
                underlying: object,
                show() {
                    object.visible = true;
                    solids[i].visible = false;
                },
                hide() {
                    object.visible = false;
                    solids[i].visible = true;
                },
                cancel() {
                    for (const child of object.children) {
                        const line = child as THREE.LineSegments;
                        line.geometry.dispose();
                        line.userData.geometry.dispose();
                    }
                    db.temporaryObjects.remove(object);
                    solids[i].visible = true;
                }
            }
        });

        this.cleanupTemps();
        db.temporaryObjects.add(...temps.map(t => t.underlying));
        return this.temps = this.showTemps(temps);
    }

    private async calc(): Promise<THREE.Object3D[]> {
        const { models, sag } = this;
        const kernel = getKernel();
        const objects: THREE.Object3D[] = [];
        for (const model of models) {
            if (!((model as unknown) instanceof HandleRef)) continue;
            const ref = model as unknown as HandleRef;
            const tessRes = kernel.tessellation.tessellate(ref.raw, {
                quality: 'fine',
                chordHeightTolerance: Math.max(1e-4, sag * 0.01),
                normalAngleDegrees: 15,
            });
            if (!tessRes.ok) continue;
            const object = new THREE.Group();
            for (const faceChunk of tessRes.value.faces) {
                const geometry = new THREE.BufferGeometry();
                geometry.setIndex(new THREE.BufferAttribute(faceChunk.indices, 1));
                geometry.setAttribute('position', new THREE.BufferAttribute(faceChunk.positions, 3));
                geometry.setAttribute('normal', new THREE.BufferAttribute(faceChunk.normals, 3));
                const wireframe = new THREE.WireframeGeometry(geometry);
                const line = new THREE.LineSegments(wireframe);
                line.userData.geometry = geometry;
                object.add(line);
            }
            objects.push(object);
        }
        return objects;
    }

    async doCommit() {
        const { filePath } = this;
        const objects = await this.calc();
        const mergedGeometries: THREE.BufferGeometry[] = [];

        try {
            const scene = new THREE.Scene();
            for (const object of objects) {
                const geometries: THREE.BufferGeometry[] = [];
                for (const child of object.children) {
                    const line = child as THREE.LineSegments;
                    const geometry = line.userData.geometry as THREE.BufferGeometry;
                    if (geometry.attributes.position.array.length === 0) continue;
                    geometries.push(geometry);
                }
                const merged = BufferGeometryUtils.mergeGeometries(geometries);
                if (merged === null) continue;
                mergedGeometries.push(merged);
                merged.scale(deunit(1), deunit(1), deunit(1));
                const mesh = new THREE.Mesh(merged);
                mesh.scale.setScalar(deunit(1));
                scene.add(mesh);
            }

            const exporter = new OBJExporter();
            const string = exporter.parse(scene);
            await fs.promises.writeFile(filePath, string);
        } finally {
            for (const object of objects) {
                for (const child of object.children) {
                    const line = child as THREE.LineSegments;
                    line.geometry?.dispose();
                    const faceGeo = line.userData.geometry as THREE.BufferGeometry | undefined;
                    faceGeo?.dispose();
                }
            }
            for (const merged of mergedGeometries) {
                merged.dispose();
            }
            for (const temp of this.temps) temp.cancel();
        }

        return [];
    }
}
