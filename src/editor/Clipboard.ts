import * as c3d from '../kernel/kernel';
import { getKernel } from '../kernel';
import { HandleRef } from '../kernel/smlib/handle-ref';
import * as cmd from "../command/Command";

interface ClipboardItem {
    name: string;
    items: Array<c3d.Item | HandleRef>;
    smbPayloads?: Uint8Array[];
}

export class Clipboard {
    private _all: ClipboardItem[] = [];
    get all(): readonly ClipboardItem[] { return this._all }

    constructor(private readonly editor: cmd.EditorLike) { }

    copy() {
        const { editor: { signals, selection, db } } = this;
        const solidViews = [...selection.selected.solids];
        const curveViews = [...selection.selected.curves];

        const items: Array<c3d.Item | HandleRef> = [];
        const smbPayloads: Uint8Array[] = [];
        const kernel = getKernel();

        for (const view of [...solidViews, ...curveViews]) {
            const handleRef = db.lookupHandle?.(view);
            if (handleRef) {
                const cloned = kernel.lifecycle.cloneHandle(handleRef.raw);
                if (cloned.ok) {
                    items.push(new HandleRef(cloned.value, (h) => { kernel.lifecycle.disposeHandle(h); }));
                }
                if (handleRef.raw.kind !== 'curve') {
                    const smb = kernel.io.serializeToSmb(handleRef.raw);
                    if (smb.ok) smbPayloads.push(smb.value);
                }
            } else {
                items.push(db.lookup(view));
            }
        }

        let solidString = "";
        if (solidViews.length === 1) solidString = `1 solid`;
        else if (solidViews.length > 1) solidString = `${solidViews.length} solids`;

        let curveString: string | undefined = undefined;
        if (curveViews.length === 1) curveString = `1 curve`;
        else if (curveViews.length > 1) curveString = `${curveViews.length} curves`;

        const name = [solidString, curveString].filter(x => !!x).join(',');

        this._all.push({ name, items, smbPayloads });
        signals.clipboardChanged.dispatch();
    }

    paste(index = this.all.length - 1) {
        const { all } = this;
        if (index < 0) throw new Error("invalid index");
        if (index >= this._all.length) throw new Error("invalid index");
        const copied = all[index];
        const command = new PasteCommand(this.editor, copied);
        this.editor.enqueue(command, true);
    }

    clear() {
        for (const entry of this._all) {
            for (const item of entry.items) {
                if (item instanceof HandleRef && !item.isDisposed) {
                    item.release();
                }
            }
        }
        this._all = [];
        this.editor.signals.clipboardChanged.dispatch();
    }
}

export class PasteCommand extends cmd.CommandLike {
    constructor(
        editor: cmd.EditorLike,
        private readonly item: ClipboardItem
    ) { super(editor) }

    async execute(): Promise<void> {
        const kernel = getKernel();
        const promises = [];
        for (const item of this.item.items) {
            if (item instanceof HandleRef) {
                const cloned = kernel.lifecycle.cloneHandle(item.raw);
                if (!cloned.ok) throw new Error(cloned.error.message);
                const ref = new HandleRef(cloned.value, (h) => { kernel.lifecycle.disposeHandle(h); });
                promises.push(this.editor.db.addItem(ref as unknown as c3d.Item));
            } else {
                const dup = item.Duplicate().Cast<c3d.Item>(item.IsA());
                promises.push(this.editor.db.addItem(dup));
            }
        }
        await Promise.all(promises);
    }
}
