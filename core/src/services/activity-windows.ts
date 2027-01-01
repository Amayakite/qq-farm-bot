import type { ActivityWindow, SellConditionContext } from '../config/sell-conditions';

import { protectSeasonalItems } from './activity-center/seasonal';

const { sendMsgAsync, networkEvents } = require('../utils/network');
const { types } = require('../utils/proto');
const { getServerTimeSec, logWarn, toTimeSec } = require('../utils/utils');
const { directoryWindowsFromList } = require('./activity-gameplay-registry');

const CACHE_TTL_MS = 5 * 60 * 1000;
const RETRY_LOG_INTERVAL_MS = 60 * 1000;

let activityWindows: ReadonlyMap<string, ActivityWindow> = new Map();
let directoryWindows: ReadonlyArray<ActivityWindow & { gameplayKey?: string; gameSummary?: string }> = [];
let loadedAt = 0;
let pendingRefresh: Promise<{ windows: ReadonlyMap<string, ActivityWindow>; activities: any[] }> | null = null;
let revision = 0;
let lastFailureLogAt = 0;

function decodeActivityWindows(reply: any): ReadonlyMap<string, ActivityWindow> {
    const rows: any[] = Array.isArray(reply?.activity_windows) ? reply.activity_windows : [];
    const windows = new Map<string, ActivityWindow>();
    for (const row of rows) {
        const id = String(row?.id ?? '').trim();
        if (!/^[1-9]\d*$/.test(id)) continue;
        windows.set(id, {
            id,
            name: String(row?.name || ''),
            beginTime: toTimeSec(row?.begin_time),
            endTime: toTimeSec(row?.end_time),
        });
    }
    return windows;
}

// 原始活动数据只在本次请求内共享。目录在账号 worker 内缓存，只含时间、说明和汇总进度，不保留名单和原始任务。
async function requestActivityList() {
    if (pendingRefresh) return pendingRefresh;
    const version = revision;
    const request = (async () => {
        const body: Uint8Array = types.ActivityListRequest.encode(
            types.ActivityListRequest.create({ game_scene_id: 1 })
        ).finish();
        const { body: replyBody } = await sendMsgAsync(
            'gamepb.activitypb.ActivityService',
            'List',
            body
        );
        const reply = types.ActivityListReply.decode(replyBody);
        if (version !== revision) throw new Error('活动列表已更新');
        const nextWindows = decodeActivityWindows(reply);
        const directory = directoryWindowsFromList(nextWindows, reply.activities, getServerTimeSec());
        if (directory.length === 0) {
            throw new Error('活动列表回包未包含时间配置');
        }
        directoryWindows = directory;
        activityWindows = nextWindows;
        loadedAt = Date.now();
        return { windows: activityWindows, activities: reply.activities || [] };
    })();
    pendingRefresh = request;
    try {
        return await request;
    } finally {
        if (pendingRefresh === request) pendingRefresh = null;
    }
}

async function refreshActivityWindows(): Promise<ReadonlyMap<string, ActivityWindow>> {
    return (await requestActivityList()).windows;
}

function isAutomationActivityOpen(key: string, instanceId?: string): boolean {
    if (!loadedAt) return false;
    const now = getServerTimeSec();
    const open = (row: ActivityWindow) => (!row.beginTime || row.beginTime <= now) && (!row.endTime || row.endTime > now);
    return directoryWindows.some(row => {
        if (row.gameplayKey !== key || (instanceId && row.id !== instanceId)) return false;
        const original = activityWindows.get(row.id);
        return open(row) && (!original || open(original));
    });
}

// 有新鲜时间表且没有开放中的玩法时跳过。其余场景只读一次 List，同时更新目录和背包时间。
async function getAutomationActivities(key: string): Promise<any[]> {
    if (loadedAt > 0 && Date.now() - loadedAt < CACHE_TTL_MS && !isAutomationActivityOpen(key)) return [];
    const { activities } = await requestActivityList();
    return isAutomationActivityOpen(key) ? activities : [];
}

async function getActivityWindows(): Promise<ReadonlyArray<ActivityWindow>> {
    const fresh = loadedAt > 0 && Date.now() - loadedAt < CACHE_TTL_MS;
    if (!fresh) {
        try {
            await refreshActivityWindows();
        } catch (error) {
            if (directoryWindows.length === 0) throw error;
        }
    }
    const now = getServerTimeSec();
    // 账号限定入口在刷新失败或活动截止时不复用上次的进度。
    return directoryWindows.filter(row => !row.gameSummary || (Date.now() - loadedAt < CACHE_TTL_MS
        && row.beginTime <= now && now < row.endTime)).map(window => ({ ...window }));
}

function invalidateActivityWindows(): void {
    revision++;
    pendingRefresh = null;
    loadedAt = 0;
}

async function getSellConditionContext(): Promise<SellConditionContext> {
    const fresh = loadedAt > 0 && Date.now() - loadedAt < CACHE_TTL_MS;
    if (!fresh) {
        try {
            await refreshActivityWindows();
        } catch (error: any) {
            const now = Date.now();
            if (now - lastFailureLogAt >= RETRY_LOG_INTERVAL_MS) {
                lastFailureLogAt = now;
                logWarn('仓库', `活动时间同步失败: ${error?.message || error}`);
            }
        }
    }
    return {
        nowSec: getServerTimeSec(),
        activityWindows: protectSeasonalItems(activityWindows, getServerTimeSec()),
        // 空时间表依然禁止条件出售。
        activityWindowsLoaded: loadedAt > 0 && activityWindows.size > 0,
    };
}

networkEvents.on('activitiesChanged', invalidateActivityWindows);
networkEvents.on('disconnected', invalidateActivityWindows);

module.exports = {
    refreshActivityWindows,
    getActivityWindows,
    getAutomationActivities,
    isAutomationActivityOpen,
    invalidateActivityWindows,
    getSellConditionContext,
};
