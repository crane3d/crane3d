import { Editor } from '../../editor/Editor';
import { Menu, MenuPlacement, MenuTrigger } from './MenuManager';

export default (editor: Editor) => {
    class Anon extends HTMLElement {
        private menu?: Menu;
        private pluck?: Node;
        private boundParent?: HTMLElement;
        private menuTrigger: MenuTrigger = 'oncontextmenu';
        private observer?: MutationObserver;

        connectedCallback() {
            if (this.firstChild) {
                this.initializeMenu();
            } else {
                this.observer = new MutationObserver(() => {
                    if (this.firstChild) {
                        this.observer?.disconnect();
                        this.observer = undefined;
                        this.initializeMenu();
                    }
                });
                this.observer.observe(this, { childList: true });
            }
        }

        private initializeMenu() {
            if (this.menu || !this.firstChild || !this.parentElement) return;
            const pluck = this.firstChild;
            this.pluck = pluck;
            pluck.remove();
            const placement = this.getAttribute('placement') as MenuPlacement | undefined;
            const trigger = (this.getAttribute('trigger') as MenuTrigger | undefined) ?? 'oncontextmenu';
            this.menuTrigger = trigger;
            const parentElement = this.parentElement;
            this.boundParent = parentElement;
            this.menu = new Menu(parentElement, {
                content: pluck,
                placement: placement ?? 'auto',
                trigger,
            });
            if (trigger === 'onclick') parentElement.onclick = this.toggle;
            else parentElement.oncontextmenu = this.show;
            pluck.addEventListener('closeMenu', this.close);
        }

        disconnectedCallback() {
            this.observer?.disconnect();
            this.observer = undefined;
            this.pluck?.removeEventListener('closeMenu', this.close);
            if (this.boundParent) {
                if (this.menuTrigger === 'onclick' && this.boundParent.onclick === this.toggle) {
                    this.boundParent.onclick = null;
                } else if (this.menuTrigger !== 'onclick' && this.boundParent.oncontextmenu === this.show) {
                    this.boundParent.oncontextmenu = null;
                }
            }
            this.menu?.dispose();
            this.menu = undefined;
        }

        toggle = (e: MouseEvent) => {
            e.stopPropagation();
            this.menu?.toggle();
        }

        show = (e: MouseEvent) => {
            this.menu?.show();
        }

        close = () => {
            this.menu?.hide();
        }
    }
    customElements.define('crane3d-menu', Anon);
}