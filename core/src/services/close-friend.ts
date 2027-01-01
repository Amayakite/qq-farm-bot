export {};

// Loaded only inside the owning account's worker, under the automation lock.
const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { toNum } = require('../utils/utils');

async function rpc(method: string, data: Record<string, unknown>) {
    const request = types[method + 'Request'];
    const body = request.encode(request.fromObject(data)).finish();
    const reply = await sendMsgAsync('gamepb.closefriendpb.CloseFriendService', method, body,
        method === 'ClaimCloseFriendReward' ? { expectedErrorCodes: [1047103] } : {});
    return types[method + 'Reply'].decode(reply.body);
}

async function fetchInteractions() {
    const reply = await rpc('GetCloseFriendInteractions', {});
    return {
        interactions: (reply.interactions || [])
            .filter((row: any) => toNum(row.event_type) === 1 && row.friend?.relation)
            .map((row: any) => ({
                gid: String(row.friend.gid), name: String(row.friend.name || ''),
                eventType: 1, createdAt: toNum(row.created_at),
                relationLevel: toNum(row.friend.relation.relation_level) || 1,
            })),
    };
}

async function fetchWeeklyIntimacy(gid: string, itemId: string) {
    const reply = await rpc('CheckIntimacyWeeklyLimit', { gid, item_id: itemId });
    return { remaining: toNum(reply.remaining) };
}

async function claimCloseFriendReward(gid: string, level: number) {
    return rpc('ClaimCloseFriendReward', { gid, claimed_level: level - 1, target_level: level });
}

// One worker per account. Deduplicate concurrent UI and scheduler reads.
let friends = new Map<number, any>();
let refreshedAt = 0;
let reading: Promise<Map<number, any>> | null = null;
function getCachedCloseFriendMap() { return friends; }
async function ensureCloseFriendViewMap(force = false) {
    if (!force && Date.now() - refreshedAt < 60_000) return friends;
    if (reading) return reading;
    reading = rpc('GetCloseFriends', {}).then(reply => {
        const next = new Map<number, any>();
        for (const row of reply.friends || []) {
            const gid = Number(toNum(row.gid));
            if (!Number.isSafeInteger(gid) || gid <= 0) continue;
            const relationLevel = Number(toNum(row.relation_level));
            const privilegeSetting = {
                disableHelpHarvest: !!row.privilege_setting?.disable_help_harvest,
                disableHelpPlant: !!row.privilege_setting?.disable_help_plant,
            };
            next.set(gid, { gid, name: row.name, relationLevel, relationType: toNum(row.relation_type),
                remark: row.remark, privilegeSetting,
                canHelpHarvest: relationLevel >= 4 && !privilegeSetting.disableHelpHarvest,
                canHelpPlant: relationLevel >= 4 && !privilegeSetting.disableHelpPlant });
        }
        refreshedAt = Date.now();
        friends = next;
        return next;
    }).finally(() => { reading = null; });
    return reading;
}

async function fetchHelpableCloseFriends() {
    const result = new Map<number, any>();
    for (const [gid, friend] of await ensureCloseFriendViewMap()) {
        if (friend.canHelpHarvest || friend.canHelpPlant)
            result.set(gid, { gid, name: friend.name, level: friend.relationLevel,
                harvest: friend.canHelpHarvest, plant: friend.canHelpPlant });
    }
    return result;
}

module.exports = { fetchHelpableCloseFriends, getCachedCloseFriendMap, ensureCloseFriendViewMap, fetchInteractions, fetchWeeklyIntimacy, claimCloseFriendReward };
