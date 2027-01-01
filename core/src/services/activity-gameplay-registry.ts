import type { ActivityWindow } from '../config/sell-conditions';
import { inPeriod, periodFor, seasonalGroups } from './activity-center/seasonal';
import { gameEventRows } from './activity-center/game-events';
import { withDirectoryDetails } from './activity-center/rules';

const { toTimeSec } = require('../utils/utils');

const TRAVEL_PASS = {
    id: '2026122501', groupId: '2026122500', name: '川蜀纪行',
    beginTime: 1796954400, endTime: 1799510399,
};

// 独立页面按登记的 ID 识别。只有回包含专属业务字段时，才把新 ID 作为同玩法的复刻。
// 时间单位为秒。仅有明确活动期的条目允许在时间表暂缺时补入口。
const standalone = {
    chuanshu: { ...TRAVEL_PASS, dataField: '' },
    'friend-recall': { id: '2026111801', groupId: '2026111800', name: '故友重逢', dataField: 'friend_recall' },
};

type StandaloneKey = keyof typeof standalone | typeof seasonalGroups[number]['key'];
type DirectoryWindow = ActivityWindow & { gameplayKey?: StandaloneKey; instanceId?: string };
type ActivityDetailTarget = StandaloneKey | 'travel' | 'constellation' | 'shop' | 'solar' | 'qixi' | 'qingmei' | 'charity' | 'weather' | 'pet' | 'wish' | 'happy' | 'milk' | 'muge' | 'yishuhuanfu';

interface ActivityGameplayContext {
    season?: any;
    shop?: any;
    solarTerms?: any;
    constellation?: any;
    qixi?: any;
    qingMei?: any;
    charity?: any;
    weather?: any;
    yishuHuanfu?: any;
    windows?: DirectoryWindow[];
}

interface ActivityGameplayAdapter {
    gameplayKey: string;
    detailTarget: ActivityDetailTarget;
    priority: number;
    activityIds: (context: ActivityGameplayContext) => unknown[];
}

interface ActivityGameplayBinding {
    gameplayKey: string;
    detailTarget: ActivityDetailTarget;
    priority: number;
}

const GAMEPLAY_ADAPTERS: readonly ActivityGameplayAdapter[] = [
    ...Object.entries(standalone).map(([key, entry]) => ({
        gameplayKey: key, detailTarget: key as StandaloneKey, priority: 1,
        activityIds: (context: ActivityGameplayContext) => [
            entry.groupId, entry.id,
            ...(context.windows || []).filter(row => row.gameplayKey === key).map(row => row.id),
        ],
    })),
    {
        gameplayKey: 'yishuhuanfu', detailTarget: 'yishuhuanfu', priority: 90,
        activityIds: context => ['2026111707', '2026111708', '2026111709', context.yishuHuanfu?.groupId, context.yishuHuanfu?.activityId],
    },
    { gameplayKey: 'muge', detailTarget: 'muge', priority: 1, activityIds: () => ['2026111700', '2026111702', '2026111703', '2026111704', '2026111705'] },
    { gameplayKey: 'wish', detailTarget: 'wish', priority: 1, activityIds: () => ['2026092400', '2026092401'] },
    { gameplayKey: 'happy', detailTarget: 'happy', priority: 2, activityIds: () => ['2026092500', '2026092501', '2026110104'] },
    { gameplayKey: 'milk', detailTarget: 'milk', priority: 1, activityIds: () => ['2026110100', '2026110101', '2026110102', '2026110103'] },
    {
        gameplayKey: 'pet',
        detailTarget: 'pet',
        priority: 5,
        activityIds: () => ['2026090100', '2026090101', '2026090102', '2026090103'],
    },
    {
        gameplayKey: 'stellar',
        detailTarget: 'travel',
        priority: 10,
        activityIds: context => [
            '2026072700',
            '2026072701',
            context.season?.pass?.activityId,
        ],
    },
    {
        gameplayKey: 'stellar',
        detailTarget: 'constellation',
        priority: 20,
        activityIds: context => [context.constellation?.activityId],
    },
    {
        gameplayKey: 'stellar',
        detailTarget: 'shop',
        priority: 30,
        activityIds: context => [context.shop?.activityId],
    },
    {
        gameplayKey: 'stellar',
        detailTarget: 'solar',
        priority: 40,
        activityIds: context => [
            context.solarTerms?.currentConfig?.activityId,
            ...(Array.isArray(context.solarTerms?.configs)
                ? context.solarTerms.configs.map((config: any) => config?.activityId)
                : []),
        ],
    },
    {
        gameplayKey: 'qixi',
        detailTarget: 'qixi',
        priority: 50,
        activityIds: context => [
            '2026081800',
            '2026081801',
            '2026081802',
            context.qixi?.groupId,
            context.qixi?.bridgeActivityId,
            context.qixi?.giftActivityId,
        ],
    },
    ...seasonalGroups.map(spec => ({
        gameplayKey: spec.key, detailTarget: spec.key, priority: 60,
        activityIds: () => [spec.groupId, ...spec.children],
    })),
    {
        gameplayKey: 'charity',
        detailTarget: 'charity',
        priority: 70,
        activityIds: context => [
            '2026090900',
            '2026090901',
            context.charity?.groupId,
            context.charity?.activityId,
        ],
    },
    {
        gameplayKey: 'weather',
        detailTarget: 'weather',
        priority: 80,
        activityIds: context => [
            '2026070300',
            '2026070301',
            '2026070302',
            '2026070303',
            '2026070304',
            '2026070305',
            context.weather?.groupId,
            context.weather?.shop?.activityId,
            context.weather?.mutation?.activityId,
            context.weather?.collector?.activityId,
            context.weather?.research?.activityId,
            context.weather?.catalogActivityId,
            context.weather?.taskActivityId,
            context.weather?.researchActivityId,
        ],
    },
];

function normalizeActivityId(value: unknown): string {
    if (value == null) return '';
    const id = String(value).trim();
    return /^[1-9]\d*$/.test(id) ? id : '';
}

/** 只提取目录所需的公开元数据，不把名单、领取状态或奖励放进目录缓存。 */
function directoryWindowsFromList(
    windows: ReadonlyMap<string, ActivityWindow>,
    activities: any[],
    nowSec: number,
): DirectoryWindow[] {
    const rows = new Map<string, DirectoryWindow>(windows);
    const entries = Object.entries(standalone);
    for (const group of Array.isArray(activities) ? activities : []) {
        const children = Array.isArray(group?.children) ? group.children : [];
        for (const item of [group, ...children]) {
            const header = item?.activity;
            const id = normalizeActivityId(header?.activity_id);
            if (!id) continue;
            const match = entries.find(([, spec]) => id === spec.id || (spec.dataField && item[spec.dataField]));
            if (!match) continue;
            const [key, spec] = match;
            const groupId = normalizeActivityId(header.group_id)
                || (item !== group ? normalizeActivityId(group.activity?.activity_id) : '');
            const parent = rows.get(groupId);
            const current = rows.get(id);
            const instanceId = id;
            const gameplayKey = key as StandaloneKey;
            const name = current?.name || String(header.name || '').trim() || parent?.name || spec.name;
            rows.set(id, {
                id, name, gameplayKey, instanceId,
                beginTime: toTimeSec(header.begin_time) || current?.beginTime || parent?.beginTime || toTimeSec(group.activity?.begin_time) || 0,
                endTime: toTimeSec(header.end_time) || current?.endTime || parent?.endTime || toTimeSec(group.activity?.end_time) || 0,
            });
            // 活动组仅用作壳。多子活动共用的组不得被某一个子玩法占用。
            if (parent && id !== groupId && (groupId === spec.groupId || (children.length === 1 && !parent.instanceId))) {
                rows.set(groupId, { ...parent, name, gameplayKey, instanceId });
            }
        }
        // 有些活动只出现在场景活动列表，公共时间表没有这一组。取有名称和时间的实际条目，
        // 不复制业务数据；已有组或子活动入口时不重复展示。
        const members = [group, ...children];
        if (members.some(item => rows.has(normalizeActivityId(item?.activity?.activity_id)))) continue;
        for (const item of members) {
            const header = item?.activity;
            const id = normalizeActivityId(header?.activity_id);
            const name = String(header?.name || '').trim();
            if (!id || !name || name.length > 100 || /[<>{}]/.test(name)) continue;
            const beginTime = toTimeSec(header.begin_time);
            const endTime = toTimeSec(header.end_time);
            if ((!beginTime && !endTime) || (endTime && endTime <= beginTime)) continue;
            rows.set(id, { id, name, beginTime, endTime, instanceId: id });
            if (item === group) break;
        }
    }
    for (const [key, spec] of entries) {
        const existing = rows.get(spec.id);
        const parent = rows.get(spec.groupId);
        if (existing) {
            const binding = { instanceId: spec.id, gameplayKey: key as StandaloneKey };
            rows.set(spec.id, {
                ...binding, id: spec.id, name: existing.name || parent?.name || spec.name,
                beginTime: existing.beginTime || parent?.beginTime || 0,
                endTime: existing.endTime || parent?.endTime || 0,
            });
            if (parent && !parent.instanceId) rows.set(spec.groupId, { ...parent, ...binding });
        }
        if (parent && !existing && !parent.gameplayKey) {
            rows.set(spec.groupId, { ...parent, name: parent.name || spec.name, gameplayKey: key as StandaloneKey });
        }
        if (!existing && !parent && 'beginTime' in spec && nowSec >= spec.beginTime && nowSec < spec.endTime && windows.size > 0) {
            const { id, name, beginTime, endTime } = spec;
            rows.set(id, { id, name, beginTime, endTime, instanceId: id, gameplayKey: key as StandaloneKey });
        }
    }
    for (const spec of seasonalGroups) {
        const ids = [spec.groupId, ...spec.children];
        const group = activities?.find(item => String(item?.activity?.activity_id) === spec.groupId);
        const parent = rows.get(spec.groupId);
        const present = ids.filter(id => rows.has(id));
        if (!present.length && !group && (!windows.size || !inPeriod(spec, nowSec))) continue;
        const period = periodFor(group?.activity, periodFor(parent, spec));
        // 不同子活动可能有各自的名称、领取和兑换截止时间，保留子项时间供操作时复核。
        for (const id of present.length ? present : [spec.groupId]) {
            const row = rows.get(id);
            rows.set(id, {
                id, ...periodFor(row, period), name: spec.name, gameplayKey: spec.key, instanceId: spec.groupId,
            });
        }
    }
    return gameEventRows(withDirectoryDetails([...rows.values()], activities), activities, nowSec);
}

function buildActivityGameplayBindings(context: ActivityGameplayContext): ReadonlyMap<string, readonly ActivityGameplayBinding[]> {
    const result = new Map<string, ActivityGameplayBinding[]>();
    for (const adapter of GAMEPLAY_ADAPTERS) {
        for (const rawId of adapter.activityIds(context)) {
            const activityId = normalizeActivityId(rawId);
            if (!activityId) continue;
            const bindings = result.get(activityId) || [];
            if (!bindings.some(binding => binding.gameplayKey === adapter.gameplayKey && binding.detailTarget === adapter.detailTarget)) {
                bindings.push({
                    gameplayKey: adapter.gameplayKey,
                    detailTarget: adapter.detailTarget,
                    priority: adapter.priority,
                });
                bindings.sort((left, right) => left.priority - right.priority);
            }
            result.set(activityId, bindings);
        }
    }
    return result;
}

function resolveActivityGameplays(
    activityIds: unknown[],
    bindings: ReadonlyMap<string, readonly ActivityGameplayBinding[]>,
) {
    const matches = activityIds
        .flatMap((rawId) => bindings.get(normalizeActivityId(rawId)) || [])
        .filter((binding, index, entries) => entries.findIndex(entry => (
            entry.gameplayKey === binding.gameplayKey && entry.detailTarget === binding.detailTarget
        )) === index)
        .sort((left, right) => left.priority - right.priority);
    const gameplayKeys = Array.from(new Set(matches.map(binding => binding.gameplayKey)));
    return {
        gameplayKey: gameplayKeys[0] || null,
        gameplayKeys,
        detailTarget: matches[0]?.detailTarget || null,
        gameplayTargets: matches.map(binding => binding.detailTarget),
    };
}

module.exports = {
    TRAVEL_PASS,
    directoryWindowsFromList,
    buildActivityGameplayBindings,
    resolveActivityGameplays,
};
