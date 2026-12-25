import type { ActivityWindow } from '../../config/sell-conditions';

const { toTimeSec } = require('../../utils/utils');

// 同组的多个操作共用一个入口。时间为北京时间，右端点不含，实际开放以本账号回包为准。
export const plumBrew = {
    key: 'qingmei', name: '琼酿换万金', groupId: '2026121700', daily: '2026121701', brew: '2026121702',
    beginTime: 1797573600, endTime: 1798214400,
    seed: 20017, fruit: 40017, grantId: 5, quantity: 24, currency: 1005, source: 32, scene: 216,
} as const;

export const inviteGifts = {
    key: 'invite-gifts', name: '邀友兑好礼', groupId: '2026121600', progress: '2026121601',
    items: '2026121602', physical: '2026121603', coupon: 1050,
    beginTime: 1797523200, endTime: 1797782400,
} as const;

export const seasonalGroups = [
    // 仅在账号回包包含该组或子活动时展示，不推测截止时间。
    { key: 'winterwish', name: '雪乡围炉', groupId: '2026122200', beginTime: 0, endTime: 0,
        children: ['2026122201', '2026122202', '2026122204', '2026122205'] as string[] },
    { ...plumBrew, children: [plumBrew.daily, plumBrew.brew] as string[] },
    { ...inviteGifts, children: [inviteGifts.progress, inviteGifts.items, inviteGifts.physical] as string[] },
] as const;

type Period = { beginTime: number; endTime: number };

export function periodFor(header: any, fallback: Period): Period {
    return {
        beginTime: toTimeSec(header?.begin_time || header?.beginTime) || fallback.beginTime,
        endTime: toTimeSec(header?.end_time || header?.endTime) || fallback.endTime,
    };
}

export function inPeriod(period: Period, now: number) {
    return now >= period.beginTime && now < period.endTime;
}

export function childOf(group: any, id: string) {
    return (group?.children || []).find((child: any) => String(child?.activity?.activity_id) === id);
}

export async function readGroup(deps: any, groupId: string) {
    const body = deps.types.GetGroupRequest.encode({ group_id: groupId }).finish();
    const reply = await deps.sendMsgAsync('gamepb.activitypb.ActivityService', 'GetGroup', body);
    const { group } = deps.types.GetGroupReply.decode(reply.body);
    const id = Number(group?.activity?.activity_id);
    if (!group) throw deps.businessError('EMPTY_GROUP', '暂时未收到活动详情，请刷新');
    if (id && String(id) !== groupId) throw deps.businessError('ACTIVITY_CHANGED', '活动信息已更新，请刷新');
    return group;
}

// 部分账号只返回组时间。静态周期只能保护物品，不能单独给背包解锁出售权限。
export function protectSeasonalItems(windows: ReadonlyMap<string, ActivityWindow>, now: number) {
    const result = new Map(windows);
    for (const spec of seasonalGroups) {
        const parent = windows.get(spec.groupId);
        const period = periodFor(parent, spec);
        for (const id of spec.children) {
            const row = windows.get(id);
            if (row?.beginTime && row.endTime) continue;
            const actual = periodFor(row, period);
            if (inPeriod(actual, now)) result.set(id, { id, ...actual });
        }
    }
    return result;
}
