export {};

const { createHash } = require('node:crypto');
const path = require('node:path');
const { getDataDir } = require('../../config/runtime-paths');
const { readJsonFile, writeJsonFileAtomic } = require('../json-db');
const { isAlreadyClaimedError } = require('../share');
const network = require('../../utils/network');
const { rpc } = require('./transport');
const { itemDto, signature, error } = require('./model');

// 官方 Share 表：102 为牧场每日分享，奖励 80021:5，与农场的 1 独立。
const SHARE_ID = 102;
const DOC_ID = 2101;

// 业务进程重启时，会话宿主的登录快照可能早于领取。仅保存游戏已确认的日期，按面板账号和游戏角色隔离。
let remembered: { scope: string; file: string; dateKey: string } | undefined;
function claimRecord() {
    const accountId = process.env.FARM_ACCOUNT_ID;
    const gid = network.getUserState()?.gid;
    if (!accountId || !gid) return;
    const scope = JSON.stringify([accountId, String(gid)]);
    if (remembered?.scope !== scope) {
        const file = path.join(getDataDir(), 'ranch-daily-share', createHash('sha256').update(scope).digest('hex') + '.json');
        remembered = { scope, file, dateKey: readJsonFile(file)?.dateKey || '' };
    }
    return remembered;
}

function rememberClaim(dateKey: string, record = claimRecord()) {
    if (!record || !dateKey || record.dateKey === dateKey) return;
    record.dateKey = dateKey;
    try {
        writeJsonFileAtomic(record.file, { dateKey }, 0, 0o600);
    } catch {
        // 记录写入失败不应让已确认的游戏操作变成失败或触发重发。
    }
}

function getState(): any {
    const info = network.getDailyShareInfo(SHARE_ID);
    if (info.claimed) rememberClaim(info.dateKey);
    const claimed = !!info.claimed || (!!info.dateKey && claimRecord()?.dateKey === info.dateKey);
    return { ...info, claimed, canClaim: !claimed, shared: claimed || BigInt(info.shareCount) > 0n, rewards: [itemDto({ id: 80021, count: 5 })] };
}

async function prepare(): Promise<any> {
    const state = getState();
    if (!state.claimed && !state.shared && !(await rpc('checkShare')).can_share) throw error('RANCH_SHARE_UNAVAILABLE', '当前分享入口不可用');
    return state;
}

async function claim(): Promise<any> {
    const current = claimRecord();
    const initial = getState();
    if (initial.claimed) return { skipped: true, rewards: [] };
    if (!initial.shared) {
        const reply = await rpc('reportShare', { share_id: SHARE_ID, doc_id: DOC_ID }, true);
        network.applyShareInfos(reply.share_infos || {});
    }
    const state = getState();
    if (state.claimed) return { skipped: true, rewards: [] };
    if (claimRecord() !== current || state.dateKey !== initial.dateKey) throw error('RANCH_STATE_CHANGED', '牧场账号或日期已变化，请刷新核对');
    if (!state.shared) throw error('RANCH_RESULT_UNKNOWN', '分享上报未能确认，请刷新核对，勿重复提交');
    let reply;
    try {
        reply = await rpc('claimShare', { share_id: SHARE_ID }, true);
    } catch (cause: any) {
        // 只在领取接口识别 1009001。已经领取不意味着本次又获得了新的奖励。
        if (!isAlreadyClaimedError(cause)) throw cause;
        if (current) rememberClaim(state.dateKey, current);
        return { skipped: true, rewards: [] };
    }
    if (claimRecord() !== current || network.getDailyShareInfo(SHARE_ID).dateKey !== state.dateKey) throw error('RANCH_RESULT_UNKNOWN', '领取期间账号或日期已变化，请刷新核对');
    network.applyShareInfos(reply.share_infos || {});
    if (!getState().claimed || signature(reply.rewards) !== signature(state.rewards)) throw error('RANCH_RESULT_UNKNOWN', '每日分享奖励回包未能确认，请刷新核对，勿重复提交');
    return { skipped: false, rewards: reply.rewards };
}

module.exports = { getState, prepare, claim };
