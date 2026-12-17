import * as THREE from 'three';
import { ThreePointBoxFactory } from "../../src/commands/box/BoxFactory";
import { EditorSignals } from "../../src/editor/EditorSignals";
import { GeometryDatabase } from "../../src/editor/GeometryDatabase";
import MaterialDatabase from "../../src/editor/MaterialDatabase";
import { ParallelMeshCreator } from '../../src/editor/MeshCreator';
import { SolidCopier } from '../../src/editor/SolidCopier';
import { SelectionExtensionStrategy } from '../../src/selection/SelectionExtensionStrategy';
import * as visual from '../../src/visual_model/VisualModel';
import { FakeMaterials } from "../../__mocks__/FakeMaterials";
import '../matchers';

let extend: SelectionExtensionStrategy;
let signals: EditorSignals;
let db: GeometryDatabase;
let materials: MaterialDatabase;

beforeEach(() => {
    materials = new FakeMaterials();
    signals = new EditorSignals();
    db = new GeometryDatabase(new ParallelMeshCreator(), new SolidCopier(), materials, signals);
    extend = new SelectionExtensionStrategy(db);
})

let solid1: visual.Solid;

beforeEach(async () => {
    expect(db.temporaryObjects.children.length).toBe(0);
    const makeBox = new ThreePointBoxFactory(db, materials, signals);
    makeBox.p1 = new THREE.Vector3();
    makeBox.p2 = new THREE.Vector3(1, 0, 0);
    makeBox.p3 = new THREE.Vector3(1, 1, 0);
    makeBox.p4 = new THREE.Vector3(1, 1, 1);
    solid1 = await makeBox.commit() as visual.Solid;
});

test("extendEdge no hint", () => {
    const startEdge = solid1.edges.get(0);
    const result = extend.extendEdge(startEdge, new Set());
    expect(result.length).toBe(4);
    expect(result[0].simpleName).toBe(startEdge.simpleName);
    expect(new Set(result.map(e => e.simpleName)).size).toBe(4);
});


test("extendEdge hint plus", () => {
    const startEdge = solid1.edges.get(0);
    const resultNoHint = extend.extendEdge(startEdge, new Set());
    const noHintNames = resultNoHint.map(e => e.simpleName);

    let foundAlternateLoop = false;
    for (const face of solid1.faces) {
        const resultWithHint = extend.extendEdge(startEdge, new Set([face]));
        expect(resultWithHint.length).toBe(4);
        expect(resultWithHint[0].simpleName).toBe(startEdge.simpleName);
        expect(new Set(resultWithHint.map(e => e.simpleName)).size).toBe(4);
        if (resultWithHint.map(e => e.simpleName).join('|') !== noHintNames.join('|')) {
            foundAlternateLoop = true;
        }
    }
    expect(foundAlternateLoop).toBe(true);
});
