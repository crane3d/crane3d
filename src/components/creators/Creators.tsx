import { CompositeDisposable, Disposable } from 'event-kit';
import { render } from 'preact';
import _ from "underscore-plus";
import * as gk from '../../kernel/kernel';
import * as cmd from "../../command/Command";
import { EditorLike } from '../../command/Command';
import { RebuildCommand } from '../../commands/CommandLike';
import { Editor } from '../../editor/Editor';
import { ChangeSelectionModifier } from '../../selection/ChangeSelectionExecutor';
import { SelectionKeypressStrategy } from '../../selection/SelectionKeypressStrategy';
import * as visual from '../../visual_model/VisualModel';

export class Model {
    private readonly keypress = new SelectionKeypressStrategy(this.editor.keymaps);

    constructor(private readonly editor: EditorLike) { }

    get creators(): gk.Creator[] {
        // SMLib direct-modeling BRep solids do not maintain a legacy C3D creator tree.
        return [];
    }

    hoverCreator(_creator: gk.Creator, _e: MouseEvent) {
        return [] as (visual.Face | visual.CurveEdge)[];
    }

    async startRebuild(index: number) {
        const command = new RebuildCommand(this.editor);
        command.index = index;
        this.editor.enqueue(command);
    }

    selectCreator(creator: gk.Creator, e: MouseEvent) {
        const selected = this.hoverCreator(creator, e);
        const editor = this.editor;
        editor.enqueue(new CreatorChangeSelectionCommand(editor, selected, this.keypress.event2modifier(e)));
    }

    get solid(): visual.Solid | undefined {
        const selected = this.editor.selection.selected;
        if (selected.solids.size > 0) return selected.solids.first;
        if (selected.faces.size > 0) return selected.faces.first.parentItem;
        if (selected.edges.size > 0) return selected.edges.first.parentItem;
    }
}

export default (editor: Editor) => {
    class Creators extends HTMLElement {
        private readonly dispose = new CompositeDisposable();
        private readonly model = new Model(editor);

        constructor() {
            super();
            this.render = this.render.bind(this);
        }

        connectedCallback() {
            editor.signals.selectionChanged.add(this.render);
            this.dispose.add(new Disposable(() => editor.signals.selectionChanged.remove(this.render)));
            this.render();
        }

        disconnectedCallback() {
            this.dispose.dispose();
        }

        render() {
            const { model, model: { creators, solid } } = this;
            if (solid === undefined) {
                render(<></>, this);
                return;
            }

            const result = <ol class="h-[42px] absolute bottom-0 w-full pl-2 py-0.5 flex flex-row justify-start space-x-0.5 items-center overflow-x-auto">
                {creators.map((creator, index) => {
                    const Z = `plasticity-creator-unknown`;
                    return <li><Z creator={creator} index={index} item={solid} model={model}></Z></li>
                })}
            </ol>;
            render(result, this);
        }
    }
    customElements.define('plasticity-creators', Creators);

    class Creator extends HTMLElement {
        private _index!: number;
        set index(index: number) { this._index = index }
        get index() { return this._index }

        private _creator!: gk.Creator;
        get creator() { return this._creator }
        set creator(p: gk.Creator) { this._creator = p }

        private _item!: visual.Item;
        get item() { return this._item }
        set item(item: visual.Item) { this._item = item }

        private _model!: Model;
        get model() { return this._model }
        set model(model: Model) { this._model = model }

        constructor() {
            super();
            this.render = this.render.bind(this);
            this.pointerEnter = this.pointerEnter.bind(this);
            this.pointerLeave = this.pointerLeave.bind(this);
            this.pointerDown = this.pointerDown.bind(this);
        }

        connectedCallback() { this.render() }

        render() {
            render(
                <button class="p-2 shadow-lg first:rounded-l last:rounded-r bg-neutral-800 group hover:bg-neutral-700" onPointerEnter={this.pointerEnter} onPointerLeave={this.pointerLeave} onPointerDown={this.pointerDown} tabIndex={-1}>
                    <plasticity-icon name="unknown"></plasticity-icon>
                    <plasticity-tooltip placement="top">Feature</plasticity-tooltip>
                </button>
                , this);
        }

        pointerEnter(e: PointerEvent) {
            if (!e.altKey) {
                this.model.hoverCreator(this.creator, e);
            }
        }

        pointerLeave(e: PointerEvent) {
            editor.selection.hovered.removeAll();
        }

        pointerDown(e: PointerEvent) {
            if (e.altKey) {
                this.model.startRebuild(this.index);
            } else {
                this.model.selectCreator(this.creator, e)
            }
        }
    }
    customElements.define('plasticity-creator', Creator);

    for (const key in gk.CreatorType) {
        class Anon extends Creator { };
        customElements.define(`plasticity-creator-${_.dasherize(key)}`, Anon);
    }
}

export class CreatorChangeSelectionCommand extends cmd.CommandLike {
    constructor(
        editor: cmd.EditorLike,
        private readonly topologyItems: (visual.Face | visual.CurveEdge)[],
        private readonly modifier: ChangeSelectionModifier
    ) {
        super(editor);
    }

    async execute(): Promise<void> {
        const { topologyItems } = this;
        this.editor.changeSelection.onCreatorSelect(topologyItems, this.modifier);
    }
}