const rules = require('./webpack.rules');
const plugins = require('./webpack.plugins');
const TerserPlugin = require("terser-webpack-plugin");
const CopyPlugin = require("copy-webpack-plugin");

rules.push({
    test: /\.css$/,
    use: [
        {
            loader: 'style-loader',
        },
        {
            loader: 'css-loader',
        },
        {
            loader: 'postcss-loader',
        },
    ],
});

rules.push({
    test: /\.(png|jpg|svg|jpeg|gif|exr)$/i,
    use: [
        {
            loader: 'file-loader',
            options: {
                name: 'img/[name].[ext]',
                publicPath: '../.'
            }
        },
    ],
});

const libraries = [
    { from: "build/Release/smlib.node", to: "[name][ext]", noErrorOnMissing: true },
];
if (process.platform == "linux") libraries.push({ from: "build/Release/*.so", to: "[name][ext]", noErrorOnMissing: true });
if (process.platform == "darwin") libraries.push({ from: "build/Release/*.dylib", to: "[name][ext]", noErrorOnMissing: true });
if (process.platform == "win32") {
    libraries.push({ from: "build/Release/*.dll", to: "[name][ext]", noErrorOnMissing: true });
    libraries.push({ from: "build/Release/smlib.pdb", to: "[name][ext]", noErrorOnMissing: true });
}
plugins.push(
    new CopyPlugin({
        patterns: libraries,
    })
)

module.exports = (_env, argv) => {
    const isProduction = argv?.mode === 'production';
    return {
        devtool: isProduction ? 'source-map' : 'eval-source-map',
        'node': {
            __dirname: false,
        },
        module: {
            rules,
        },
        plugins: plugins,
        resolve: {
            extensions: ['.js', '.ts', '.jsx', '.tsx', '.css'],
        },
        optimization: {
            minimize: isProduction,
            minimizer: [new TerserPlugin({
                terserOptions: { keep_classnames: true }
            })],
        },
        devServer: {
            liveReload: false,
        },
    };
};
