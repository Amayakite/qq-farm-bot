export {};

const { rpc, inScene } = require('./transport');
const { quantity, itemDto, signature, error } = require('./model');
const reservations = require('./operation-state');
let cached: any = null;
const dateKey = () => require('./daily-share').getState().dateKey;

// 牧场商城的免费罐头换过编号（2001 → 2013）。只使用本次查询得到的零价、每日限购福利。
function describe(good: any) {
    const limit = good?.purchase_limit;
    const goodsId = quantity(good?.goods_id);
    const limitCount = quantity(limit?.limit_count);
    const boughtCount = quantity(limit?.bought_count);
    if (!/^[1-9]\d*$/.test(goodsId) || good?.is_free !== true || !good.price || quantity(good.price.count) !== '0'
        || good.ad_only || good.share?.share_only || limit?.limit_type !== 1
        || !/^[1-9]\d*$/.test(limitCount) || !/^\d+$/.test(boughtCount)) return null;

    // 领完的商品可能不再下发奖励，仍可根据已购数量认出。缺失奖励时绝不发送领取。
    const claimed = BigInt(boughtCount) >= BigInt(limitCount);
    const items = Array.isArray(good.reward_items) ? good.reward_items : [];
    const valid = items.length > 0 && items.every((item: any) => Number(item?.id) > 0 && /^[1-9]\d*$/.test(quantity(item.count)));
    if (!claimed && !valid) return null;
    return {
        goodsId, limitCount, boughtCount, claimed, available: !claimed && good.is_available === true && !good.is_owned,
        rewards: valid ? items.map(itemDto) : [],
    };
}

async function read(goodsId?: string): Promise<any> {
    const reply = await rpc('canShop', { slot_type: 6, is_manual_open: true, global_scene_id: 2 });
    const goods = Array.isArray(reply?.goods_list) ? reply.goods_list : [];
    const gifts = goods.map(describe).filter((gift: any) => gift && (!goodsId || gift.goodsId === goodsId));
    const gift = gifts.find((g: any) => g.available) || gifts.find((g: any) => !g.claimed) || gifts[0];
    cached = {
        dateKey: dateKey(), hasGift: !!gift, claimed: false, available: false, rewards: [], ...gift,
        reason: !gift ? 'no_gift' : gift.claimed ? 'already_claimed' : gift.available ? 'available' : 'unavailable',
    };
    return cached;
}

async function confirm(reply: any, state: any): Promise<string> {
    const unknown = () => error('RANCH_RESULT_UNKNOWN', '每日福利领取回包未能确认，请刷新核对，勿重复提交');
    const id = quantity(reply?.goods_id);
    const rewards = Array.isArray(reply?.reward_items) ? reply.reward_items : [];
    const limit = reply?.purchase_limit;
    const expected = String(BigInt(state.boughtCount) + 1n);
    if ((id !== '0' && id !== state.goodsId) || (rewards.length && signature(rewards) !== signature(state.rewards))
        || (limit?.limit_type && limit.limit_type !== 1) || reply?.share_free) throw unknown();

    // 部分回执省略限购计数。只读回查同日同一商品，不能因为缺字段重放购买。
    if (reply?.success && id === state.goodsId && rewards.length && limit?.limit_type === 1
        && quantity(limit.bought_count) === expected) return expected;
    const current = await read(state.goodsId).catch(() => null);
    if (current?.dateKey !== state.dateKey || current.limitCount !== state.limitCount
        || current.boughtCount !== expected || (current.rewards.length && signature(current.rewards) !== signature(state.rewards))) throw unknown();
    return expected;
}

async function claim(): Promise<any> {
    return inScene(() => reservations.forCurrentAccount().withLock(async () => {
        const state = await read();
        if (!state.available) return { skipped: true, claimed: state.claimed, reason: state.reason, rewards: [] };
        return reservations.forCurrentAccount().spend({ target: `ranch:dailyBenefit:${state.dateKey}`, label: '领取牧场每日福利', costs: [], balances: [] }, async () => {
            const reply = await rpc('buyCan', { goods_id: state.goodsId, count: 1 }, true);
            const boughtCount = await confirm(reply, state);
            const claimed = boughtCount === state.limitCount;
            cached = { ...state, boughtCount, claimed, available: !claimed, reason: claimed ? 'already_claimed' : 'available' };
            return { skipped: false, claimed, rewards: state.rewards };
        });
    }));
}

function getCachedState(): any {
    return cached?.dateKey === dateKey() ? cached : null;
}

module.exports = { read, claim, getCachedState };
