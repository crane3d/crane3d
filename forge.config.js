const fs = require('fs');
const path = require('path');

// When vendor/c3d is absent but a prebuilt N-API c3d.node is present, mark it as built
// so @electron/rebuild does not run `node-gyp rebuild` and wipe build/Release/.
const vendorC3dDir = path.join(__dirname, 'vendor', 'c3d');
const prebuiltC3dNode = path.join(__dirname, 'build', 'Release', 'c3d.node');
const forgeMetaPath = path.join(__dirname, 'build', 'Release', '.forge-meta');
if (!fs.existsSync(vendorC3dDir) && fs.existsSync(prebuiltC3dNode)) {
    try {
        const electronPkg = JSON.parse(
            fs.readFileSync(path.join(__dirname, 'node_modules', 'electron', 'package.json'), 'utf8')
        );
        const nodeAbi = require('node-abi');
        const arch = process.env.npm_config_arch || process.arch;
        const abi = nodeAbi.getAbi(electronPkg.version, 'electron');
        fs.writeFileSync(forgeMetaPath, `${arch}--${abi}`);
    } catch {
        // Ignore if electron or node-abi is not yet installed.
    }
}

module.exports = {
    "packagerConfig": {},
    "hooks": {
        // preMake: async (...args) => {
        //     console.log("pre", args);
        // },
        // postMake: async (...args) => {
        //     console.log("post", args);
        // }
    },
    "makers": [
        {
            "name": "@electron-forge/maker-squirrel",
            "config": {
                "name": "plasticity"
            }
        },
        {
            "name": "@electron-forge/maker-zip",
            "platforms": [
                "darwin"
            ]
        },
        {
            "name": "@electron-forge/maker-deb",
            "config": {}
        },
        {
            "name": "@electron-forge/maker-rpm",
            "config": {}
        }
    ],
    "publishers": [
        {
            "name": "@electron-forge/publisher-github",
            "config": {
                "repository": {
                    "owner": "nkallen",
                    "name": "plasticity"
                },
                "prerelease": true,
                "draft": false
            }
        }
    ],
    "plugins": [
        {
            "name": "@electron-forge/plugin-webpack",
            "config": {
                "devContentSecurityPolicy": "img-src blob: 'self' ; default-src 'self' 'unsafe-inline' data:; script-src 'self' 'unsafe-eval' 'unsafe-inline' data:",
                "mainConfig": "./webpack.main.config.js",
                "devServer": {
                    "liveReload": false,
                    "hot": false
                },
                "port": 3001,
                "loggerPort": 9001,
                "renderer": {
                    "nodeIntegration": true,
                    "config": "./webpack.renderer.config.js",
                    "entryPoints": [
                        {
                            "html": "./src/index.html",
                            "js": "./src/renderer.ts",
                            "name": "main_window"
                        }
                    ]
                }
            }
        }
    ]
}