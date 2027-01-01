export {};
const fs = require('node:fs');
const path = require('node:path');
const { resolveRuntimePaths, resolveWebRootInfo } = require('@qq-farm-bot/session-contract');
const isPackaged: boolean = !!(process as any).pkg;

function getResourceRoot(): string {
    const parent = path.join(__dirname, '..');
    // 编译和打包后仍从 src 读取协议、配置和 WASM 等静态资源。
    if (path.basename(parent) === 'dist') return path.join(parent, '..', 'src');
    return parent;
}

function getResourcePath(...segments: string[]): string {
    return path.join(getResourceRoot(), ...segments);
}

function getAppRootForWritable(): string {
    return isPackaged ? path.dirname(process.execPath) : path.join(__dirname, '../..');
}

function getRuntimePaths() {
    const appRoot = getAppRootForWritable();
    return resolveRuntimePaths({
        appRoot,
        isPackaged,
        defaultRuntimeDir: isPackaged ? path.join(appRoot, 'runtime') : path.resolve(appRoot, '../runtime'),
        defaultResourceRoot: getResourceRoot(),
        defaultWebRoot: path.resolve(__dirname, '../../../web/dist'),
    });
}

function getWebRootInfo() {
    return resolveWebRootInfo(getRuntimePaths().runtimeDir, path.resolve(__dirname, '../../../web/dist'));
}

function getDataDir(): string {
    return process.env.FARM_DATA_DIR ? path.resolve(process.env.FARM_DATA_DIR) : path.join(getAppRootForWritable(), 'data');
}

function ensureDataDir(): string {
    const dir = getDataDir();
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    return dir;
}

function getDataFile(filename: string): string {
    return path.join(getDataDir(), filename);
}

// 按面板租户、游戏账号、创建代次和角色共同隔离授权报价、消费限额及待核对记录。
function getRestaurantFile(kind: 'auto' | 'staff' | 'budget', gid: string): string {
    const { FARM_OWNER_ID, FARM_ACCOUNT_ID, FARM_ACCOUNT_CREATED_AT } = process.env;
    if (!FARM_ACCOUNT_ID || !/^[1-9]\d*$/.test(gid)) throw new Error('餐厅账号未连接');
    const scope = JSON.stringify([FARM_OWNER_ID, FARM_ACCOUNT_ID, FARM_ACCOUNT_CREATED_AT, gid]);
    const id = require('node:crypto').createHash('sha256').update(scope).digest('hex');
    return getDataFile('restaurant-' + kind + '-' + id + '.json');
}

function getShareFilePath(): string {
    return getRuntimePaths().shareFilePath;
}

module.exports = {
    isPackaged,
    getResourcePath,
    getRuntimePaths,
    getWebRootInfo,
    getDataDir,
    getDataFile,
    getRestaurantFile,
    ensureDataDir,
    getShareFilePath,
};
