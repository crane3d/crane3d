import * as THREE from "three";
import { assertUnreachable } from "../util/Util";
import * as visual from '../visual_model/VisualModel';
import { EditorSignals } from "./EditorSignals";
import { EmptyMemento, MementoOriginator } from "./History";
import { Images } from "./Images";
import { EmptyJSON } from "./serialization/Crane3DDocument";

export type EmptyId = number;

export type EmptyInfo = { tag: 'Image', path: string }

export abstract class Empty extends visual.SpaceItem {
    constructor(readonly simpleName: EmptyId) {
        super();
        this.layers.set(visual.Layers.Empty);
    }
}

const startCounter = 0;

export class ImageEmpty extends Empty {
    readonly plane: THREE.Mesh;

    constructor(simpleName: EmptyId, readonly texture: THREE.Texture) {
        super(simpleName);
        const image = texture.image as { width: number; height: number };
        const aspect = image.width / image.height;
        const fac = 5;
        const geometry = new THREE.PlaneGeometry(fac * aspect, fac, 1, 1);
        const material = new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide });
        this.plane = new THREE.Mesh(geometry, material);
        this.add(this.plane);
        this.renderOrder = visual.RenderOrder.ImageEmpty;
    }

    get outline(): THREE.Object3D | undefined {
        if (!this.visible) return undefined;
        return this;
    }

    dispose() {
        this.plane.geometry.dispose();
        const material = this.plane.material;
        if (Array.isArray(material)) {
            for (const m of material) m.dispose();
        } else {
            material.dispose();
        }
    }
}

export class Empties implements MementoOriginator<EmptyMemento>{
    private counter: EmptyId = startCounter;
    private readonly id2info = new Map<EmptyId, Readonly<EmptyInfo>>();
    private readonly id2empty = new Map<EmptyId, Empty>();
    private readonly emptyRefCounts = new Map<Empty, number>();

    private retainEmpty(empty: Empty) {
        this.emptyRefCounts.set(empty, (this.emptyRefCounts.get(empty) ?? 0) + 1);
    }

    private readonly releaseEmpty = (empty: Empty) => {
        const current = this.emptyRefCounts.get(empty);
        if (current === undefined) return;
        if (current <= 1) {
            this.emptyRefCounts.delete(empty);
            empty.dispose();
        } else {
            this.emptyRefCounts.set(empty, current - 1);
        }
    };

    constructor(
        private readonly images: Images,
        private readonly signals: EditorSignals
    ) { }

    addImage(filePath: string): ImageEmpty {
        const id = this.counter++;
        const info = { tag: 'Image', path: filePath } as EmptyInfo;
        const texture = this.images.get(filePath);
        if (texture === undefined) throw new Error("invalid precondition: " + filePath);
        const empty = new ImageEmpty(id, texture);
        return this.add(id, empty, info);
    }

    duplicate<T extends Empty>(empty: T): T {
        if (empty instanceof ImageEmpty) {
            const id = this.counter++;
            const info = this.id2info.get(empty.simpleName);
            if (info === undefined) throw new Error("Empty has no info");
            const dup = new ImageEmpty(id, empty.texture);
            return this.add(id, dup, info) as unknown as T;
        } else {
            throw new Error('Invalid empty type');
        }
    }

    private add<T extends Empty>(id: EmptyId, empty: T, info: EmptyInfo): T {
        this.retainEmpty(empty);
        this.id2empty.set(id, empty);
        this.id2info.set(id, info);
        this.signals.emptyAdded.dispatch(empty);
        return empty;
    }

    delete(empty: Empty) {
        const id = empty.simpleName;
        const existed = this.id2empty.delete(id);
        this.id2info.delete(id);
        this.signals.emptyRemoved.dispatch(empty);
        if (existed) this.releaseEmpty(empty);
    }

    lookupById(id: EmptyId): Empty {
        return this.id2empty.get(id)!;
    }

    get items(): Empty[] {
        return [...this.id2empty.values()];
    }

    removeItem(empty: Empty) {
        this.id2info.delete(empty.simpleName);
        const existed = this.id2empty.delete(empty.simpleName);
        if (existed) this.releaseEmpty(empty);
    }

    saveToMemento(): EmptyMemento {
        for (const empty of this.id2empty.values()) {
            this.retainEmpty(empty);
        }
        return new EmptyMemento(
            this.counter,
            new Map(this.id2info),
            new Map(this.id2empty),
            this.releaseEmpty,
        );
    }

    restoreFromMemento(m: EmptyMemento) {
        for (const empty of m.id2empty.values()) {
            this.retainEmpty(empty);
        }
        const previousEmpties = [...this.id2empty.values()];
        (this.counter as Empties['counter']) = m.counter;
        (this.id2info as Empties['id2info']) = new Map(m.id2info);
        (this.id2empty as Empties['id2empty']) = new Map(m.id2empty);
        for (const empty of previousEmpties) {
            this.releaseEmpty(empty);
        }
    }

    clear() {
        const previousEmpties = [...this.id2empty.values()];
        this.id2info.clear();
        this.id2empty.clear();
        this.counter = startCounter;
        for (const empty of previousEmpties) {
            this.releaseEmpty(empty);
        }
    }

    async deserialize(jsons: EmptyJSON[]) {
        for (const json of jsons) {
            switch (json.type) {
                case 'Image':
                    this.addImage(json.image!);
                    break;
                default: assertUnreachable(json.type);
            }
        }
    }

    validate() { }
    debug() { }
}
