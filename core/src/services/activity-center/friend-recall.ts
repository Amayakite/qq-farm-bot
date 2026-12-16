import { activityRules } from './rules';

/** 故友重逢。每个账号的 worker 单独创建实例，无全局名单或领取状态。 */
const { toTimeSec } = require('../../utils/utils');
const SERVICE = 'gamepb.activitypb.ActivityService';
const OPERATIONS = {
    recallable: [17, 'friend_recall_get_recallable_list'],
    recalled: [18, 'friend_recall_get_recalled_list'],
    claimRecallReward: [19, 'friend_recall_claim_recall_reward'],
    claimReturnGift: [20, 'friend_recall_claim_return_gift'],
} as const;
type Action = keyof typeof OPERATIONS;
type RewardAction = 'claimRecallReward' | 'claimReturnGift';

function count(value: unknown): number {
    const n = Number(value);
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

export function createFriendRecallService(deps: any) {
    const { types, sendMsgAsync, getServerTimeSec, itemDto, businessError, serializeMutation } = deps;
    const uncertain = () => businessError('FR_UNCONFIRMED', '领取结果暂未确认，请刷新核对');
    const items = (rows: any[] = []) => rows.filter(row => count(row.id) && count(row.count)).map(itemDto);
    const reads = new Map<string, Promise<any>>();

    async function readState(expectedId?: string, activities?: any[]) {
        if (!activities) {
            const req = types.ActivityListRequest.encode({ game_scene_id: 1 }).finish();
            const { body } = await sendMsgAsync(SERVICE, 'List', req);
            activities = types.ActivityListReply.decode(body).activities;
        }
        const now = getServerTimeSec();
        const candidates = [];
        for (const group of activities || []) {
            for (const entry of [group, ...(group?.children || [])]) {
                const head = entry?.activity;
                const data = entry?.friend_recall;
                if (!head || !count(head.activity_id) || (!data && String(head.activity_id) !== '2026111801')) continue;
                const start = toTimeSec(head.begin_time) || toTimeSec(group.activity?.begin_time);
                const end = toTimeSec(head.end_time) || toTimeSec(group.activity?.end_time);
                const status = count(head.field_20) || count(group.activity?.field_20);
                const active = (!status || status === 1 || status === 3)
                    && (!start || start <= now) && (!end || now < end);
                candidates.push({ head, data, start, end, active, extra: head.extra?.length ? head.extra : group.activity?.extra });
            }
        }
        const state = candidates.filter(row => !expectedId || String(row.head.activity_id) === expectedId)
            .sort((a, b) => Number(b.active) - Number(a.active) || b.start - a.start)[0];
        if (!state) throw businessError('FR_UNAVAILABLE', '当前账号没有开放的故友重逢活动');
        const { head, data, start, end, active, extra } = state;
        function reward(n: any, rows: any[]) {
            const pending = items(rows);
            const amount = count(n);
            return { amount, items: pending, canClaim: active && (amount > 0 || pending.length > 0) };
        }
        return {
            activityId: String(head.activity_id), hasDetails: !!data, active, start, end, now, rules: activityRules(extra)?.paragraphs || [],
            invited: count(data?.daily_invite_count), inviteLimit: count(data?.daily_invite_limit),
            total: count(data?.total_recall_success), maxTotal: count(data?.max_recall_total),
            isReturner: !!data?.is_returner, buffUntil: toTimeSec(data?.return_buff_expire_time),
            buffPercent: count(data?.return_buff_value_bp) / 100,
            recall: reward(data?.recall_reward_pending_count, data?.recall_reward_pending),
            gift: reward(data?.return_gift_pending_count, data?.return_gift_pending),
        };
    }

    async function operation(id: string, key: Action) {
        const [cmd, field] = OPERATIONS[key];
        const input = types.FriendRecallOperateRequest.encode({ id, cmd, [field]: {} }).finish();
        const { body, meta } = await sendMsgAsync(SERVICE, 'Operate', input);
        if (Number(meta?.error_code || 0)) throw uncertain();
        const reply = types.FriendRecallOperateReply.decode(body);
        // 部分回执省略默认值。只接受对应的业务字段，显式冲突的活动和指令始终拒绝。
        if ((Number(reply.id) && String(reply.id) !== id) || (Number(reply.cmd) && Number(reply.cmd) !== cmd) || !reply[field]) {
            throw uncertain();
        }
        return reply[field];
    }

    async function list(id: string, key: 'recallable' | 'recalled') {
        try {
            const reply = await operation(id, key);
            return (reply.list || []).filter((row: any) => row.player).map((row: any) => ({
                name: row.player.nick || '农场好友', level: count(row.player.level),
                days: count(row.offline_days), time: toTimeSec(row.recall_time),
            }));
        } catch {
            // 名单限流不影响本人的奖励，也不将读取失败当作空名单。
            return null;
        }
    }

    async function snapshot(id: string) {
        const state = await readState(id);
        if (!state.active) return { ...state, recallable: [], recalled: [] };
        const recallable = await list(state.activityId, 'recallable');
        const recalled = await list(state.activityId, 'recalled');
        return { ...state, recallable, recalled };
    }

    function getFriendRecallActivity(activityId?: string) {
        const id = String(activityId || '');
        if (!reads.has(id)) reads.set(id, snapshot(id).finally(() => reads.delete(id)));
        return reads.get(id);
    }

    async function claim(action: RewardAction, before: Awaited<ReturnType<typeof readState>>) {
        const kind = action === 'claimRecallReward' ? 'recall' : 'gift';
        if (!before.active || !before[kind].canClaim) throw businessError('FR_EMPTY', '当前没有可领取的奖励');
        const reply = await operation(before.activityId, action);
        const rewards = items(reply.awards);
        // 写入只发一次。空奖励回包须经回读确认，避免把展示失败误报为领取失败。
        if (rewards.length) return { rewards, after: null };
        const after = await readState(before.activityId).catch(() => null);
        if (!after?.hasDetails || !after.active || (after[kind].canClaim && after[kind].amount >= before[kind].amount)) throw uncertain();
        return { rewards, after };
    }

    function operateFriendRecallActivity(action: string, activityId: string) {
        return serializeMutation(async () => {
            if (action !== 'claimRecallReward' && action !== 'claimReturnGift') {
                throw businessError('FR_ACTION', '不支持的故友重逢操作');
            }
            if (!/^[1-9]\d{0,18}$/.test(String(activityId))) throw businessError('FR_ID', '请刷新活动后重试');
            if (reads.size) await Promise.allSettled(reads.values());
            const before = await readState(String(activityId));
            const { rewards } = await claim(action, before);
            return { rewards };
        });
    }

    // 只从账号 worker 的定时任务进入。全程不读好友名单，不发送邀请。
    function runFriendRecallAutomation(canRun: () => boolean) {
        return serializeMutation(async () => {
            const claimed: RewardAction[] = [];
            if (reads.size) await Promise.allSettled(reads.values());
            if (canRun() !== true) return claimed;
            const activities = await deps.getAutomationActivities?.('friend-recall');
            let state;
            try {
                state = await readState(undefined, activities);
            } catch (error: any) {
                if (error?.code === 'FR_UNAVAILABLE') return claimed;
                throw error;
            }
            for (const action of ['claimRecallReward', 'claimReturnGift'] as const) {
                if (!state.hasDetails || !state.active || (state.end && getServerTimeSec() >= state.end)) break;
                const kind = action === 'claimRecallReward' ? 'recall' : 'gift';
                if (!state[kind].canClaim) continue;
                if (canRun() !== true) break;
                // 组仍开放时，子活动可能已结算；按本期实际操作 ID 再核对一次时间表。
                if (deps.isAutomationActivityOpen?.('friend-recall', state.activityId) === false) break;
                const { after } = await claim(action, state);
                claimed.push(action);
                if (after) state = after;
            }
            return claimed;
        });
    }
    return { getFriendRecallActivity, operateFriendRecallActivity, runFriendRecallAutomation };
}
