import { CompositeDisposable } from "event-kit";
import { listen } from '../atom/delegated-listener';

export type MenuPlacement = 'top' | 'bottom' | 'left' | 'right' | 'auto';
export type MenuTrigger = 'onclick' | 'oncontextmenu';

interface MenuOptions {
    content: Node;
    placement: MenuPlacement;
    trigger?: MenuTrigger;
}

type MenuOffset = {
    top: number;
    left: number;
};

let activeClickMenu: Menu | undefined;

export class Menu {
    private readonly disposable = new CompositeDisposable();
    private openDisposable?: CompositeDisposable;
    private _isOpen = false;
    private readonly trigger: MenuTrigger;

    get isOpen() { return this._isOpen; }

    dispose() {
        this.hide();
        this.disposable.dispose();
    }

    private readonly div = document.createElement('div');

    constructor(private readonly target: HTMLElement, private readonly options: MenuOptions) {
        const { div } = this;
        this.trigger = options.trigger ?? 'oncontextmenu';
        div.appendChild(options.content);
        div.setAttribute('class', this.trigger === 'onclick' ? 'crane3d-menu crane3d-menu--click' : 'crane3d-menu');
        if (this.trigger !== 'onclick') {
            this.disposable.add(
                listen(
                    div,
                    'mouseleave',
                    undefined,
                    this.leave
                )
            );
        }
    }

    toggle() {
        if (this._isOpen) this.hide();
        else this.show();
    }

    show() {
        if (this.trigger === 'onclick' && activeClickMenu && activeClickMenu !== this) {
            activeClickMenu.hide();
        }

        const { target, options: { placement }, div } = this;
        const pos = target.getBoundingClientRect();

        document.body.appendChild(div);
        const actualWidth = div.offsetWidth;
        const actualHeight = div.offsetHeight;

        const calculatedOffset = this.calculateOffset(
            placement,
            pos,
            actualWidth,
            actualHeight
        );

        this.applyPlacement(calculatedOffset, placement);

        this._isOpen = true;
        if (this.trigger === 'onclick') {
            activeClickMenu = this;
            this.attachClickDismissListeners();
        }
    }

    private attachClickDismissListeners() {
        this.openDisposable?.dispose();
        const onPointerDown = (e: Event) => {
            const eventTarget = e.target as Node | null;
            if (!eventTarget) return;
            if (this.div.contains(eventTarget) || this.target.contains(eventTarget)) return;
            this.hide();
        };
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') this.hide();
        };
        document.addEventListener('pointerdown', onPointerDown, true);
        document.addEventListener('keydown', onKeyDown, true);
        this.openDisposable = new CompositeDisposable({
            dispose: () => {
                document.removeEventListener('pointerdown', onPointerDown, true);
                document.removeEventListener('keydown', onKeyDown, true);
            }
        });
    }

    private calculateOffset(placement: MenuPlacement, pos: DOMRect, actualWidth: number, actualHeight: number): MenuOffset {
        {
            return placement === 'bottom'
                ? {
                    top: pos.top + pos.height,
                    left: pos.left + pos.width / 2 - actualWidth / 2
                }
                : placement === 'top'
                    ? {
                        top: pos.top - actualHeight,
                        left: pos.left + pos.width / 2 - actualWidth / 2
                    }
                    : placement === 'left'
                        ? {
                            top: pos.top + pos.height / 2 - actualHeight / 2,
                            left: pos.left - actualWidth
                        }
                        : /* placement === 'right' */ {
                            top: pos.top + pos.height / 2 - actualHeight / 2,
                            left: pos.left + pos.width
                        };
        }
    }

    private applyPlacement(offset: MenuOffset, placement: MenuPlacement) {
        const { div } = this;

        const width = div.offsetWidth;
        const height = div.offsetHeight;

        // manually read margins because getBoundingClientRect includes difference
        const computedStyle = window.getComputedStyle(div);
        const marginTop = parseInt(computedStyle.marginTop, 10) || 0;
        const marginLeft = parseInt(computedStyle.marginLeft, 10) || 0;

        offset.top += marginTop;
        offset.left += marginLeft;

        div.style.top = offset.top + 'px';
        div.style.left = offset.left + 'px';

        div.classList.add('in');

        // check to see if placing div in new offset caused the div to resize itself
        const actualWidth = div.offsetWidth;
        const actualHeight = div.offsetHeight;

        if (placement === 'top' && actualHeight !== height) {
            offset.top = offset.top + height - actualHeight;
        }

        const delta = this.getViewportAdjustedDelta(placement, offset, actualWidth, actualHeight);

        if (delta.left) offset.left += delta.left;
        else offset.top += delta.top;

        div.style.top = offset.top + 'px';
        div.style.left = offset.left + 'px';
    };

    private getViewportAdjustedDelta(placement: string, pos: MenuOffset, actualWidth: number, actualHeight: number) {
        var delta = { top: 0, left: 0 };

        let viewportPadding = 10;
        let viewportDimensions = document.body.getBoundingClientRect();

        if (/right|left/.test(placement)) {
            var topEdgeOffset = pos.top - viewportPadding;
            var bottomEdgeOffset =
                pos.top + viewportPadding + actualHeight;
            if (topEdgeOffset < viewportDimensions.top) {
                // top overflow
                delta.top = viewportDimensions.top - topEdgeOffset;
            } else if (
                bottomEdgeOffset >
                viewportDimensions.top + viewportDimensions.height
            ) {
                // bottom overflow
                delta.top =
                    viewportDimensions.top + viewportDimensions.height - bottomEdgeOffset;
            }
        } else {
            var leftEdgeOffset = pos.left - viewportPadding;
            var rightEdgeOffset = pos.left + viewportPadding + actualWidth;
            if (leftEdgeOffset < viewportDimensions.left) {
                // left overflow
                delta.left = viewportDimensions.left - leftEdgeOffset;
            } else if (rightEdgeOffset > viewportDimensions.right) {
                // right overflow
                delta.left =
                    viewportDimensions.left + viewportDimensions.width - rightEdgeOffset;
            }
        }

        return delta;
    }

    private leave = () => {
        this.hide();
    }

    hide = () => {
        this._isOpen = false;
        this.openDisposable?.dispose();
        this.openDisposable = undefined;
        if (activeClickMenu === this) activeClickMenu = undefined;
        this.div.remove();
    }
}

const autoToken = /\s?auto?\s?/i;
