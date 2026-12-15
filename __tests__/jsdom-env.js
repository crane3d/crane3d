// Pre-seed an empty cache entry for optional native `canvas` so jsdom cleanly
// falls back to `exports.Canvas = null` even when `canvas.node` is not compiled.
try {
    const canvasPath = require.resolve('canvas');
    if (!require.cache[canvasPath]) {
        require.cache[canvasPath] = {
            id: canvasPath,
            filename: canvasPath,
            loaded: true,
            exports: {},
        };
    }
} catch (_) {
    // canvas package not installed; jsdom handles this natively.
}

const JSDOMEnvironment = require('jest-environment-jsdom').default;

class Crane3DJsdomEnvironment extends JSDOMEnvironment {
    async setup() {
        await super.setup();
        if (this.global.HTMLCanvasElement) {
            this.global.HTMLCanvasElement.prototype.getContext = () => ({
                beginPath() {},
                arc() {},
                closePath() {},
                fill() {},
                fillText() {},
                clearRect() {},
                drawImage() {},
                fillRect() {},
                measureText: () => ({ width: 0 }),
                fillStyle: '',
                font: '',
                textAlign: '',
            });
        }
    }
}

module.exports = Crane3DJsdomEnvironment;
