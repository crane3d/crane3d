//@ts-ignore
global.console = {
    log: console.log,
    error: console.error,
    warn: jest.fn(),
    info: jest.fn(),
    debug: console.debug,
    assert: (cond, ...args) => expect(cond).toBeTruthy(),
    trace: console.trace,
    time: jest.fn(),
    timeEnd: jest.fn(),
};

try {
    // Optional legacy C3D initialization for pre-migration test suites when c3d.node is present.
    require('../lib/c3d/enums');
    const license = require('../license-key.json');
    const c3d = require('../build/Release/c3d.node');
    if (c3d?.Enabler?.EnableMathModules && license?.name && license?.key) {
        c3d.Enabler.EnableMathModules(license.name, license.key);
    }
} catch {
    // Running without legacy c3d.node (e.g., SMLib kernel test suites).
}

jest.mock('three/examples/jsm/loaders/EXRLoader.js');

global.performance = {
    now: () => 0,
    mark: jest.fn(),
    measure: jest.fn(),
};

if (typeof navigator !== 'undefined') {
    navigator.keyboard = {
        getLayoutMap() {
            return Promise.resolve({
                get() {},
            });
        },
    };
}
