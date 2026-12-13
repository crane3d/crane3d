import KeymapManager from "@crane3d/cad-keymap";
import { CompositeDisposable, Disposable } from "event-kit";
import * as THREE from "three";

/**
 * This class is responsible for listening to events (e.g., keydown events) and sending them to the keymap manager
 * to be interpreted and to invoke the various commands. Most of the implementation is concerned with mapping mouse
 * events (e.g., pointerdown, wheel) to keystrokes that the keymap manager understands (e.g., mouse0, wheel+up).
 */

type State = { tag: 'none' } | { tag: 'down', button: number, start: THREE.Vector2, event: PointerEvent };

export class KeyboardEventManager {
    private state: State = { tag: 'none' };
    private readonly disposable = new CompositeDisposable();

    constructor(private readonly keymaps: AtomKeymap.KeymapManager) {
        this.onPointerDown = this.onPointerDown.bind(this);
        this.onPointerMove = this.onPointerMove.bind(this);
        this.onPointerUp = this.onPointerUp.bind(this);
        this.onWheel = this.onWheel.bind(this);
        this.onKeyDown = this.onKeyDown.bind(this);
        this.onKeyUp = this.onKeyUp.bind(this);
        this.onContextMenu = this.onContextMenu.bind(this);

        window.addEventListener('keydown', this.onKeyDown);
        window.addEventListener('keyup', this.onKeyUp);
        window.addEventListener('pointerdown', this.onPointerDown);
        window.addEventListener('pointermove', this.onPointerMove);
        window.addEventListener('pointerup', this.onPointerUp);
        window.addEventListener('wheel', this.onWheel, { passive: false });
        window.addEventListener('contextmenu', this.onContextMenu);

        this.disposable.add(new Disposable(() => {
            window.removeEventListener('keydown', this.onKeyDown);
            window.removeEventListener('keyup', this.onKeyUp);
            window.removeEventListener('pointerdown', this.onPointerDown);
            window.removeEventListener('pointermove', this.onPointerMove);
            window.removeEventListener('pointerup', this.onPointerUp);
            window.removeEventListener('wheel', this.onWheel);
            window.removeEventListener('contextmenu', this.onContextMenu);
        }));
    }

    dispose() {
        this.disposable.dispose();
    }

    private onKeyDown(e: KeyboardEvent) {
        this.keymaps.handleKeyboardEvent(e);
    }

    private onKeyUp(e: KeyboardEvent) {
        this.keymaps.handleKeyboardEvent(e);
    }

    private onPointerDown(e: PointerEvent) {
        if (this.state.tag !== 'none') return;
        this.state = { tag: 'down', button: e.button, start: new THREE.Vector2(e.clientX, e.clientY), event: e };
        const event = KeymapManager.buildKeydownEvent(`mouse${e.button}`, {
            ctrl: e.ctrlKey,
            alt: e.altKey,
            shift: e.shiftKey,
            cmd: e.metaKey,
            target: e.target as HTMLElement,
        });
        this.keymaps.handleKeyboardEvent(event);
    }

    private onPointerMove(e: PointerEvent) {
    }

    private onPointerUp(e: PointerEvent) {
        if (this.state.tag !== 'down') return;
        if (this.state.button !== e.button) return;
        this.state = { tag: 'none' };
        const event = KeymapManager.buildKeyupEvent(`mouse${e.button}`, {
            ctrl: e.ctrlKey,
            alt: e.altKey,
            shift: e.shiftKey,
            cmd: e.metaKey,
            target: e.target as HTMLElement,
        });
        this.keymaps.handleKeyboardEvent(event);
    }

    private onWheel(e: WheelEvent) {
        const key = e.deltaY < 0 ? 'wheel+up' : 'wheel+down';
        const event = KeymapManager.buildKeydownEvent(key, {
            ctrl: e.ctrlKey,
            alt: e.altKey,
            shift: e.shiftKey,
            cmd: e.metaKey,
            target: e.target as HTMLElement,
        });
        this.keymaps.handleKeyboardEvent(event);
    }

    private onContextMenu(e: MouseEvent) {
        e.preventDefault();
    }
}
