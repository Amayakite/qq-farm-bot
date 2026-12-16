import { randomUUID } from 'node:crypto';
import catalog from '../../activity-data/travel-2026122501.json';

const CARD_SERVICE = 'gamepb.cardbookpb.CardBookService';
const bookId = 1;
const tiers = catalog.collection_rewards.map(row => Number(row.target));
const cardById = new Map(catalog.cards.map(card => [String(card.id), card]));
const displayNamesTtlMs = 10 * 60 * 1000;

export interface TravelBook {
    counts: Map<string, number>;
    fresh: Set<string>;
    claimed: Set<number>;
    available: boolean;
}

export function travelUid(value: unknown): string {
    if (typeof value !== 'string' && !Number.isSafeInteger(value)) return '';
    const text = String(value).trim();
    return /^[1-9]\d{0,18}$/.test(text) && BigInt(text) <= 9223372036854775807n ? text : '';
}

/** 每个游戏账号在自己的 worker 内创建。昵称与领取回执均不跨账号共享。 */
export function createTravelCards(deps: any) {
    const { types, int64String: str, int64Number: num, itemDto, businessError, sendMsgAsync, serializeMutation } = deps;
    const names = new Map<string, string>();
    const claimed = new Set<number>();
    let fetchedAt = 0;

    function rememberFriends(rows: any[]) {
        for (const row of rows) {
            const uid = str(row.uid ?? row.gid);
            const name = String(row.nickname || row.remark || row.name || '').trim();
            if (uid && uid !== '0' && name) names.set(uid, name);
        }
    }

    function cardIdOf(input: unknown): string {
        const id = str(input);
        if (!cardById.has(id)) throw businessError('TRAVEL_INPUT_INVALID', '请选择川蜀纪行中的明信片');
        return id;
    }

    // 读请求允许空回包。写操作只提交一次，不能因可选的奖励明细解码失败而重发。
    async function rpc(method: string, input: object = {}, requestName = method, write = false): Promise<any> {
        const type = types[`CardBook${requestName}Request`];
        const reply = types[`CardBook${method}Reply`];
        if (!type || !reply) throw businessError('TRAVEL_PROTO_MISSING', '卡册协议暂不可用');
        const payload = input instanceof Buffer ? input : Buffer.from(type.encode(type.fromObject(input)).finish());
        const { body, meta } = await sendMsgAsync(CARD_SERVICE, method, payload);
        const code = Number(meta?.error_code ?? 0);
        if (code) {
            const detail = String(meta?.error_message || '');
            throw businessError('TRAVEL_REJECTED', detail || `卡册请求未完成（${code}）`);
        }
        try {
            return reply.decode(body || new Uint8Array());
        } catch (error) {
            if (write) return { incomplete: true };
            throw error;
        }
    }

    /** 新回包是 1 起的档位，旧回包也可能直接给门槛。出现大于档位数的门槛时按旧格式读取整组。 */
    function rememberAlbum(album: any) {
        if (!album || (Number(album.book) && Number(album.book) !== bookId)) return;
        const values = (album.claimed || []).map(Number);
        const legacy = values.some((v: number) => v > tiers.length && tiers.includes(v));
        for (const value of values) {
            const target = legacy ? value : tiers[value - 1];
            if (tiers.includes(target)) claimed.add(target);
        }
    }

    function emptyBook(): TravelBook {
        return { counts: new Map(), fresh: new Set(), claimed: new Set(claimed), available: false };
    }

    async function readBook(): Promise<TravelBook> {
        // 第二个字段需显式写 0。只下发持有的卡，空回包也是有效的空卡册。
        const reply = await rpc('GetCardBook', Buffer.from([0x08, bookId, 0x10, 0]));
        for (const album of reply.albums || []) rememberAlbum(album);
        const state = emptyBook();
        state.available = true;
        for (const row of reply.cards || []) {
            const id = str(row.card_id);
            if (!cardById.has(id)) continue;
            state.counts.set(id, num(row.count));
            if (num(row.field_3) === 1) state.fresh.add(id);
        }
        return state;
    }

    async function getBookProgress() {
        const book = await readBook();
        const owned = [...book.counts.values()].filter(count => count > 0).length;
        return {
            owned,
            claimed: [...book.claimed],
            claimable: tiers.filter(target => owned >= target && !book.claimed.has(target)),
        };
    }

    async function claimBookProgressReward(_account: unknown, input: unknown) {
        const target = Number(input);
        const tier = tiers.indexOf(target) + 1;
        if (!tier || (typeof input !== 'number' && typeof input !== 'string'))
            throw businessError('TRAVEL_INPUT_INVALID', '请选择有效的图鉴奖励档位');
        return serializeMutation(async () => {
            const done = () => ({ ok: true, alreadyClaimed: true, target, tier, claimed: [...claimed], items: [] });
            if (claimed.has(target)) return done();
            let reply: any;
            try {
                // 5 种是第 1 档，服务端要求显式写入首字段 0。
                reply = await rpc('ClaimBookProgressReward', Buffer.from([0x08, 0, 0x10, tier]), 'ClaimBookProgressReward', true);
            } catch (error: any) {
                // 网络繁忙（1000032）不能当成已领取，否则本次会话一直隐藏可领奖励。
                const reason = String(error?.errorMessage || error?.message || '');
                if (!/已领取|已领过|already (?:been )?claimed/i.test(reason) || /未领取|尚未领取|1000032|繁忙/.test(reason)) throw error;
                claimed.add(target);
                return done();
            }
            rememberAlbum(reply.album);
            const items = (reply.items || []).map(itemDto);
            if (items.length) claimed.add(target);
            if (!claimed.has(target)) {
                // 空回执无法判断时只读一次卡册。确认之前不伪造已领记录。
                await readBook().catch(() => undefined);
            }
            return { ok: true, alreadyClaimed: false, target, tier, claimed: [...claimed], items, unconfirmed: !claimed.has(target) };
        });
    }

    async function getTravelCardHolders(input: unknown) {
        const cardId = cardIdOf(input);
        const reply = await rpc('GetFriendCardCounts', { card_id: cardId });
        const rows = (reply.counts || []).map((row: any) => ({
            uid: str(row.uid), count: num(row.count),
            tradeable: Object.hasOwn(row, 'valid') ? num(row.valid) === 1 : undefined,
        })).filter((row: any) => travelUid(row.uid));
        if (typeof deps.getFriendList === 'function' && Date.now() - fetchedAt >= displayNamesTtlMs
            && rows.some((row: any) => !names.has(row.uid))) {
            fetchedAt = Date.now();
            try {
                const friends = await deps.getFriendList(false, 'low');
                rememberFriends(friends?.game_friends || friends?.gameFriends || []);
            } catch { /* 昵称缺失时用好友尾号，保留本次持卡查询结果。 */ }
        }
        return rows.map((row: any) => ({ ...row, name: names.get(row.uid) || '' }));
    }

    async function getTravelCardInbox() {
        const reply = await rpc('GetCardInbox');
        const rows = (reply.messages || []).map((row: any) => ({
            message: String(row.message || ''), kind: num(row.kind), uid: str(row.uid),
            cardId: str(row.card_id), createdAt: num(row.created_at), nickname: String(row.nickname || ''),
        })).filter((row: any) => row.message && cardById.has(row.cardId) && (row.kind === 1 || row.kind === 2));
        rememberFriends(rows);
        return rows;
    }

    // 赠卡会转移物品。确认时重读当前账号的数量，避免两个页面基于同一张多余的卡各赠送一次。
    async function requireSpare(cardId: string) {
        if (((await readBook()).counts.get(cardId) || 0) < 2)
            throw businessError('TRAVEL_NO_SPARE', '这张明信片已没有多余副本，请刷新卡册');
    }

    function order(method: 'GiftCard' | 'RequestCard') {
        return async (_account: unknown, input: unknown, id: unknown) => {
            const uid = travelUid(input);
            if (!uid) throw businessError('TRAVEL_INPUT_INVALID', '请重新选择好友');
            const cardId = cardIdOf(id);
            return serializeMutation(async () => {
                if (method === 'GiftCard') await requireSpare(cardId);
                const reply = await rpc(method, { request: randomUUID(), uid, card_id: cardId }, 'CardOrder', true);
                return {
                    ok: true, uid, cardId, name: cardById.get(cardId)?.name,
                    giftsLeft: method === 'GiftCard' ? num(reply.gifts_left) : undefined,
                    askLeft: method === 'RequestCard' ? num(reply.ask_left) : undefined,
                    unconfirmed: !!reply.incomplete,
                };
            });
        };
    }

    function messageAction(method: 'ClaimCardGift' | 'AgreeCardRequest' | 'RejectCardRequest') {
        return async (_account: unknown, input: unknown) => {
            if (typeof input !== 'string' || !input.trim() || input.length > 256 || /[\x00-\x1f]/.test(input))
                throw businessError('TRAVEL_INPUT_INVALID', '请刷新收件箱后重新选择消息');
            return serializeMutation(async () => {
                if (method === 'AgreeCardRequest') {
                    const row = (await getTravelCardInbox()).find((r: any) => r.message === input && r.kind === 2);
                    if (!row) throw businessError('TRAVEL_REQUEST_EXPIRED', '这条求卡消息已失效');
                    await requireSpare(row.cardId);
                }
                const reply = await rpc(method, { message: input }, method, true);
                const rewards = (reply.rewards || []).map(itemDto);
                const cardId = str(reply.card?.card_id);
                return {
                    ok: true, cardId, name: cardById.get(cardId)?.name || '', rewards,
                    fragments: rewards.some((item: any) => String(item.id) === String(catalog.card_chip.id)),
                    unconfirmed: !!reply.incomplete,
                };
            });
        };
    }

    async function markTravelCardsRead(_account: unknown, input: unknown) {
        if (!Array.isArray(input) || !input.length || input.length > cardById.size)
            throw businessError('TRAVEL_INPUT_INVALID', '请选择需要标记已读的明信片');
        const ids = [...new Set(input.map(cardIdOf))];
        return serializeMutation(async () => {
            await rpc('ClearNewCards', { card_ids: ids }, 'ClearNewCards', true);
            return { ok: true, ids };
        });
    }

    return {
        readBook, emptyBook, rememberFriends,
        methods: {
            getBookProgress, claimBookProgressReward, getTravelCardHolders, getTravelCardInbox,
            giftTravelCard: order('GiftCard'), requestTravelCard: order('RequestCard'),
            claimTravelCardGift: messageAction('ClaimCardGift'), agreeTravelCardRequest: messageAction('AgreeCardRequest'),
            declineTravelCardRequest: messageAction('RejectCardRequest'), markTravelCardsRead,
        },
    };
}
