export default {
    "[command='center-circle'] crane3d-viewport": {
        "v": "gizmo:circle:mode",
    },

    "[command='edit-circle'] crane3d-viewport": {
        "d": "gizmo:circle:radius",
    },

    "[command='edit-center-rectangle'] crane3d-viewport, [command='edit-corner-rectangle'] crane3d-viewport, [command='edit-three-point-rectangle'] crane3d-viewport": {
        "d": "gizmo:rectangle:width",
        "f": "gizmo:rectangle:length",
    },

    "[command='corner-rectangle'] crane3d-viewport, [command='center-rectangle'] crane3d-viewport, [command='corner-box'] crane3d-viewport, [command='center-box'] crane3d-viewport": {
        "^alt": "keyboard:rectangle:mode",
    },

    "[command='polygon'] crane3d-viewport": {
        "shift-wheel+up": "gizmo:polygon:add-vertex",
        "shift-wheel+down": "gizmo:polygon:subtract-vertex",
        "v": "gizmo:polygon:mode",
    },

    "[command='radial-array'] crane3d-viewport, [command='rectangular-array'] crane3d-viewport": {
        "shift-wheel+up": "gizmo:array:add",
        "shift-wheel+down": "gizmo:array:subtract",
    },

    "[command='rebuild'] crane3d-viewport": {
        "shift-wheel+up": "gizmo:rebuild:forward",
        "shift-wheel+down": "gizmo:rebuild:backward",
    },

    "[command='spiral'] crane3d-viewport": {
        "a": "gizmo:spiral:angle",
        "d": "gizmo:spiral:length",
        "r": "gizmo:spiral:radius",
    },

    "[command='revolution'] crane3d-viewport": {
        "a": "gizmo:revolution:angle",
        "t": "gizmo:revolution:thickness",
    },

    "[command='loft'] crane3d-viewport": {
        "t": "gizmo:loft:thickness",
    },

    "[command='evolution'] crane3d-viewport": {
        "a": "gizmo:revolution:angle",
        "t": "gizmo:revolution:thickness",
    },

    "[command='pipe'] crane3d-viewport": {
        "d": "gizmo:pipe:section-size",
        "t": "gizmo:pipe:thickness",
        "a": "gizmo:pipe:angle",

        "q": "keyboard:pipe:union",
        "w": "keyboard:pipe:difference",
        "e": "keyboard:pipe:intersect",
        "r": "keyboard:pipe:new-body",
    },

    "[command='boolean'] crane3d-viewport": {
        "q": "gizmo:boolean:union",
        "w": "gizmo:boolean:difference",
        "e": "gizmo:boolean:intersect",

        "x": "gizmo:move:x",
        "y": "gizmo:move:y",
        "z": "gizmo:move:z",
        "shift-z": "gizmo:move:xy",
        "shift-x": "gizmo:move:yz",
        "shift-y": "gizmo:move:xz",
        "g": "gizmo:move:screen",
    },

    "[command='center-box'] crane3d-viewport, [command='corner-box'] crane3d-viewport, [command='three-point-box'] crane3d-viewport": {
        "q": "keyboard:box:union",
        "w": "keyboard:box:difference",
        "e": "keyboard:box:intersect",
        "r": "keyboard:box:new-body",

        "d": "gizmo:box:width",
        "f": "gizmo:box:length",
        "h": "gizmo:box:height",
    },

    "[command='cylinder'] crane3d-viewport": {
        "q": "keyboard:cylinder:union",
        "w": "keyboard:cylinder:difference",
        "e": "keyboard:cylinder:intersect",
        "r": "keyboard:cylinder:new-body",

        "d": "gizmo:cylinder:height",
        "f": "gizmo:cylinder:radius",
    },

    "[command='sphere'] crane3d-viewport": {
        "q": "keyboard:sphere:union",
        "w": "keyboard:sphere:difference",
        "e": "keyboard:sphere:intersect",
        "r": "keyboard:sphere:new-body",
    },

    "[command='extrude'] crane3d-viewport": {
        "a": "gizmo:extrude:race1",
        "s": "gizmo:extrude:race2",
        "d": "gizmo:extrude:distance1",
        "t": "gizmo:extrude:thickness",

        "q": "keyboard:extrude:union",
        "w": "keyboard:extrude:difference",
        "e": "keyboard:extrude:intersect",
        "r": "keyboard:extrude:new-body",

        "f": "keyboard:extrude:free",
        "v": "keyboard:extrude:pivot"
    },

    "[command='offset-face'] crane3d-viewport": {
        "d": "gizmo:offset-face:distance",
        "a": "gizmo:offset-face:angle",
        "q": "gizmo:offset-face:toggle",
    },

    "[command='refillet-face'] crane3d-viewport": {
        "d": "gizmo:refillet-face:distance",
    },

    "[command='offset-curve'] crane3d-viewport": {
        "d": "gizmo:offset-curve:distance",
    },

    "[command='move'] crane3d-viewport, [command='move-item'] crane3d-viewport, [command='move-empty'] crane3d-viewport, [command='duplicate'] crane3d-viewport, [command='move-control-point'] crane3d-viewport, [command='action-face'] crane3d-viewport": {
        "x": "gizmo:move:x",
        "y": "gizmo:move:y",
        "z": "gizmo:move:z",
        "shift-z": "gizmo:move:xy",
        "shift-x": "gizmo:move:yz",
        "shift-y": "gizmo:move:xz",
        "g": "gizmo:move:screen",

        "f": "keyboard:move:free",
        "v": "keyboard:move:pivot"
    },

    "[command='scale'] crane3d-viewport, [command='scale-item'] crane3d-viewport, [command='scale-empty'] crane3d-viewport, [command='scale-control-point'] crane3d-viewport": {
        "x": "gizmo:scale:x",
        "y": "gizmo:scale:y",
        "z": "gizmo:scale:z",
        "shift-z": "gizmo:scale:xy",
        "shift-x": "gizmo:scale:yz",
        "shift-y": "gizmo:scale:xz",
        "s": "gizmo:scale:xyz",
        "f": "keyboard:scale:free",
        "v": "keyboard:scale:pivot"
    },

    "[command='fillet-solid'] crane3d-viewport": {
        "v": "gizmo:fillet-solid:add",
        "d": "gizmo:fillet-solid:fillet",
        "c": "gizmo:fillet-solid:chamfer",
        "a": "gizmo:fillet-solid:angle",
    },

    "[command='modify-contour'] crane3d-viewport": {
        "d": "gizmo:modify-contour:fillet-all",
    },

    "[command='rotate'] crane3d-viewport, [command='rotate-item'] crane3d-viewport, [command='rotate-empty'] crane3d-viewport, [command='rotate-control-point'] crane3d-viewport, [command='draft-solid'] crane3d-viewport": {
        "x": "gizmo:rotate:x",
        "y": "gizmo:rotate:y",
        "z": "gizmo:rotate:z",
        "r": "gizmo:rotate:screen",
        "f": "keyboard:rotate:free",
        "v": "keyboard:rotate:pivot"
    },

    "[command='curve'] crane3d-viewport": {
        "1": "gizmo:curve:hermite",
        "2": "gizmo:curve:bezier",
        "3": "gizmo:curve:nurbs",
        "4": "gizmo:curve:cubic-spline",
        "cmd-z": "gizmo:curve:undo",
        "ctrl-z": "gizmo:curve:undo",
    },

    "[command='line'] crane3d-viewport": {
        "cmd-z": "gizmo:line:undo",
        "ctrl-z": "gizmo:line:undo",
    },

    "[command='mirror'] crane3d-viewport": {
        "x": "gizmo:mirror:x",
        "y": "gizmo:mirror:y",
        "z": "gizmo:mirror:z",
        "shift-x": "gizmo:mirror:-x",
        "shift-y": "gizmo:mirror:-y",
        "shift-z": "gizmo:mirror:-z",
        "f": "gizmo:mirror:free",
        "v": "gizmo:mirror:pivot",
    },

    "[command='thin-solid'] crane3d-viewport": {
        "d": "gizmo:thin-solid:thickness",
    },

    "[command='place'] crane3d-viewport": {
        "d": "gizmo:place:offset",
        "f": "gizmo:place:flip",
        "a": "gizmo:place:angle",
        "s": "gizmo:place:scale",
    },

    "body:not([gizmo]) crane3d-viewport, body[gizmo='point-picker'] crane3d-viewport": {
        "numpad1": "viewport:navigate:front",
        "numpad3": "viewport:navigate:right",
        "numpad7": "viewport:navigate:top",

        "ctrl-numpad1": "viewport:navigate:back",
        "ctrl-numpad3": "viewport:navigate:left",
        "ctrl-numpad7": "viewport:navigate:bottom",

        "numpad5": "viewport:toggle-orthographic",
    },

    "crane3d-viewport": {
        "space": "viewport:navigate:selection",
        "shift-space": "viewport:grid:selection",
        "alt-z": "viewport:toggle-x-ray",
        "shift-alt-z": "viewport:toggle-overlays",
        "shift-wheel+up": "viewport:grid:incr",
        "shift-wheel+down": "viewport:grid:decr",
    },

    "body:not([gizmo])": {
        "1": "selection:mode:set:control-point",
        "2": "selection:mode:set:edge",
        "3": "selection:mode:set:face",
        "4": "selection:mode:set:solid",
        "tab": "selection:mode:set:all",
        "5": "selection:mode:set:all",

        "ctrl-1": "selection:convert:control-point",
        "ctrl-2": "selection:convert:edge",
        "ctrl-3": "selection:convert:face",
        "ctrl-4": "selection:convert:solid",

        "shift-1": "selection:mode:toggle:control-point",
        "shift-2": "selection:mode:toggle:edge",
        "shift-3": "selection:mode:toggle:face",
        "shift-4": "selection:mode:toggle:solid",

        "c": "command:cut",
        "j": "command:join-curves",
        "g": "command:move",
        "r": "command:rotate",
        "s": "command:scale",
        "shift-p": "command:evolution",
        "p": "command:pipe",
        "b": "command:fillet-solid",
        "e": "command:extrude",
        "alt-e": "command:evolution",
        "t": "command:trim",
        "o": "command:offset-curve",
        "alt-x": "command:mirror",
        "l": "command:loft",

        "x": "command:delete",
        "delete": "command:delete",
        "backspace": "command:delete",

        "m": "command:set-material",
        "alt-m": "command:remove-material",

        "alt-q": "command:rebuild",
        "shift-d": "command:duplicate",
        "ctrl-d": "command:place",

        "shift-a": "command:line",
        "shift-s": "command:curve",

        "shift-z": "command:sphere",
        "shift-x": "command:cylinder",
        "shift-c": "command:corner-box",
        "shift-v": "command:center-box",

        "shift-q": "command:corner-rectangle",
        "shift-w": "command:center-circle",

        "q": "command:boolean",

        "h": "command:hide-selected",
        "shift-h": "command:hide-unselected",
        "alt-h": "command:unhide-all",
        "ctrl-h": "command:invert-hidden",

        "ctrl-g": "command:group-selected",
        "alt-g": "command:ungroup-selected",

        "shift-r": "edit:repeat-last-command",
        "cmd-z": "edit:undo",
        "cmd-shift-z": "edit:redo",
        "ctrl-z": "edit:undo",
        "ctrl-shift-z": "edit:redo",

        "ctrl-c": "edit:copy",
        "cmd-c": "edit:copy",
        "ctrl-v": "edit:paste",
        "cmd-v": "edit:paste",

        "cmd-n": "file:new",
        "ctrl-n": "file:new",
        "cmd-shift-s": "file:save-as",
        "ctrl-shift-s": "file:save-as",
        "cmd-o": "file:open",
        "ctrl-o": "file:open",

        "alt-A": "command:deselect-all",
        "escape": "command:deselect-all",
    },

    "body:not([gizmo]) crane3d-viewport": {
        "/": "viewport:focus",
    },

    "orbit-controls": {
        "mouse1": "orbit:rotate",
        "mouse2": "orbit:pan",
    },

    "viewport-selector": {
        "mouse0": "selection:replace",
        "shift-mouse0": "selection:add",
        "ctrl-mouse0": "selection:remove",
        
        "alt-shift-mouse0": "selection:add",
        "ctrl-alt-mouse0": "selection:add",
        
        "cmd": "selection:option:ignore-mode",
        "alt": "selection:option:extend",
    },

    "viewport-selector[quasimode]": {
        "mouse0": "selection:replace",
        "shift-mouse0": "selection:add",
        "ctrl-mouse0": "selection:remove",
    },

    "body[gizmo=point-picker]": {
        "n": "snaps:set-normal",
        "b": "snaps:set-binormal",
        "t": "snaps:set-tangent",
        "x": "snaps:set-x",
        "y": "snaps:set-y",
        "z": "snaps:set-z",
        "s": "snaps:set-square",

        "mouse2": "point-picker:finish",
        "enter": "point-picker:finish",

        "ctrl": "snaps:temporarily-disable",
        "^ctrl": "snaps:temporarily-enable",
    },

    "body": {
        "alt": "noop",
        "escape": "menu:cancel",
    },

    "body[command] crane3d-viewport": {
        "escape": "command:abort",
    },

    "body[command]:not([gizmo]) crane3d-viewport": {
        "enter": "command:finish",
        "mouse2": "command:finish",

        "tab": "command:quasimode:start",
        "^tab": "command:quasimode:stop",
    },

    "body[command][gizmo]:not([gizmo='point-picker']) crane3d-viewport": {
        "enter": "gizmo:finish", // for `sz0<enter>`, etc
    }
}