const fs = require('fs');
const path = require('path');

// SMLib is built as an ABI-stable N-API addon via CMake (`yarn build:smlib`).
// When build/Release/smlib.node is present, mark build/Release as up-to-date so
// @electron/rebuild does not invoke legacy node-gyp rebuild and wipe build/Release/.
const smlibAddon = path.join(__dirname, 'build', 'Release', 'smlib.node');
const forgeMetaPath = path.join(__dirname, 'build', 'Release', '.forge-meta');
if (fs.existsSync(smlibAddon)) {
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
