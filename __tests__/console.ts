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

import '../src/kernel/compat-enums';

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
