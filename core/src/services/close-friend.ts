export {};

// Loaded only inside the owning account's worker, under the automation lock.
const { sendMsgAsync } = require('../utils/network');
const { types } = require('../utils/proto');
const { toNum } = require('../utils/utils');

async function rpc(method: string, data: Record<string, unknown>) {
    const request = types[method + 'Request'];
    const body = request.encode(request.fromObject(data)).finish();
    const reply = await sendMsgAsync('gamepb.closefriendpb.CloseFriendService', method, body);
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

module.exports = { fetchInteractions, fetchWeeklyIntimacy, claimCloseFriendReward };
