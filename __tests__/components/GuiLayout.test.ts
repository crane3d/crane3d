/**
 * @jest-environment ./__tests__/jsdom-env.js
 */
import * as fs from 'fs';
import * as path from 'path';
import * as THREE from 'three';
import { Orientation, ViewportNavigatorGizmo, ViewportNavigatorPass } from '../../src/components/viewport/ViewportNavigator';

interface Rect {
    name: string;
    left: number;
    top: number;
    right: number;
    bottom: number;
}

function rectsOverlap(a: Rect, b: Rect): boolean {
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function parseCssVars(css: string, width: number, height: number): Record<string, number> {
    const vars: Record<string, number> = {};
    const extractVars = (block: string) => {
        const re = /(--gui-[a-z-]+)\s*:\s*(\d+)px/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(block)) !== null) {
            vars[m[1]] = Number(m[2]);
        }
    };

    const rootMatch = css.match(/:root\s*\{([^}]+)\}/);
    if (rootMatch) extractVars(rootMatch[1]);

    // Apply matching @media blocks in document order
    const mediaRe = /@media\s*\((max-width|max-height)\s*:\s*(\d+)px\)\s*\{([\s\S]*?)\n\}/g;
    let mm: RegExpExecArray | null;
    while ((mm = mediaRe.exec(css)) !== null) {
        const kind = mm[1];
        const limit = Number(mm[2]);
        const body = mm[3];
        if ((kind === 'max-width' && width <= limit) || (kind === 'max-height' && height <= limit)) {
            const innerRoot = body.match(/:root\s*\{([^}]+)\}/);
            if (innerRoot) extractVars(innerRoot[1]);
        }
    }
    return vars;
}

describe('GUI Layout Contract, Occlusion & Responsive Geometry', () => {
    const rootDir = path.resolve(__dirname, '../..');
    const html = fs.readFileSync(path.join(rootDir, 'src/index.html'), 'utf-8');
    const css = fs.readFileSync(path.join(rootDir, 'src/css/index.css'), 'utf-8');

    test('index.html uses full-bleed viewport without legacy pane-axis / resize handles', () => {
        expect(html).not.toContain('<crane3d-pane-axis');
        expect(html).not.toContain('<crane3d-pane>');
        expect(html).not.toContain('<crane3d-pane-resize-handle');

        const doc = new DOMParser().parseFromString(html, 'text/html');
        expect(doc.querySelector('crane3d-titlebar')).not.toBeNull();
        expect(doc.querySelector('.gui-stage > crane3d-viewport')).not.toBeNull();
        expect(doc.querySelector('crane3d-viewport > .gui-top-stack > crane3d-palette')).not.toBeNull();
        expect(doc.querySelector('crane3d-viewport > .gui-top-stack > crane3d-viewport-header')).not.toBeNull();
        expect(doc.querySelector('crane3d-viewport > crane3d-toolbar')).not.toBeNull();
        expect(doc.querySelector('crane3d-viewport > crane3d-dialog')).not.toBeNull();
        expect(doc.querySelector('crane3d-viewport > crane3d-keybindings')).not.toBeNull();
        expect(doc.querySelector('.gui-outliner-dock > crane3d-outliner')).not.toBeNull();
        expect(doc.querySelector('.gui-right-dock .gui-snaps-section > crane3d-snaps')).not.toBeNull();
        expect(doc.querySelector('.gui-right-dock .gui-planes-section > crane3d-planes')).not.toBeNull();
    });

    test('Snaps and Planes use natural heights and scroll together in short windows', () => {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        expect(doc.querySelector('.gui-right-dock-card > .gui-snaps-section + .gui-planes-section')).not.toBeNull();
        expect(css).toMatch(/\.gui-right-dock-card\s*\{[^}]*overflow-y:\s*auto/);
        expect(css).not.toMatch(/\.gui-(snaps|planes)-section\s*\{[^}]*(max-height|min-height|flex-grow|flex|overflow-y):/);
    });

    test('CSS enforces pointer-events passthrough on passive HUD wrappers and proper z-index layering', () => {
        for (const selector of [
            '.gui-outliner-dock',
            '.gui-top-stack',
            '.gui-viewport-header-row',
            '.gui-right-dock',
            '.gui-keybindings-container',
        ]) {
            const idx = css.indexOf(selector);
            expect(idx).toBeGreaterThan(-1);
            const block = css.slice(idx, css.indexOf('}', idx) + 1);
            expect(block).toContain('pointer-events: none');
        }

        // Interactive inner regions must re-enable pointer-events
        expect(css).toMatch(/\.gui-outliner-header,\s*\.gui-outliner-list\s*\{[^}]*pointer-events:\s*auto/);
        expect(css).toMatch(/\.gui-palette-bar\s*\{[^}]*pointer-events:\s*auto/);
        expect(css).toMatch(/\.gui-right-dock-card\s*\{[^}]*pointer-events:\s*auto/);

        // TitleBar must have distinct solid background + bottom border, and centered filename must not block drag
        expect(css).toMatch(/\.gui-titlebar\s*\{[^}]*background-color:/);
        expect(css).toMatch(/\.gui-titlebar\s*\{[^}]*border-bottom:/);
        expect(css).toMatch(/\.gui-titlebar-doc\s*\{[^}]*pointer-events:\s*none/);

        // Dropdown menus must opt out of Electron drag regions, and click menus must not use negative top margin
        expect(css).toMatch(/\.crane3d-menu\s*\{[^}]*-webkit-app-region:\s*no-drag/);
        expect(css).toMatch(/\.crane3d-menu\.crane3d-menu--click\s*\{[^}]*margin-top:\s*0/);

        // ViewportHeader must have position: relative so centered cplane pill anchors to Row 3 (not Row 2)
        expect(css).toMatch(/\.gui-top-stack\s+crane3d-viewport-header\s*\{[^}]*position:\s*relative/);

        // Z-index hierarchy check: Outliner/RightDock/Keybindings (20) < TopStack/Toolbar (30) < Dialog (40)
        const getZ = (sel: string) => {
            const idx = css.indexOf(sel);
            const block = css.slice(idx, css.indexOf('}', idx) + 1);
            const m = block.match(/z-index:\s*(\d+)/);
            return m ? Number(m[1]) : -1;
        };
        expect(getZ('.gui-outliner-dock')).toBe(20);
        expect(getZ('.gui-right-dock')).toBe(20);
        expect(getZ('.gui-keybindings-container')).toBe(20);
        expect(getZ('.gui-top-stack')).toBe(30);
        expect(getZ('.gui-toolbar-container')).toBe(30);
        expect(getZ('.gui-dialog-container')).toBe(40);
    });

    const viewportMatrix: Array<{ label: string; width: number; height: number; dialogWidth: number; toolbarWidth: number }> = [
        { label: 'FHD desktop 1920x1080', width: 1920, height: 1080, dialogWidth: 384, toolbarWidth: 520 },
        { label: 'HD desktop 1280x720', width: 1280, height: 720, dialogWidth: 384, toolbarWidth: 460 },
        { label: 'Medium narrow 1100x720', width: 1100, height: 720, dialogWidth: 360, toolbarWidth: 420 },
        { label: 'Narrow 860x640', width: 860, height: 640, dialogWidth: 320, toolbarWidth: 360 },
        { label: 'Very narrow 700x520', width: 700, height: 520, dialogWidth: 280, toolbarWidth: 320 },
        { label: 'Short window 1280x560', width: 1280, height: 560, dialogWidth: 360, toolbarWidth: 440 },
        { label: 'Very short window 1280x440', width: 1280, height: 440, dialogWidth: 360, toolbarWidth: 440 },
    ];

    test.each(viewportMatrix)(
        'no HUD region occlusion at $label ($width x $height)',
        ({ width, height, dialogWidth, toolbarWidth }) => {
            const v = parseCssVars(css, width, height);
            const edge = v['--gui-edge'];
            const gap = v['--gui-gap'];
            const titlebarH = v['--gui-titlebar-h'];
            const contentTop = v['--gui-content-top'];
            const outlinerW = v['--gui-outliner-w'];
            const rightW = v['--gui-right-w'];
            const viewcubeSize = v['--gui-viewcube-size'];
            const viewcubeTop = v['--gui-viewcube-top'];
            const rightPanelTop = v['--gui-right-panel-top'];
            const toolbarH = v['--gui-toolbar-h'];
            const dialogBottom = v['--gui-dialog-bottom'];
            const keybindingsClear = v['--gui-keybindings-clear'];

            const centerLeft = edge + outlinerW + gap;
            const centerRight = edge + rightW + gap;
            const keybindingsVisible = width > 959 && height > 479;

            const titleBar: Rect = { name: 'TitleBar', left: 0, top: 0, right: width, bottom: titlebarH };
            const outliner: Rect = { name: 'Outliner', left: edge, top: contentTop, right: edge + outlinerW, bottom: height - edge };

            const paletteH = width <= 959 ? 68 : 36;
            const headerH = 32;
            const topStackRight = width - (edge + viewcubeSize + 24);
            const palette: Rect = { name: 'Palette', left: centerLeft, top: contentTop, right: topStackRight, bottom: contentTop + paletteH };
            const viewportHeader: Rect = {
                name: 'ViewportHeader',
                left: centerLeft,
                top: palette.bottom + gap,
                right: topStackRight,
                bottom: palette.bottom + gap + headerH,
            };

            const viewCube: Rect = {
                name: 'ViewCube',
                left: width - 12 - viewcubeSize,
                top: viewcubeTop,
                right: width - 12,
                bottom: viewcubeTop + viewcubeSize,
            };

            const rightDock: Rect = {
                name: 'RightDock(Snaps+Planes)',
                left: width - edge - rightW,
                top: rightPanelTop,
                right: width - edge,
                bottom: height - keybindingsClear,
            };

            const dialogMaxW = width <= 759
                ? width - centerLeft - edge
                : width - centerLeft - centerRight - 8;
            const actualDialogW = Math.min(dialogWidth, dialogMaxW);
            const dialogMaxH = height - (height <= 639 ? 132 : 160) - dialogBottom;
            const actualDialogH = Math.min(220, dialogMaxH);
            const dialog: Rect = {
                name: 'Dialog',
                left: centerLeft,
                top: height - dialogBottom - actualDialogH,
                right: centerLeft + actualDialogW,
                bottom: height - dialogBottom,
            };

            const toolbarMaxW = width - centerLeft - (width <= 759 ? edge : 16);
            const actualToolbarW = Math.min(toolbarWidth, toolbarMaxW);
            const toolbarLeft = width <= 759 ? centerLeft : (width - actualToolbarW) / 2;
            const toolbar: Rect = {
                name: 'Toolbar',
                left: toolbarLeft,
                top: height - edge - toolbarH,
                right: toolbarLeft + actualToolbarW,
                bottom: height - edge,
            };

            // 1. TitleBar must never occlude ViewCube, Outliner, or Palette
            expect(rectsOverlap(titleBar, viewCube)).toBe(false);
            expect(rectsOverlap(titleBar, outliner)).toBe(false);
            expect(rectsOverlap(titleBar, palette)).toBe(false);

            // 2. ViewCube must never occlude RightDock, Palette, or ViewportHeader
            expect(rectsOverlap(viewCube, rightDock)).toBe(false);
            expect(rectsOverlap(viewCube, palette)).toBe(false);
            expect(rectsOverlap(viewCube, viewportHeader)).toBe(false);

            // 3. Palette and ViewportHeader must never overlap each other
            expect(rectsOverlap(palette, viewportHeader)).toBe(false);

            // 4. Outliner must never overlap Palette, ViewportHeader, or Dialog
            expect(rectsOverlap(outliner, palette)).toBe(false);
            expect(rectsOverlap(outliner, viewportHeader)).toBe(false);
            expect(rectsOverlap(outliner, dialog)).toBe(false);

            // 5. Dialog must ALWAYS stay vertically above Toolbar (zero collision regardless of width!)
            expect(rectsOverlap(dialog, toolbar)).toBe(false);
            expect(dialog.bottom).toBeLessThan(toolbar.top);

            // 6. On >= 760px widths, Dialog must also not collide with RightDock
            if (width >= 760) {
                expect(rectsOverlap(dialog, rightDock)).toBe(false);
            }

            // 7. RightDock must have positive usable height and not collide with Keybindings when visible
            expect(rightDock.bottom - rightDock.top).toBeGreaterThanOrEqual(120);
            if (keybindingsVisible) {
                const keybindings: Rect = {
                    name: 'Keybindings',
                    left: width - 12 - 200,
                    top: height - 10 - 36,
                    right: width - 12,
                    bottom: height - 10,
                };
                expect(rectsOverlap(rightDock, keybindings)).toBe(false);
            }
        }
    );

    test('ViewportNavigatorGizmo positions click panel and WebGL viewport below TitleBar with valid px units', () => {
        const container = document.createElement('div');
        Object.defineProperty(container, 'offsetWidth', { value: 1280, configurable: true });
        Object.defineProperty(container, 'offsetHeight', { value: 720, configurable: true });
        container.getBoundingClientRect = () => ({
            left: 0, top: 0, right: 1280, bottom: 720, width: 1280, height: 720, x: 0, y: 0, toJSON: () => ({}),
        });
        document.body.appendChild(container);

        const navigate = jest.fn();
        const fakeViewport = { domElement: container, navigate } as any;

        const gizmo = new ViewportNavigatorGizmo(fakeViewport, 100, 12, 44);
        gizmo.updateMatrixWorld(true);
        gizmo.camera.updateMatrixWorld(true);
        const panel = container.querySelector('div.no-drag') as HTMLDivElement;
        expect(panel).not.toBeNull();
        expect(panel.style.right).toBe('12px');
        expect(panel.style.top).toBe('44px');
        expect(panel.style.width).toBe('100px');
        expect(panel.style.height).toBe('100px');

        // Pointerdown on ViewCube must stopPropagation so it does not trigger 3D orbit/select
        const parentDown = jest.fn();
        container.addEventListener('pointerdown', parentDown);
        panel.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
        expect(parentDown).not.toHaveBeenCalled();

        // Pointerup at the center of ViewCube (1280 - 12 - 50 = 1218, 44 + 50 = 94) hits front/Z face
        const parentUp = jest.fn();
        container.addEventListener('pointerup', parentUp);
        panel.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 1218, clientY: 94 }));
        expect(parentUp).not.toHaveBeenCalled();
        expect(navigate).toHaveBeenCalledWith(Orientation.posZ);

        // ViewportNavigatorPass sets WebGL viewport using paddingTop (720 - 100 - 44 = 576)
        const cam = new THREE.PerspectiveCamera();
        const pass = new ViewportNavigatorPass(gizmo, cam);
        pass.setSize(1280, 720);
        const setViewport = jest.fn();
        const fakeRenderer = {
            getPixelRatio: () => 1,
            getViewport: jest.fn(),
            setRenderTarget: jest.fn(),
            clearDepth: jest.fn(),
            setViewport,
            render: jest.fn(),
            autoClear: true,
        } as any;

        pass.render(fakeRenderer, null as any, null as any, 0, false);
        expect(setViewport).toHaveBeenCalledWith(1280 - 100 - 12, 720 - 100 - 44, 100, 100);

        // Offscreen render target at dpr=2 uses physical pixels in Three.js r187+
        setViewport.mockClear();
        const hidpiRenderer = {
            ...fakeRenderer,
            getPixelRatio: () => 2,
        } as any;
        pass.setSize(1280 * 2, 720 * 2);
        pass.render(hidpiRenderer, {} as any, {} as any, 0, false);
        expect(setViewport).toHaveBeenCalledWith((1280 - 100 - 12) * 2, (720 - 100 - 44) * 2, 200, 200);

        container.remove();
    });
});
