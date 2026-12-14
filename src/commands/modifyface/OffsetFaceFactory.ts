import * as THREE from 'three';
import * as gk from '../../kernel/kernel';
import { HandleRef } from '../../kernel/index';
import { delegate } from "../../command/FactoryBuilder";
import { GeometryFactory, NoOpError } from '../../command/GeometryFactory';
import { groupBy, MultiGeometryFactory } from '../../command/MultiFactory';
import * as visual from "../../visual_model/VisualModel";
import { ThickFaceFactory } from '../thin-solid/ThinSolidFactory';
import { ModifyFaceFactory } from './ModifyFaceFactory';

export interface OffsetFaceParams {
    distance: number;
    angle: number;
    degrees: number;
    faces: visual.Face[];
}

export class OffsetFaceFactory extends ModifyFaceFactory implements OffsetFaceParams {
    operationType = gk.ModifyingType.Offset;
    get distance() { return this.direction.x }
    set distance(d: number) { this.direction = new THREE.Vector3(d, 0, 0) }
    
    angle = 0;
    get degrees() { return THREE.MathUtils.radToDeg(this.angle) }
    set degrees(degrees: number) {
        this.angle = THREE.MathUtils.degToRad(degrees);
    }

    async calculate() {
        const { solidModel, direction } = this;
        if ((solidModel as unknown) instanceof HandleRef) {
            if (direction.manhattanLength() < 1e-6) throw new NoOpError();
            return super.calculate();
        }
        throw new Error("SMLib solid handle required for OffsetFaceFactory");
    }
}

interface OffsetOrThickFaceParams extends OffsetFaceParams {
    toggle(): void;
}

export class OffsetOrThickFaceFactory extends GeometryFactory implements OffsetOrThickFaceParams {
    private readonly offset = new OffsetFaceFactory(this.db, this.materials, this.signals);
    readonly factories = [this.offset];

    private newBody = false;
    async toggle() {
        this.newBody = !this.newBody
    }

    @delegate solid!: visual.Solid;
    @delegate faces!: visual.Face[];
    @delegate.default(0) distance!: number;
    @delegate.default(0) angle!: number;
    @delegate.get degrees!: number;

    async calculate() {
        const { newBody, distance } = this;
        if (newBody) {
            const thicken = new ThickFaceFactory(this.db, this.materials, this.signals);
            thicken.solid = this.solid;
            thicken.faces = this.offset.faces;
            if (distance > 0) thicken.thickness1 = Math.abs(distance);
            else thicken.thickness2 = Math.abs(distance);
            return thicken.calculate();
        } else {
            this.offset.solid = this.solid;
            return this.offset.calculate();
        }
    }

    get originalItem() {
        if (!this.newBody) return this.offset.originalItem;
    }
}

export class MultiOffsetFactory extends MultiGeometryFactory<OffsetOrThickFaceFactory> {
    @delegate.default(0)
    distance!: number;

    @delegate.default(0)
    angle!: number;

    @delegate.get
    degrees!: number;

    private _faces!: visual.Face[];
    @delegate.update
    get faces() { return this._faces }
    set faces(faces: visual.Face[]) {
        for (const factory of this.factories) factory.cancel();
        this._faces = faces;
        const individuals = [];
        const map = groupBy('parentItem', faces);
        for (const [solid, faces] of map.entries()) {
            const individual = new OffsetOrThickFaceFactory(this.db, this.materials, this.signals);
            individual.solid = solid;
            individual.faces = faces;
            individuals.push(individual);
        }
        this.factories = individuals;
    }

    toggle() { this.factories.forEach(i => i.toggle()) }
}
