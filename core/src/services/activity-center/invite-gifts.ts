import { activityRules } from './rules';
import { childOf, inPeriod, inviteGifts as event, periodFor, readGroup } from './seasonal';

const { toTimeSec } = require('../../utils/utils');

export function createInviteGiftsService(deps: any) {
    const { types, sendMsgAsync, getServerTimeSec, itemDto, getBag, getBagItems, positiveDecimal,
        int64String: str, int64Number: num, bytesToText, businessError, serializeMutation } = deps;
    const fail = (message: string) => businessError('INVITE_GIFTS', message);
    const uncertain = () => fail('兑换结果暂未确认，请先在游戏内核对券余额和奖励，勿重复兑换');

    async function readCoupons(): Promise<number> {
        const rows = getBagItems(await getBag({ fresh: true }));
        const now = getServerTimeSec();
        return rows.reduce((total: number, row: any) => {
            const expiry = toTimeSec(row.expire_time ?? row.expireTime);
            if (num(row.id) !== event.coupon || Number(row.locked) || (expiry && expiry <= now)) return total;
            return total + Math.max(0, num(row.count));
        }, 0);
    }

    async function getInviteGifts() {
        const group = await readGroup(deps, event.groupId);
        const progress = childOf(group, event.progress);
        const items = childOf(group, event.items);
        const physical = childOf(group, event.physical);
        if (!progress && !items && !physical) throw fail('当前账号暂未开放邀友兑好礼');
        const balance = await readCoupons().catch(() => null);
        const now = getServerTimeSec();
        const period = periodFor(group.activity, event);
        const active = inPeriod(period, now);
        const data = progress?.invite_gifts;
        const invited = data ? num(data.invited) : null;
        const tiers = (data?.tiers || []).map((tier: any) => ({
            id: str(tier.tier_id), threshold: num(tier.threshold), reward: itemDto(tier.reward),
        })).sort((a: any, b: any) => a.threshold - b.threshold);

        function goodsOf(child: any, isPhysical: boolean) {
            const open = active && inPeriod(periodFor(child?.activity, period), now);
            const goods = isPhysical ? child?.invite_physical_shop?.goods : child?.catalog?.goods;
            return [...(goods || [])].sort((a, b) => num(a.sort_order) - num(b.sort_order)).map(row => {
                const goodsId = str(row.goods_id);
                const reward = itemDto(isPhysical ? { item_id: row.item_id, count: 1 } : row.item);
                const currency = num(isPhysical ? row.cost_item_id : row.cost?.item_id);
                const cost = num(isPhysical ? row.cost_count : row.cost?.count);
                const unlock = toTimeSec(row.unlock_time);
                const stocks = (row.stocks || []).map((slot: any) => ({
                    time: toTimeSec(slot.time), stock: Math.max(0, num(slot.stock)),
                })).sort((a: any, b: any) => a.time - b.time);
                const current = stocks.filter((slot: any) => slot.time <= now).at(-1);
                const next = stocks.find((slot: any) => slot.time > now);
                const stock = isPhysical ? current?.stock ?? 0 : null;
                let reason = '';
                if (!open) reason = '不在兑换时间内';
                else if (unlock > now) reason = '尚未开放';
                else if (row.owned) reason = '已兑换';
                else if (!isPhysical && Object.hasOwn(row, 'status') && num(row.status) <= 0) reason = '暂不可兑';
                else if (currency !== event.coupon || cost <= 0 || num(row.goods_id) <= 0 || (!isPhysical && !(Number(reward.id) > 0 && Number(reward.count) > 0))) reason = '请到游戏内查看';
                else if (stock === 0) reason = '本档暂无库存';
                else if (balance === null) reason = '余额未同步';
                else if (balance < cost) reason = '兑换券不足';
                return {
                    goodsId, name: bytesToText(row.name) || reward.name || '奖励 ' + goodsId,
                    reward, cost, stock, unlock, nextTime: next?.time || 0, reason,
                };
            });
        }
        return {
            ...period, now, active, invited, tiers,
            coupon: itemDto({ item_id: event.coupon, count: balance ?? 0 }), balance,
            items: goodsOf(items, false), physical: goodsOf(physical, true),
            rules: (activityRules(progress?.activity?.extra) || activityRules(group.activity?.extra))?.paragraphs || [],
        };
    }

    // 仅手动、每次一份，动作和固定券种由服务端决定。不给客户端转发任意活动指令的能力。
    function exchangeInviteGift(kind: string, id: unknown, expected: any) {
        return serializeMutation(async () => {
            if (kind !== 'items' && kind !== 'physical') throw fail('请选择兑换区');
            const goodsId = positiveDecimal(id, 'INVALID_GOODS_ID', 'goodsId');
            const state = await getInviteGifts();
            const goods = state[kind].find(entry => entry.goodsId === goodsId);
            if (!goods || goods.reason) throw fail(goods?.reason || '商品已下架，请刷新');
            if (expected?.balance !== state.balance) throw fail('兑换券余额已变化，请刷新后重新确认');
            if (expected?.cost !== goods.cost || expected?.itemId !== goods.reward.id
                || expected?.count !== goods.reward.count || expected?.name !== goods.name) throw fail('兑换内容已变化，请刷新后重新确认');
            const activityId = event[kind];
            const body = types.ExchangeShopRequest.encode({
                activity_id: activityId, operate_type: 1, exchange_shop_operate: { goods_id: goodsId, count: 1 },
            }).finish();
            const response = await sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', body);
            const reply = types.InviteExchangeReply.decode(response.body);
            if ((num(reply.activity_id) && str(reply.activity_id) !== activityId)
                || (num(reply.operate_type) && num(reply.operate_type) !== 1)) throw uncertain();
            const awards = reply.rewards?.length ? reply.rewards : reply.shop_buy?.awards || [];
            const rewards = awards.filter((row: any) => num(row.id) && num(row.count) > 0).map(itemDto);
            // 无明细时仅回读验证，不因回执缺字段再发一次兑换。
            if (!rewards.length) {
                const after = await readCoupons().catch(() => null);
                if (after === null || after !== state.balance - goods.cost) throw uncertain();
            }
            return { rewards, message: kind === 'physical' ? '已兑换，请在游戏内核对领取及寄送信息' : '已兑换 ' + goods.name };
        });
    }

    return { getInviteGifts, exchangeInviteGift };
}
