import { automationBudget, overBudget } from './automation-budget';

const { getServerTimeSec } = require('../utils/utils');

export function isFirework(itemId: unknown): boolean {
    return Number(itemId) === 6001 || Number(itemId) === 6002;
}

export function fireworkEnabled(auto: any, itemId: unknown): boolean {
    return isFirework(itemId) && auto?.[`close_friend_auto_firework_${itemId}`] === true
        && auto.close_friend_auto_firework_daily > 0;
}

function limits(auto: any, gid: string, itemId: string) {
    return [
        { key: 'fireworks', limit: BigInt(auto.close_friend_auto_firework_daily), amount: 1n },
        { key: `firework:${gid}:${itemId}`, limit: 1n, amount: 1n, until: getServerTimeSec() + 3600 },
    ];
}

export function canPlaceFirework(gid: string, itemId: string, stock = Infinity): boolean {
    const { getAutomation, getFriendBlacklist } = require('../models/store');
    const auto = getAutomation();
    if (!auto.close_friend_auto_enabled || !fireworkEnabled(auto, itemId)
        || stock <= auto.close_friend_auto_firework_reserve || !auto.close_friend_auto_gids.includes(gid)
        || getFriendBlacklist(process.env.FARM_ACCOUNT_ID).includes(Number(gid))
        || require('./friend/visit-strategy').inFriendQuietHours()) return false;
    const budget = automationBudget();
    return limits(auto, gid, itemId).every(row => budget.remaining(row) >= 1n);
}

// 仅由账号 worker 在进入目标农场、复核库存后调用。请求断线或结果不明时仍保留额度，避免重复投放。
export function reserveFirework(gid: string, itemId: string, stock: number) {
    if (!canPlaceFirework(gid, itemId, stock)) throw overBudget();
    return automationBudget().reserve(limits(require('../models/store').getAutomation(), gid, itemId));
}

export function usableFireworkStack(stack: any, nowSec: number): boolean {
    const expiry = Number(stack.expire_time ?? stack.expireTime ?? 0);
    const sec = expiry >= 100_000_000_000 ? expiry / 1000 : expiry;
    return !stack.locked && !stack.is_locked && Number(stack.count) > 0 && /^[1-9]\d*$/.test(String(stack.uid))
        && (sec === 0 || sec > nowSec);
}

export function fireworkConfirmed(reply: any, id: number, uid: string): boolean {
    const used = reply?.used_items;
    const item = used?.[0];
    return used?.length === 1 && Number(item?.id) === id && Number(item.count) === 1
        && (String(item.uid || 0) === '0' || String(item.uid) === uid);
}
