import catalog from '../../activity-data/travel-2026122501.json';
import { createTravelCards, travelUid, type TravelBook } from './travel-cards';
const { logWarn, toTimeSec } = require('../../utils/utils');

export {};

/**
 * 川蜀纪行 · 宠物旅行（活动 2026122501 / 组 2026122500，type 23）。
 *
 * 同游在出发时带上伙伴和邀请码。令牌、回包原文均不写日志。
 */

const { TRAVEL_PASS } = require('../activity-gameplay-registry');
const { id: ACTIVITY_ID, groupId: ACTIVITY_GROUP_ID, beginTime: ACTIVITY_BEGIN, endTime: ACTIVITY_END } = TRAVEL_PASS;
const TRAVEL_SERVICE = 'gamepb.travelpb.TravelService';
const DOG_SERVICE = 'gamepb.dogpb.DogService';
/** 明信片卡册（赠送/索要额度、好友持卡、碎片解锁），见 cardbookpb.proto */
const CARD_BOOK_SERVICE = 'gamepb.cardbookpb.CardBookService';

/** 狗与食物的默认选择：配置表里 speed 最高的狗、level 1 的第一种食物。 */
const DEFAULT_DOG_ID = '90031';
const DEFAULT_FOOD_ID = '8010011';
const DEFAULT_TOY_ID = '70110003';

/**
 * 好友状态位（ListSentInvites 的 entry.field 5）。
 *
 * 2026-12-11 实测：1=可邀请 / 3=好友旅行中 / 4=疲劳中 / 6=已同行。
 * 其中 4 是 16:10 那份「疲劳中.har」里抓到的：同一个好友
 * 在前一次调用里还是 1，收回宠物后变成 4，界面按钮同步变成灰色「疲劳中」，
 * 其余字段（f14/f19/f25/f26）完全没变，所以 4 就是疲劳状态而不是别的语义。
 *
 * 客户端没有「状态码 → 文案」的静态配置表（TravelBase 只有 invite_minutes=60 与
 * explore_reduce_cap=2000，TravelCity/TravelDog 等表里也没有 friend state 枚举），
 * 文案是客户端硬编码的，这里按实测值同样硬编码。
 */
const FRIEND_STATE = {
    INVITABLE: 1,   // 可邀请
    TRAVELING: 3,   // 好友自己在旅行中，按钮置灰并显示已旅行时长
    FATIGUED: 4,    // 好友的宠物疲劳中，暂不可邀请
    COMPANION: 6,   // 已经结伴同行，不能重复邀请
};

/** 出发后 60 分钟内可邀请同游：配置 TravelBase.invite_minutes=60，界面从 59:48 开始倒数。 */
const INVITE_WINDOW_SEC = 3600;

// 两份邀请列表共享一次退避预算，不让网关繁忙时的累计等待超过页面请求超时。
const INVITES_RETRY_DELAYS = [0, 800, 1600, 3200];

const cardById: Map<string, any> = new Map((catalog.cards || []).map((card: any) => [String(card.id), card]));
const cityById: Map<string, any> = new Map((catalog.cities || []).map((city: any) => [String(city.city_id), city]));
const foodById: Map<string, any> = new Map((catalog.foods || []).map((food: any) => [String(food.food_id), food]));
const toyById: Map<string, any> = new Map((catalog.toys || []).map((toy: any) => [String(toy.toy_id), toy]));
const dogById: Map<string, any> = new Map((catalog.dogs || []).map((dog: any) => [String(dog.dog_id), dog]));
const skillById: Map<string, any> = new Map((catalog.skills || []).map((skill: any) => [String(skill.skill_id), skill]));
const levelRows: any[] = (catalog.levels || []).slice().sort((a: any, b: any) => Number(a.level) - Number(b.level));
/** 解锁一张明信片要的碎片数集合：界面上显示「每张 10~60 个」用 */
const fragmentCosts: number[] = (catalog.cards || [])
    .map((card: any) => Number(card.cost) || 0)
    .filter((cost: number) => cost > 0);

/** 卡片归属城市：同一张卡可能被多个城市共用，这里只取第一个，用于展示。 */
const cardCityName: Map<string, string> = new Map();
for (const city of catalog.cities || []) {
    for (const cardId of city.card_list || []) {
        const key = String(cardId);
        if (!cardCityName.has(key)) cardCityName.set(key, String(city.name || ''));
    }
}
const allCardIds: string[] = [];
for (const city of catalog.cities || []) {
    for (const cardId of city.card_list || []) allCardIds.push(String(cardId));
}
const uniqueCardIds: string[] = [...new Set(allCardIds)];

function createTravelService(deps: any) {
    const {
        types, sendMsgAsync, getBag, getBagItems, getServerTimeSec,
        int64String: str, int64Number: num, itemDto, businessError,
        serializeMutation,
    } = deps;

    const cards = createTravelCards(deps);
    let lastInviteWarningAt = 0;
    let pendingInvites: Promise<any> | null = null;

    const fail = (message: string, code = 'TRAVEL_UNAVAILABLE') => {
        throw businessError(code, message);
    };

    /**
     * 已领过的结算单标识（进程内缓存）。
     * 逐帧对照 5 份抓包：领完 ClaimSettle 的回包带 field_1=0x65、status 1→0；
     * 但运行日志（2026-12-11 17:54~18:50）显示服务端过一段时间仍会下发同一份结算单、
     * 却不带 0x65，此时再发 ClaimSettle 回 code=1049013「没有可领取的结算」。
     * 只靠回包标记判定会一直误判成「待领」，自动出游被「先结算再出发」永久卡住，
     * 所以额外记下结算单的稳定标识（城市 + 归家时刻），标记丢失也不再重复领。
     */
    const claimedSettleKeys = new Set<string>();
    function settleKey(data: any): string {
        const cities = Array.isArray(data?.settle?.cities) ? data.settle.cities : [];
        if (cities.length)
            return cities.map((row: any) => `${str(row?.city_id)}:${str(row?.end_time)}:${num(row?.field_3)}`).join('|');
        // 部分回包只有 field 5 的待结算数据。同一城市可能多次到访，用出发时间区分。
        const begin = num(data?.trip?.begin_time) || num(data?.trip?.field_3);
        if (!begin) return '';
        return `pending:${begin}:${unpackVarints(data?.pending?.cities).join(',')}`;
    }

    function unpackVarints(bytes: Uint8Array | undefined): number[] {
        const result: number[] = [];
        let value = 0;
        let shift = 0;
        for (const byte of bytes || []) {
            value += (byte & 0x7f) * 2 ** shift;
            if (byte & 0x80) {
                shift += 7;
                if (shift > 28) break;
                continue;
            }
            result.push(value);
            value = shift = 0;
        }
        return result;
    }

    function markSettleClaimed(data: any) {
        const key = settleKey(data);
        if (key) claimedSettleKeys.add(key);
        if (claimedSettleKeys.size > 64) claimedSettleKeys.delete(claimedSettleKeys.values().next().value);
    }
    /** 读到「已领」特征（0x65 标记或 status=0）就记住这份结算单。 */
    function noteSettleState(data: any) {
        const settle = data?.settle;
        const flag = settle?.field_1;
        const claimedFlag = flag != null && Number(flag.length || 0) > 0;
        if (claimedFlag || num(data?.status) <= 0) markSettleClaimed(data);
    }

    /** uid 在协议里是「bytes 里塞 varint」，不是 int64 字段，见 SendInviteRequest 注释。 */
    function encodeUidVarint(value: any): Buffer {
        let rest = BigInt(String(value));
        if (rest <= 0n) fail('好友 uid 无效', 'TRAVEL_INPUT_INVALID');
        const bytes: number[] = [];
        while (rest >= 128n) {
            bytes.push(Number(rest & 0x7fn) | 0x80);
            rest >>= 7n;
        }
        bytes.push(Number(rest));
        return Buffer.from(bytes);
    }

    /**
     * tolerantDecode：网关 error_code=0 就说明服务端已受理并落账；此时回包解不开
     * 只是本地 schema 与服务端实际回包不一致，不能再抛错当成「购买失败」。
     * 解法是返回一个哨兵，由调用方决定怎么展示；解码细节只留一条告警便于后续对协议。
     */
    /**
     * 老版 protobufjs（游戏客户端内置）遇到未知字段长度越界时直接跳过，
     * 本项目用的 protobufjs 8 的 Reader.skip 会抛 index out of range。
     * BuyGoods 线上回包实测固定 2 字节 `42 0a`：field 8/wire 2 声明 10 字节却没有
     * payload，游戏端按空回包处理。这里手工按 proto 字段表解析，取到越界前的
     * 全部合法字段，行为与游戏客户端一致。
     */
    function tolerantDecodeReply(type: any, raw: Buffer): any {
        const fields: Record<string, any> = type?.fields || {};
        const byId: Record<string, any> = type?.fieldsById || {};
        const out: Record<string, any> = {};
        for (const def of Object.values(fields)) if (def.repeated) out[def.name] = [];
        function varint(pos: number): { value: bigint; next: number } {
            let value = 0n, shift = 0n, p = pos;
            while (p < raw.length && shift < 70n) {
                const byte = raw[p++];
                value |= BigInt(byte & 0x7f) << shift;
                if ((byte & 0x80) === 0) return { value, next: p };
                shift += 7n;
            }
            throw new Error('malformed varint');
        }
        let pos = 0;
        while (pos < raw.length) {
            const tag = varint(pos);
            pos = tag.next;
            const field = Number(tag.value >> 3n);
            const wire = Number(tag.value & 7n);
            const def = byId[String(field)];
            if (wire === 0) {
                const value = varint(pos);
                pos = value.next;
                if (def && !def.resolvedType && def.type !== 'string' && def.type !== 'bytes')
                    out[def.name] = Number(value.value);
                continue;
            }
            if (wire === 5) { pos += 4; if (pos > raw.length) break; continue; }
            if (wire === 1) { pos += 8; if (pos > raw.length) break; continue; }
            if (wire !== 2) break;
            const size = varint(pos);
            pos = size.next;
            const end = pos + Number(size.value);
            if (end > raw.length) break; // 老版 protobufjs 行为：越界即终止，已读字段保留
            const payload = raw.subarray(pos, end);
            pos = end;
            if (!def) continue;
            if (def.resolvedType) {
                const nested = def.resolvedType.decode(payload);
                if (def.repeated) out[def.name].push(nested);
                else out[def.name] = nested;
            } else if (def.type === 'string') {
                out[def.name] = payload.toString('utf8');
            } else if (def.type === 'bytes') {
                out[def.name] = payload;
            }
        }
        return out;
    }

    async function rpc(method: string, typeName: string, replyName: string, input: any = {}, tolerantDecode = false, suppressBusyWarn = false): Promise<any> {
        const type = types[typeName];
        if (!type) fail(`协议类型缺失: ${typeName}`, 'TRAVEL_PROTO_MISSING');
        const request = type.encode(type.fromObject(input)).finish();
        // 1000032 是网关限流，readInvites 会自己退避重试；让网关别把每次尝试都打成 warn，
        // 否则界面明明正常，日志却满屏「网络繁忙」。最终仍失败时由 readInvites 汇总一条。
        const options = suppressBusyWarn ? { expectedErrorCodes: [1000032] } : undefined;
        const { body, meta } = await sendMsgAsync(TRAVEL_SERVICE, method, Buffer.from(request), options);
        const errorCode = Number(meta?.error_code ?? 0);
        if (errorCode !== 0) {
            const detail = String(meta?.error_message || '');
            fail(`${method} 被服务端拒绝（code=${errorCode}${detail ? ` ${detail}` : ''}）`, 'TRAVEL_REJECTED');
        }
        const replyType = types[replyName];
        if (!replyType) fail(`协议类型缺失: ${replyName}`, 'TRAVEL_PROTO_MISSING');
        try {
            return replyType.decode(body);
        } catch (error: any) {
            if (!tolerantDecode) throw error;
            const raw = Buffer.isBuffer(body) ? body : Buffer.from(body || []);
            let decoded: any;
            try {
                decoded = tolerantDecodeReply(replyType, raw);
            } catch {
                decoded = { __decodeFailed: true };
            }
            logWarn('活动', `${method} 回包含未知字段/越界，按宽松解析返回：len=${raw.length} fields=${Object.keys(decoded).length} ${error?.message || error}`, {
                module: 'activity', event: '宠物旅行回包解码', result: 'tolerated', method,
            });
            return decoded;
        }
    }

    function plainReply(reply: any): any {
        return reply && reply.data ? reply.data : reply;
    }

    /** 读一次背包：明信片、文创藏品、卡牌碎片都要用，避免同一个接口打三次。 */
    async function readBagItems(strict = false): Promise<any[]> {
        try {
            const bag = await getBag({ fresh: strict });
            const items = getBagItems(bag);
            if (strict && !Array.isArray(items)) fail('背包状态未确认');
            return items || [];
        } catch (error) {
            if (strict) throw error;
            return [];
        }
    }

    /** 背包里的卡片集合：明信片没有单独的已收录接口，用背包数量判定。 */
    function ownedCardIds(items: any[]): Set<string> {
        return new Set(items
            .filter((item: any) => cardById.has(str(item?.id)))
            .map((item: any) => str(item.id)));
    }

    /** 背包里每个道具的持有数量（id → count）。 */
    function countById(items: any[]): Map<string, number> {
        const map = new Map<string, number>();
        for (const item of items) {
            const id = str(item?.id);
            if (!id || id === '0') continue;
            map.set(id, (map.get(id) || 0) + (num(item?.count) || 0));
        }
        return map;
    }

    /**
     * 旅行状态可能省略空闲犬。复用同一份看护查询，只认已激活标记和当前守护位，
     * 不将图鉴条目、可激活的道具卡或购买状态当作已获得。
     */
    async function readDogInfo(strict: boolean) {
        try {
            const type = types.GetDogInfoRequest;
            if (!type) fail('无法获取看护状态');
            const request = type.encode(type.fromObject({})).finish();
            const { body, meta } = await sendMsgAsync(DOG_SERVICE, 'GetDogInfo', Buffer.from(request));
            if (Number(meta?.error_code ?? 0) !== 0) fail('无法获取看护状态');
            const reply = types.GetDogInfoReply.decode(body);
            const id = str(reply?.current_dog_id);
            const guardDogId = id === '0' ? '' : id;
            const owned = new Set<string>();
            if (guardDogId) owned.add(guardDogId);
            for (const row of reply.dogs || []) {
                if (num(row.owned) === 1) owned.add(str(row.id));
            }
            return { guardDogId, owned };
        } catch (error) {
            if (strict) throw error;
            return null;
        }
    }

    /**
     * 明信片每日赠送 / 索要次数（CardBookService.GetDailyQuota，空请求）。
     *
     * 2026-12-11「明信片索要和解锁2.har」实测回包 `{1:3, 2:1}`，与卡册界面
     * 「今日还可赠送 3 · 索要 1」完全一致 → 1=赠送剩余、2=索要剩余。
     * 卡册服务不可用时返回 null，不阻塞旅行主流程。
     */
    async function readCardQuota() {
        try {
            const type = types.CardBookGetDailyQuotaRequest;
            if (!type) return null;
            const request = type.encode(type.fromObject({})).finish();
            const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'GetDailyQuota', Buffer.from(request));
            if (Number(meta?.error_code ?? 0) !== 0) return null;
            const reply = types.CardBookGetDailyQuotaReply.decode(body);
            return {
                giveLeft: num(reply?.give_left) || 0,
                askLeft: num(reply?.ask_left) || 0,
            };
        } catch {
            return null;
        }
    }

    /**
     * 游历日记（TravelService.GetDiaries）。
     *
     * 回包 field 1 是 repeated TravelDiary，2026-12-11「xin1.har」317B 实测一条：
     *   state=1（已查看）、created_at、content 富文本、city/dog_name、
     *   rewards 是本次全部奖励、date_text/weather、companion_name。
     * 没日记时服务端回 0 字节，这里按空列表处理。
     *
     * content 里只有 <b> 和 <color=#rrggbb> 两种标签，服务端拆成段落给前端，
     * 避免把服务端字符串直接当 HTML 塞进 v-html。
     */
    function parseDiaryRichText(raw: string) {
        const segments: Array<{ text: string, color: string, bold: boolean }> = [];
        let bold = false;
        let color = '';
        const re = /<(\/?)(b|color)(?:=#([0-9a-fA-F]{6}))?>/g;
        let last = 0;
        let match: RegExpExecArray | null;
        while ((match = re.exec(raw))) {
            const text = raw.slice(last, match.index);
            if (text) segments.push({ text, color, bold });
            last = re.lastIndex;
            const closing = match[1] === '/';
            if (match[2] === 'b') bold = !closing;
            else color = closing ? '' : `#${match[3] || ''}`;
        }
        const tail = raw.slice(last);
        if (tail) segments.push({ text: tail, color, bold });
        return segments;
    }

    async function readDiaries() {
        try {
            const reply = await rpc('GetDiaries', 'TravelGetDiariesRequest', 'TravelGetDiariesReply', { field_1: 0 });
            const rows: any[] = Array.isArray(reply?.diaries) ? reply.diaries : [];
            return rows
                .map((row: any) => {
                    const raw = String(row.content || '');
                    const segments = parseDiaryRichText(raw);
                    const rewards = (row.rewards || [])
                        .map((item: any) => itemDto(item))
                        .filter((item: any) => item.id && item.id !== '0');
                    return {
                        state: num(row.state) || 0,
                        createdAt: Number(str(row.created_at) || 0),
                        segments,
                        /** 去掉标签的纯文本：列表标题用（界面显示「我和【好友示例】的比熊犬…」） */
                        text: segments.map(segment => segment.text).join('').trim(),
                        city: String(row.city_name || row.city || ''),
                        cityId: str(row.field_16 || row.field_8),
                        dogName: String(row.dog_name || ''),
                        dogId: str(row.dog_id),
                        rewards,
                        dateText: String(row.date_text || ''),
                        weather: String(row.weather || ''),
                        companionName: String(row.companion_name || ''),
                        /** 有同游好友时界面打「同游」标签 */
                        together: !!String(row.companion_name || '').trim(),
                    };
                })
                .filter((row: any) => row.createdAt > 0)
                .sort((a: any, b: any) => b.createdAt - a.createdAt);
        } catch {
            return [];
        }
    }

    function cardDto(cardId: string, owned: Set<string>, count = 0, fresh = false) {
        const id = String(cardId);
        const card = cardById.get(id);
        return {
            id,
            name: String(card?.name || id),
            /** 游戏内那句文案（Card.desc，如「戏台变脸，我忍不住轻汪一声」） */
            desc: String(card?.desc || ''),
            rarity: Number(card?.rarity) || 0,
            rarityColor: String(card?.rarity_color || ''),
            /** 界面显示的星数（Card.star_level），与 ItemInfo.rarity 不是一回事 */
            star: Number(card?.star) || Number(card?.rarity) || 1,
            /** 解锁消耗的卡牌碎片数（Card.unlock_fragment_cost：10 / 20 / 60） */
            cost: Number(card?.cost) || 0,
            canExchange: card?.canExchange !== false,
            city: cardCityName.get(id) || '',
            owned: owned.has(id), count, fresh,
            // 卡图来自 extraRes 的 petTravelCards/img_petTravelCard_<n>（n = ItemInfo type37 下标），
            // 前端按 /activity-assets/chuanshu/petTravelCards/<image>.png 取图。
            image: String(card?.image || ''),
        };
    }

    /**
     * 游历结算是否待领（截图的「游历结算 → 领取」弹窗）。
     *
     * 逐帧对照 6 份抓包：TravelData.field 6 的结算单里 cities(field 2) 非空、
     * 且 field_1 没有 0x65 已领标记 = 待领；领完 ClaimSettle 回包带 field_1=0x65、
     * status 1→0，旅行途中该字段是空 message。
     *
     * 两道兜底（缺一会把已领结算反复判成待领，见运行日志 1049013）：
     *   - status=0 表示这一程已结算完，不能再领；
     *   - 已领过的结算单标识（claimedSettleKeys）不再判待领，服务端丢标记也稳。
     */
    /**
     * 是否还有行程在路上。
     * TravelData 没有单独的「旅行中」布尔：狗状态 state=2 是权威判据，
     * trip 的出发/结束时刻做兜底（回包里时间缺失时只看狗状态）。
     */
    function journeyInProgress(data: any): boolean {
        const trip = data?.trip || {};
        const states = Array.isArray(trip.dog_states) ? trip.dog_states : [];
        if (states.some((slot: any) => num(slot.state) === 2)) return true;
        const begin = Number(str(trip.begin_time) || 0) || Number(str(trip.field_3) || 0);
        const end = Number(str(trip.end_time) || 0) || Number(str(trip.field_4) || 0);
        if (begin <= 0 || end <= 0) return false;
        // 刚出发的几秒内 end_time 可能还没填，回包里 begin==end（实网 PlaceItem 回包就是这样），
        // 这种情况必须算「在路上」，否则会被判成待结算、页面反而挡住下一次出发。
        if (end <= begin) return true;
        return end > getServerTimeSec();
    }

    function settleIsPending(data: any): boolean {
        const settle = data?.settle;
        const flag = settle?.field_1;
        const flagLen = flag == null ? 0 : Number(flag.length || 0);
        // 0x65 = 服务端下发的「已领」硬标记
        if (flagLen > 0) return false;
        // 行程序号 <= 0 = 这一程已结算完（领取成功后服务端把 status 归 0）
        if (num(data?.status) <= 0) return false;
        // 还在路上时 status 同样 >0，这时不能领结算
        if (journeyInProgress(data)) return false;
        // 无结算单的旧回包仍可通过行程时间与序号判断。
        return !claimedSettleKeys.has(settleKey(data));
    }

    function tripDto(data: any) {
        const trip = data?.trip || {};
        const placement = data?.placement || {};
        // field 2 = 每只狗的状态（0 空闲 / 2 旅行中），field 1 = 已解锁的狗
        const states = trip.dog_states || [];
        const traveling = states.find((slot: any) => num(slot.state) === 2);
        const owned = (trip.owned_dogs || []).map((slot: any) => str(slot.dog_id)).filter(Boolean);
        // str(undefined) 是 '0'（真值），不能直接 ||，这里统一过滤掉占位 0
        const pickDog = (value: any) => {
            const text = str(value);
            return text === '0' ? '' : text;
        };
        const dogId = pickDog(traveling?.dog_id) || pickDog(owned[owned.length - 1]) || DEFAULT_DOG_ID;
        const status = num(data?.status) || 0;
        // PlaceItem 回包只给 field 3/4（出发时刻），权威的 5/6（begin/end）要等下一条 GetTravelInfo。
        // 注意 int64String(缺失) 是字符串 '0'，不能用 || 做回退。
        const timeOf = (primary: any, fallback: any): number => {
            const main = Number(str(primary) || 0);
            return main > 0 ? main : Number(str(fallback) || 0);
        };
        const beginTime = timeOf(trip.begin_time, trip.field_3);
        const endTime = timeOf(trip.end_time, trip.field_4);
        const now = getServerTimeSec();
        const remainingSec = endTime > 0 ? Math.max(0, endTime - now) : 0;
        return {
            status,
            /** 归家后「游历结算」待领（ClaimSettle），前端与自动化都用这个判据 */
            settlePending: settleIsPending(data),
            starterKnown: data?.field_10 != null,
            starterPending: num(data?.field_10?.pending) === 1,
            pendingRewards: (data?.pending?.rewards || []).reduce((count: number, group: any) =>
                count + (group.parts || []).filter((part: any) => part.item).length, 0),
            dogId,
            dogName: dogName(dogId),
            beginTime,
            endTime,
            remainingSec,
            travelMinutes: beginTime > 0 && endTime > beginTime ? Math.round((endTime - beginTime) / 60) : 0,
            inviteCode: String(data?.invite_code || ''),
            food: placement.food ? itemDto(placement.food) : null,
            toy: placement.toy ? itemDto(placement.toy) : null,
            remaining: (data?.remaining || []).map(itemDto),
        };
    }

    /**
     * 宠物犬显示名。
     *
     * 以前给的是「宠物犬 90002（速度 100）」，界面上一眼看不出是哪只狗在旅行；
     * 配置表 TravelPetDog 里有 name（田园犬/牧羊犬/斑点狗/柯基/护主犬/比熊犬），
     * 直接用真实名字，速度换算成百分比后由前端在卡片上显示「旅行加快 +X%」。
     */
    function dogName(dogId: string) {
        const dog = dogById.get(String(dogId));
        const name = String(dog?.name || '').trim();
        if (name)
            return name;
        return dog ? `宠物犬 ${dogId}` : `宠物犬 ${dogId}`;
    }

    function foodDto(food: any, data: any, bag: Map<string, number>) {
        const id = str(food.food_id);
        const entry = (data?.foods || []).find((row: any) => str(row.food_id) === id);
        const remaining = (data?.remaining || []).find((row: any) => str(row.id) === id);
        // 行囊只会有部分食物。缺项时复用本轮背包，明确的 0 不能用旧库存覆盖。
        const owned = remaining ? num(remaining.count) : bag.get(id) || 0;
        const rawShop = food.shop || null;
        // TravelFoodEntry.field 8 = {field_1:4, field_2:旅行等级档位}，实测 1/6/11/16/21；
        // field 14 = {title:"最低等级", value:"30"}（value 是字符串），field 3 = 10000/20 交替，即标价。
        const tier = entry?.tier || {};
        const condition = entry?.condition || {};
        // 标价 / 货币 / goods_id 以 Goods.json（MCGoods.shop_id=3）为准；
        // 协议里的 entry_id 恰好等于 Goods.id，抓包买 30001 用的就是它。
        const shop = rawShop ? {
            goodsId: str(rawShop.goods_id || entry?.entry_id || ''),
            price: Number(rawShop.price) || 0,
            currencyId: String(rawShop.currency_id || ''),
            currency: String(rawShop.currency || ''),
            cond: String(rawShop.cond || ''),
            itemCount: Number(rawShop.item_count) || 1,
            oneBuyCount: Number(rawShop.one_buy_count) || 99,
        } : null;
        const price = Number(shop?.price) || Number(str(entry?.field_3) || 0);
        return {
            ...itemDto({ id: food.food_id, count: owned }),
            name: String(food.name || ''),
            image: String(food.icon || ''),
            rarity: Number(food.rarity) || 0,
            rarityColor: String(food.rarity_color || ''),
            desc: String(food.desc || ''),
            level: Number(food.level) || 1,
            placeMax: Number(food.place_max) || 1,
            // 单份基础时长；出发时按份数线性叠加（实测 2 份宠物香肠 = 8 小时）
            travelMinutes: Number(food.food_traveltime_min) || 0,
            tag: String(food.food_tag || ''),
            effects: String(food.effects || ''),
            unlocked: entry ? num(entry.unlocked) === 1 : false,
            owned,
            /** 解锁所需旅行等级（服务端档位字段，取不到时用配置里的段位值） */
            unlockLevel: Number(str(tier.field_2) || 0) || Number(food.level) || 1,
            unlockTitle: String(condition.title || ''),
            unlockValue: String(condition.value || ''),
            /** 单份售价：0 表示不需购买（服务端标价 10000 金币 / 20 钻石） */
            price,
            currency: String(shop?.currency || ''),
            shop,
        };
    }

    /** 图鉴：把城市顺带当成「已发现」标记的来源，协议里没有显式的城市发现位。 */
    function collectionDto(book: TravelBook, owned: Set<string>, counts: Map<string, number>) {
        const cards = uniqueCardIds.map(id => cardDto(id, owned, book.counts.get(id) ?? counts.get(id) ?? 0, book.fresh.has(id)));
        const ownedCount = cards.filter(card => card.owned).length;
        const rewards = catalog.collection_rewards.map(row => ({
            target: row.target,
            item: itemDto({ id: row.item_id, count: row.count }),
            state: book.claimed.has(row.target) ? 'claimed' : ownedCount >= row.target ? 'claimable' : 'locked',
        }));
        return { total: cards.length, owned: ownedCount, cards, rewards };
    }

    function cityDto(city: any, owned: Set<string>, visited: Set<string>, visitCount: number) {
        const cards = (city.card_list || []).map((id: any) => cardDto(String(id), owned));
        const name = String(city.name || '');
        return {
            id: str(city.city_id),
            name,
            desc: String(city.desc || ''),
            hidden: !!city.is_lock_hide,
            /**
             * 地图点亮 = 去过这座城，或已经拿到该城的明信片。
             * 「去过」以游历日记里的 city_name 为准（2026-12-11 xin1.har 实测成都一条），
             * 只看明信片会让只出游没集卡的城一直显示成锁。
             */
            discovered: visited.has(name) || cards.some(card => card.owned),
            visits: visitCount,
            cards,
            image: String(city.icon || ''),
            position: city.city_pos || { x: 0, y: 0 },
        };
    }

    function inviteDto(row: any) {
        const friend = row?.friend || {};
        const uid = str(friend.uid);
        const state = num(row?.state) || 0;
        const beginTime = Number(str(row?.begin_time) || 0);
        const endTime = Number(str(row?.end_time) || 0);
        const now = getServerTimeSec();
        return {
            uid,
            nickname: String(friend.nickname || ''),
            avatar: String(friend.avatar || ''),
            level: num(friend.level) || 0,
            state,
            /**
             * 已向该好友发出邀请、对方还没处理（TravelInvite.field 2 = 1）。
             * 抓包实测：SendInvite 成功后该行新增 field 2=1 而 state 仍是 1，所以「待响应」只能看这个字段。
             */
            pending: num(row?.pending) === 1,
            beginTime,
            endTime,
            // 界面「旅行中 2时44分」显示的是已经过去的时长，不是剩余时间：
            // 实测两条好友分别为 now-begin 的 164/155 分钟，与截图 2时44分 / 2时35分完全一致。
            elapsedSec: state === FRIEND_STATE.TRAVELING && beginTime > 0 ? Math.max(0, now - beginTime) : 0,
            remainingSec: state === FRIEND_STATE.TRAVELING && endTime > 0 ? Math.max(0, endTime - now) : 0,
            invitedAt: Number(str(friend.invited_at) || 0),
            gifts: (friend.gifts || []).map(itemDto),
        };
    }

    /** 收到的邀请是扁平结构：没有 friend 子消息，也没有等级字段。 */
    function receivedDto(row: any): any {
        const now = getServerTimeSec();
        return {
            uid: str(row?.uid),
            nickname: String(row?.nickname || ''),
            avatar: String(row?.avatar || ''),
            level: 0,
            trip: num(row?.state),
            state: num(row?.field_8),
            durationSec: num(row?.duration_sec) || 0,
            durationMin: num(row?.duration_min) || 0,
            inviteCode: String(row?.invite_code || ''),
            beginTime: 0,
            endTime: 0,
            elapsedSec: num(row?.field_6),
            remainingSec: Math.max(0, num(row?.duration_sec) - num(row?.field_6)),
            invitedAt: now,
            gifts: [],
        };
    }

    async function readInfo() {
        const reply = await rpc('GetTravelInfo', 'TravelGetTravelInfoReply', 'TravelGetTravelInfoReply');
        const data = plainReply(reply);
        if (!data) fail('服务端未返回旅行状态');
        // 服务端给出「已领」特征时记下结算单，后续回包丢标记也不会再判待领。
        noteSettleState(data);
        return data;
    }

    function readInvites() {
        if (!pendingInvites) pendingInvites = listInvites().finally(() => { pendingInvites = null; });
        return pendingInvites;
    }

    async function listInvites() {
        let retries = 0;
        const delays = deps.invitesRetryDelays || INVITES_RETRY_DELAYS;
        const request = async (method: string, type: string) => {
            while (true) {
                try {
                    return await rpc(method, type, type, {}, false, true);
                } catch (error: any) {
                    if (!/1000032|网络繁忙|busy/i.test(String(error?.message || '')) && Number(error?.code) !== 1000032)
                        throw error;
                    if (++retries >= delays.length) throw error;
                    const delay = Number(delays[retries]);
                    if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
                }
            }
        };
        let degraded = false;
        let sentReply: any = null;
        let receivedReply: any = null;
        // 串行发：网关对同一账号的并发读取很敏感，两个列表一起发会互相挤掉。
        try { sentReply = await request('ListSentInvites', 'TravelListSentInvitesReply'); }
        catch { degraded = true; }
        try { receivedReply = await request('ListReceivedInvites', 'TravelListReceivedInvitesReply'); }
        catch { degraded = true; }
        // 注意两份回包结构不同：sent 是 {friend, state, begin, end}，received 是扁平字段。
        const sentList = (sentReply?.invites || []).map(inviteDto);
        const receivedList = (receivedReply?.invites || []).map(receivedDto);
        cards.rememberFriends([...sentList, ...receivedList]);
        // 可邀请的排前面，已同行次之，好友旅行中的垫底（与客户端列表顺序一致）
        const rank: Record<number, number> = {
            [FRIEND_STATE.INVITABLE]: 0,
            [FRIEND_STATE.COMPANION]: 1,
            [FRIEND_STATE.TRAVELING]: 2,
            [FRIEND_STATE.FATIGUED]: 3,
        };
        sentList.sort((a: any, b: any) => (rank[a.state] ?? 9) - (rank[b.state] ?? 9));
        // degraded=true 表示这次有列表没读到：前端据此保留上一次的名单，不把空当权威。
        if (degraded && Date.now() - lastInviteWarningAt >= 5 * 60 * 1000) {
            lastInviteWarningAt = Date.now();
            logWarn('活动', '同游邀请列表读取不完整，暂时保留此前名单', {
                module: 'activity', event: '宠物旅行邀请列表', result: 'degraded',
            });
        }
        return { sent: sentList, received: receivedList, degraded, sentFailed: !sentReply, receivedFailed: !receivedReply };
    }

    /** 面板分区刷新：trip 只读行程相关数据，memory 只读明信片/日记相关数据。 */
    async function buildTravelActivity(section: 'all' | 'trip' | 'memory' | 'automation' | 'status') {
        // 自动巡查只需行程状态。临近出发、换岗或补给时再读取看护与背包。
        const statusOnly = section === 'status';
        const needTrip = !statusOnly && section !== 'memory';
        const strict = section === 'automation';
        const needMemory = section === 'all' || section === 'memory';
        // 同一个会话内串行读取，给心跳和前台写操作留出调度机会。
        const data = await readInfo();
        const bagItems = statusOnly ? [] : await readBagItems(strict);
        const dogInfo = needTrip ? await readDogInfo(strict) : null;
        const invites = needTrip && !strict ? await readInvites() : { sent: [], received: [], degraded: false };
        const cardQuota = needMemory ? await readCardQuota() : null;
        const diaries = needMemory ? await readDiaries() : [];
        const book = needMemory ? await cards.readBook().catch(cards.emptyBook) : cards.emptyBook();
        const travelMap = needMemory ? await getTravelMap() : { ok: false, cities: [] };
        const inbox = needMemory ? await cards.methods.getTravelCardInbox().catch(() => null) : [];
        const owned = ownedCardIds(bagItems);
        for (const [id, count] of book.counts) {
            if (count > 0) owned.add(id);
            else owned.delete(id);
        }
        const counts = countById(bagItems);
        const now = getServerTimeSec();
        const trip = tripDto(data);
        /** 日记里出现过的城市 = 地图上要点亮的城 */
        const visitedCities = new Set<string>(diaries.map((row: any) => row.city).filter(Boolean));
        const visitCounts = new Map<string, number>();
        for (const row of travelMap.cities) {
            const city = cityById.get(row.id);
            if (city && (row.visits || row.arriveAt || row.cards.length)) {
                visitedCities.add(city.name);
                visitCounts.set(row.id, row.visits);
            }
        }
        const guardDogId = dogInfo?.guardDogId || '';
        const ownedDogIds = dogInfo?.owned || new Set<string>();
        const dogStateMap = new Map<string, number>();
        for (const slot of data?.trip?.owned_dogs || []) ownedDogIds.add(str(slot.dog_id));
        for (const slot of data?.trip?.dog_states || []) {
            const dogId = str(slot.dog_id);
            ownedDogIds.add(dogId);
            dogStateMap.set(dogId, num(slot.state));
        }
        /**
         * trip.owned_dogs 的 field 2 是**休息结束时间戳**（不是 state）。
         * 2026-12-11 xin2.har：{90031, 1796998839} 配 state=3，正好对应界面「剩余 3时55分29秒」。
         */
        const restEndMap = new Map<string, number>(
            (data?.trip?.owned_dogs || []).map((slot: any) => [str(slot.dog_id), Number(str(slot.state) || 0)] as [string, number]),
        );
        /**
         * 同行好友：只认 GetTravelInfo 实时下发的 TravelData.field 11
         * （repeated {uid,nickname,avatar,flag}，2026-12-11「信.har」实测 {1:1000000001, 2:"好友示例", 3:头像, 4:1}）。
         * 它是**当前行程**的同行名单且双向生效（你邀请被接受 / 别人邀请你被接受都会进这里）：
         * 同一次行程中途从空 {4:1} 变成 {好友示例,…}（h1 ts 1796972388 → xin1 ts 1796983110）。
         * 不能拿 ListSentInvites 的 state=6 行兜底——那是好友列表里的持久结伴标记，
         * 单人出行时会把历史结伴好友误展示成本次同行者（2026-12-12 用户实测踩坑）。
         */
        const companions = (data?.companions || [])
            .map((row: any) => ({
                uid: str(row.uid),
                nickname: String(row.nickname || ''),
                avatar: String(row.avatar || ''),
            }))
            .filter((row: any) => row.uid && row.uid !== '0');
        cards.rememberFriends(companions);
        const companionCount = companions.length;
        // 宠物游历等级：basic.field 1 = 等级、field 2 = 当前等级内的经验（结算 259 经验后 1→2、余 59）。
        const level = Math.max(1, num(data?.basic?.level) || 1);
        const exp = Math.max(0, num(data?.basic?.exp) || 0);
        const nextLevel = levelRows.find((row: any) => Number(row.level) === level);
        const nextLevelExp = nextLevel ? Number(nextLevel.exp) || 0 : 0;
        const inviteDeadline = trip.beginTime > 0 ? trip.beginTime + INVITE_WINDOW_SEC : 0;
        return {
            activityId: ACTIVITY_ID,
            groupId: ACTIVITY_GROUP_ID,
            title: TRAVEL_PASS.name,
            serverTime: now,
            beginTime: ACTIVITY_BEGIN,
            endTime: ACTIVITY_END,
            active: now >= ACTIVITY_BEGIN && now <= ACTIVITY_END,
            trip,
            /** 游历结算待领（TravelData.field 6 结算单，页面「领取」按钮与自动化共用） */
            settlePending: settleIsPending(data),
            /** 宠物游历等级与经验（basic.field 1/2）；等级决定食物解锁段位 */
            level,
            exp,
            nextLevelExp,
            /** 等级解锁的宠物特长（levels[].unlock_skill_ids） */
            levelSkills: (nextLevel?.unlock_skill_ids == null
                ? []
                : String(nextLevel.unlock_skill_ids).split(';').filter(Boolean))
                .map((id: string) => ({
                    id,
                    name: String(skillById.get(id)?.name || id),
                    desc: String(skillById.get(id)?.desc || ''),
                })),
            /** 当前守护中的宠物犬 id；非空时对应狗卡片要显示「守护中」并提供收回 */
            guardDogId,
            dogs: (catalog.dogs || []).map((dog: any) => ({
                id: str(dog.dog_id),
                name: String(dog.name || ''),
                speed: Number(dog.speed) || 0,
                skills: String(dog.skill_ids || '').split(';').filter(Boolean),
                /** 技能 id → 名称/说明（900 长见识 / 901 导航仪 / 9002101 不白来 / 9003101 伴手礼） */
                skillList: String(dog.skill_ids || '').split(';').filter(Boolean).map((id: string) => ({
                    id,
                    name: String(skillById.get(id)?.name || id),
                    desc: String(skillById.get(id)?.desc || ''),
                })),
                skillDesc: String(dog.skill_desc || ''),
                /** 界面「旅行加快 +1% / +2% / +5%」= speed / 100 */
                speedBonus: Math.round((Number(dog.speed) || 0) / 100 * 10) / 10,
                image: String(dog.icon || ''),
                unlocked: ownedDogIds.has(str(dog.dog_id)),
                /**
                 * trip.field 2 的每只狗状态（2026-12-11 多份抓包实测）：
                 * 0 空闲 / 2 旅行中 / 3 休息中（旅行回来要歇，界面有倒计时，期间不能出游）。
                 * 4 未在自家宠物上出现过，按好友侧枚举（4=疲劳中）同义处理，仅作展示。
                 */
                state: dogStateMap.get(str(dog.dog_id)) ?? 0,
                busy: (dogStateMap.get(str(dog.dog_id)) ?? 0) === 2,
                resting: (dogStateMap.get(str(dog.dog_id)) ?? 0) === 3,
                /** 休息结束时间戳（trip.owned_dogs.field 2），0 表示不在休息 */
                restEndTime: restEndMap.get(str(dog.dog_id)) || 0,
                restRemainingSec: Math.max(0, (restEndMap.get(str(dog.dog_id)) || 0) - now),
                pendingClaim: false,
                fatigued: (dogStateMap.get(str(dog.dog_id)) ?? 0) === 4,
                /** 正在农场守护：必须先收回才能出游（DogService.WithdrawDog） */
                guarding: guardDogId === str(dog.dog_id),
                shop: dog.shop || null,
            })),
            foods: (catalog.foods || []).map((food: any) => foodDto(food, data, counts)),
            // 玩具库存和食物同源于 data.remaining（实测 70110003×2），
            // 之前写死 count:1 导致界面既不显示库存、也判不出没货。
            toys: (catalog.toys || []).map((toy: any) => ({
                ...itemDto({ id: toy.toy_id, count: (() => {
                    const row = (data?.remaining || []).find((item: any) => str(item?.id) === str(toy.toy_id));
                    return row ? num(row.count) : counts.get(str(toy.toy_id)) || 0;
                })() }),
                name: String(toy.name || ''),
                image: String(toy.icon || ''),
                rarity: Number(toy.rarity) || 0,
                type: String(toy.toy_type || ''),
                desc: String(toy.desc || ''),
            })),
            cities: (catalog.cities || []).map((city: any) => cityDto(city, owned, visitedCities, visitCounts.get(str(city.city_id)) || 0)),
            /** 游历日记：界面上是「日记」本子，条目按时间倒序 */
            diaries,
            collection: collectionDto(book, owned, counts),
            cardInbox: inbox || [],
            cardInboxUnavailable: inbox === null,
            cardBookUnavailable: needMemory && !book.available,
            cardFresh: [...book.fresh],
            /**
             * 宠物寄回来的信（TravelData.field 9）。抓包一例：
             * {state:1, letter_id:5, created_at, rewards:[1005×20], dog_id:90003, begin_time}
             */
            letters: (data?.letters || []).map((letter: any) => {
                const dogId = str(letter.dog_id);
                return {
                    state: num(letter.state) || 0,
                    letterId: str(letter.letter_id),
                    createdAt: Number(str(letter.created_at) || 0),
                    beginTime: Number(str(letter.begin_time) || 0),
                    dogId,
                    dogName: dogName(dogId),
                    rewards: (letter.rewards || []).map((item: any) => ({
                        id: str(item.id),
                        count: num(item.count),
                        name: String(catalog.item_names?.[str(item.id)] || ''),
                    })),
                };
            }),
            /** 文创藏品（旅行纪念第二个 tab「蜀不胜数」，ItemInfo type35 组 6） */
            collections: (catalog.collections || []).map((row: any) => {
                const id = str(row.id);
                const held = counts.get(id) || 0;
                const city = String(row.city || '');
                return {
                    id,
                    name: String(row.name || ''),
                    desc: String(row.desc || ''),
                    effectDesc: String(row.effectDesc || row.effect_desc || ''),
                    rarity: Number(row.rarity) || 0,
                    rarityColor: String(row.rarity_color || ''),
                    series: String(row.series || ''),
                    // 素材在 extraRes 的 collectIcon/ 下，前端按前缀找目录
                    image: String(row.icon || ''),
                    /** 出自哪个城市：TravelCity.collect_list 里挂着这件的城（实测熊猫基地） */
                    city,
                    /** 获取途径文案：详情弹层直接用，避免前端再拼一遍 */
                    wayDesc: city ? `在川蜀·${city}旅行中有机会带回` : '川蜀旅途中随机获得',
                    owned: held > 0,
                    count: held,
                };
            }),
            /** 卡牌碎片·川蜀（ItemInfo 1010）：明信片册顶部的持有数 */
            cardChip: {
                id: str(catalog.card_chip?.id || '1010'),
                name: String(catalog.card_chip?.name || '卡牌碎片·川蜀'),
                desc: String(catalog.card_chip?.desc || ''),
                image: String(catalog.card_chip?.icon || ''),
                count: counts.get(str(catalog.card_chip?.id || '1010')) || 0,
                /** 解锁一张明信片需要的碎片区间（Card.unlock_fragment_cost：10/20/60） */
                minCost: fragmentCosts.length ? Math.min(...fragmentCosts) : 0,
                maxCost: fragmentCosts.length ? Math.max(...fragmentCosts) : 0,
            },
            /** 每日赠送 / 索要次数（CardBookService.GetDailyQuota）；读不到时为 null */
            cardQuota,
            /** 行囊购买弹层的钱包余额：1001 金币 / 1004 钻石 / 1005 金豆豆 */
            wallet: {
                gold: counts.get('1001') || 0,
                diamond: counts.get('1004') || 0,
                goldBean: counts.get('1005') || 0,
            },
            /**
             * 宠物寄信的信纸模板（catalog.letters），与「游历日记」不是一回事：
             * 日记是每次旅行结束生成的记录（GetDiaries），这里只是信纸样式表。
             */
            letterTemplates: (catalog.letters || []).map((letter: any) => ({
                id: str(letter.letter_id),
                content: String(letter.content || ''),
                rewards: String(letter.rewards || ''),
            })),
            invites: {
                ...invites,
                /** 正在同游的好友（只认 GetTravelInfo 实时下发的 TravelData.field 11） */
                companions,
                inviteCode: String(data?.invite_code || ''),
                companionCount,
                alreadyCompanion: companionCount > 0,
                inviteWindowSec: INVITE_WINDOW_SEC,
                inviteDeadline,
                // TravelData.status 是行程序号（第 2 次出发=2），不能拿来判「旅行中」；
                // 用出发/结束时刻判：正在旅行且出发未超 1 小时窗口才可邀请。
                inviteOpen: trip.beginTime > 0
                    && (trip.endTime <= 0 || now < trip.endTime)
                    && inviteDeadline > now,
            },
            capabilities: {
                place: true,
                claimInitial: true,
                invite: true,
                acceptInvite: true, // 同游使用出发请求携带邀请码。
            },
        };
    }

    /**
     * 出发：食物 + 玩具（可不带）+ 狗。数量固定按 1 投入，服务端回包给出实际剩余。
     *
     * 玩具是可选行囊位：自动化在「玩具库存全为 0」时不带玩具出发，
     * 所以这里允许 toyId 为空串 / 0 / null，空值时请求里直接省略 toy 子消息。
     */
    function normalizePlaceInput(input: any, guest: boolean) {
        const foodId = str(input?.foodId) || DEFAULT_FOOD_ID;
        const rawToy = input?.toyId == null ? '' : str(input.toyId);
        const toyId = rawToy === '0' ? '' : rawToy;
        const dogId = str(input?.dogId) || DEFAULT_DOG_ID;
        if (!guest && !foodById.has(foodId)) fail('食物不存在', 'TRAVEL_INPUT_INVALID');
        if (!guest && toyId && !toyById.has(toyId)) fail('玩具不存在', 'TRAVEL_INPUT_INVALID');
        if (!dogById.has(dogId)) fail('宠物犬不存在', 'TRAVEL_INPUT_INVALID');
        return {
            foodId,
            toyId,
            dogId,
            foodCount: Math.max(1, num(input?.foodCount) || 1),
            toyCount: toyId ? Math.max(1, num(input?.toyCount) || 1) : 0,
        };
    }

    async function placeItem(input: any) {
        // 守护中的狗不能出游：界面会先调 WithdrawDog 收回（DogService），
        // 这里不再额外读一次 DogInfo，避免每次出发多一发 RPC。
        // 同游出发：field 4/5/6 分别是邀请人 uid、对方行程号、邀请码。
        // 注意 str(undefined) 会给出 '0'，这里必须显式判空，否则单人出发会被当成 uid 非法。
        const rawCompanion = input?.companionUid == null ? '' : String(input.companionUid).trim();
        const companionUid = rawCompanion === '0' ? '' : rawCompanion;
        const inviteCode = companionUid ? String(input?.inviteCode || '').trim() : '';
        if (companionUid && !travelUid(companionUid))
            fail('同游好友 uid 无效', 'TRAVEL_INPUT_INVALID');
        if (companionUid && !inviteCode)
            fail('同游出发缺少邀请码', 'TRAVEL_INPUT_INVALID');
        const companionTrip = companionUid ? Number(input?.companionTrip) : 0;
        if (companionUid && (!Number.isSafeInteger(companionTrip) || companionTrip <= 0))
            fail('同游出发缺少行程号或行程号无效', 'TRAVEL_INPUT_INVALID');
        const picking = normalizePlaceInput(input, !!companionUid);
        // 出发请求体：1049003 兜底时要用同一份行囊原样重发，所以单独抽出来。
        const sendPlace = () => rpc('PlaceItem', 'TravelPlaceItemRequest', 'TravelPlaceItemReply', {
            food: companionUid ? undefined : { id: picking.foodId, count: picking.foodCount },
            // 没玩具就不发这个子消息：proto3 会省略 undefined，服务端按空行囊位处理。
            toy: !companionUid && picking.toyId ? { id: picking.toyId, count: picking.toyCount } : undefined,
            dog_id: picking.dogId,
            companion_uid: companionUid || 0,
            companion_flag: companionTrip,
            invite_code: companionUid ? inviteCode : '',
        });
        return serializeMutation(async () => {
            let reply: any;
            let autoSettled = false;
            try {
                reply = await sendPlace();
            } catch (error: any) {
                // 1049003「当前不能调整行囊」在实网就是「上一趟游历结算没领」（2026-12-12 复现：
                // status=4 待结算时点出发必报这个码，手动 ClaimSettle 后立刻能出发）。
                // 兜底：既然这个码明确指向未结算，就不再问判据，直接补领一次；
                // 真领到了就把同一份行囊原样重发，用户不用自己去点「领取」。
                // 注意不能调 claimTravelSettle()：它也走 serializeMutation，在本次临界区内再入会互相排死。
                if (input?.allowAutoSettle === false || !/code=1049003\b/.test(String(error?.message || '')))
                    throw error;
                const claim = await claimSettleOnce();
                if (!claim.claimed) throw error;
                autoSettled = true;
                try {
                    reply = await sendPlace();
                } catch (retryError: any) {
                    // 补领成功但重发仍被 1049003 拒：给一句能照做的提示，别只留服务端原文。
                    if (/code=1049003/.test(String(retryError?.message || '')))
                        fail('上一趟行程的游历结算还没领取，领取后再出发', 'TRAVEL_SETTLE_PENDING');
                    throw retryError;
                }
            }
            const data = plainReply(reply);
            // TravelData.status（field 3）是行程序号不是状态枚举：第 1 次旅行中=1、
            // 领完结算=0、第 2 次出发=2。拿它判成败会把一天内的第 2 次出发
            // 误报成「出发未被服务端接受」（2026-12-12 实测，服务端已受理）。
            // 出发是否被受理看 trip 的出发/结束时刻（PlaceItem 回包写 trip field_3/4）
            // 或狗已进入旅行态；真正被拒绝时 rpc 层会抛网关错误码，走不到这里。
            const trip = data?.trip || {};
            const departed = [trip.field_3, trip.field_4, trip.begin_time, trip.end_time]
                .some((value: any) => Number(str(value) || 0) > 0)
                || (Array.isArray(trip.dog_states)
                    && trip.dog_states.some((slot: any) => num(slot?.state) === 2));
            if (!departed) fail('出发未被服务端接受，请刷新后重试', 'TRAVEL_REJECTED');
            const dto = tripDto(data);
            // autoSettled：本次出发途中自动补领了上一趟结算，前端/自动化据此换一句提示。
            return autoSettled ? { ...dto, autoSettled: true } : dto;
        });
    }

    /** 回读已发邀请列表里某 uid 的行（SendInvite 异常回包时核实邀请是否实际已建立）。 */
    async function findSentInvite(target: string): Promise<{ state: number, pending: boolean } | null> {
        try {
            const reply = await rpc('ListSentInvites', 'TravelListSentInvitesReply', 'TravelListSentInvitesReply');
            const row = (reply?.invites || []).find((item: any) => str(item?.friend?.uid) === target);
            return row ? { state: num(row.state) || 0, pending: num(row.pending) === 1 } : null;
        } catch {
            return null;
        }
    }

    async function sendInvite(uid: any) {
        const target = travelUid(uid);
        if (!target) fail('好友 uid 无效', 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            const reply = await rpc('SendInvite', 'TravelSendInviteRequest', 'TravelSendInviteReply', {
                uid: encodeUidVarint(target),
            });
            const status = num(reply?.status);
            // 部分版本首字段是行程序号，以邀请码或列表回读确认。
            if (!String(reply?.invite_code || '').trim()) {
                const row = await findSentInvite(target);
                if (row && row.pending) {
                    return {
                        status,
                        expireMinutes: num(reply?.expire_minutes) || 0,
                        inviteCode: String(reply?.invite_code || ''),
                        note: '邀请已发出，等待好友响应',
                    };
                }
                if (row && row.state === FRIEND_STATE.COMPANION) {
                    return {
                        status,
                        expireMinutes: num(reply?.expire_minutes) || 0,
                        inviteCode: String(reply?.invite_code || ''),
                        note: '该好友已是你的结伴好友，本活动内无需重复邀请',
                    };
                }
                fail(`邀请未被服务端接受（status=${status}${row ? `，好友当前状态 ${row.state}` : ''}）`, 'TRAVEL_REJECTED');
            }
            return {
                status,
                expireMinutes: num(reply?.expire_minutes) || 0,
                inviteCode: String(reply?.invite_code || ''),
            };
        });
    }

    /**
     * 收回守护中的宠物犬。
     *
     * 抓包（2026-12-11 三份 HAR 一致）：DogService.WithdrawDog 请求体为空，
     * 回包 4 字节 `08 ...` = {dog_id: 90031}，即刚收回的那只。
     * 收回后 current_dog_id 消失，宠物才能进入旅行。
     */
    async function withdrawGuardDog() {
        return serializeMutation(async () => {
            const type = types.WithdrawDogRequest;
            if (!type) fail('协议类型缺失: WithdrawDogRequest', 'TRAVEL_PROTO_MISSING');
            const request = type.encode(type.fromObject({})).finish();
            const { body, meta } = await sendMsgAsync(DOG_SERVICE, 'WithdrawDog', Buffer.from(request));
            const errorCode = Number(meta?.error_code ?? 0);
            if (errorCode !== 0) {
                const detail = String(meta?.error_message || '');
                fail(`收回宠物被拒绝（code=${errorCode}${detail ? ` ${detail}` : ''}）`, 'TRAVEL_REJECTED');
            }
            const reply = types.WithdrawDogReply ? types.WithdrawDogReply.decode(body) : {};
            const raw = reply?.dog_id;
            const withdrawn = raw == null ? '' : String(str(raw));
            return { ok: true, dogId: withdrawn === '0' ? '' : withdrawn, guardDogId: '' };
        });
    }

    /**
     * 启用守护（看护）。
     *
     * 抓包「看护和收回.har」2026-12-11：DogService.DeployDog
     *   请求 `08 af bf 05` = {dog_id: 90031}（bodyLen 4）
     *   回包 `08 af bf 05` = {dog_id: 90031}，与请求同值。
     * 守护与旅行只对「同一只狗」互斥：另一只狗在旅行时仍然可以启用这只狗看护，
     * 所以这里不检查 trip 状态，只校验狗存在。
     */
    async function deployGuardDog(dogIdInput: unknown) {
        const dogId = str(dogIdInput);
        if (!dogId || dogId === '0')
            fail('宠物犬 id 无效', 'TRAVEL_INPUT_INVALID');
        // dogById 是配置目录的本地缓存，只在已加载时做校验。
        // 目录为空时不能拦：否则目录未初始化会把合法请求挡成「宠物犬不存在」，
        // 用户只看到一句和真实原因无关的报错。是否可上场交给服务端判定。
        if (dogById.size && !dogById.has(dogId))
            fail('宠物犬不存在', 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            const type = types.DeployDogRequest;
            if (!type)
                fail('协议类型缺失: DeployDogRequest', 'TRAVEL_PROTO_MISSING');
            const request = type.encode(type.fromObject({ dog_id: Number(dogId) })).finish();
            const { body, meta } = await sendMsgAsync(DOG_SERVICE, 'DeployDog', Buffer.from(request));
            const errorCode = Number(meta?.error_code ?? 0);
            if (errorCode !== 0) {
                const detail = String(meta?.error_message || '');
                fail(`启用看护被拒绝（code=${errorCode}${detail ? ` ${detail}` : ''}）`, 'TRAVEL_REJECTED');
            }
            const reply = types.DeployDogReply ? types.DeployDogReply.decode(body) : {};
            const raw = reply?.dog_id;
            const deployed = raw == null ? '' : String(str(raw));
            const guardId = deployed === '0' ? dogId : deployed;
            return { ok: true, dogId: guardId, guardDogId: guardId, name: dogName(guardId) };
        });
    }

    /**
     * 用卡牌碎片解锁明信片（CardBookService.UnlockCardByFragment，请求 {1:card_id}）。
     *
     * 抓包实测：碎片不足时服务端回 error_code=1000019、error_message="卡牌碎片·川蜀不足"，
     * 这里把服务端原文直接抛出去，界面就能显示「还差 N 个碎片」这类可操作提示，
     * 而不是笼统的「操作失败」。成功回包没抓到，状态靠重新读背包判定。
     */
    async function unlockCardByFragment(cardIdInput: unknown) {
        const cardId = str(cardIdInput);
        if (!cardId || cardId === '0')
            fail('明信片 id 无效', 'TRAVEL_INPUT_INVALID');
        const card = cardById.get(cardId);
        if (!card)
            fail('明信片不存在', 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            const type = types.CardBookUnlockCardByFragmentRequest;
            if (!type)
                fail('协议类型缺失: UnlockCardByFragmentRequest', 'TRAVEL_PROTO_MISSING');
            const request = type.encode(type.fromObject({ card_id: Number(cardId) })).finish();
            const { body, meta } = await sendMsgAsync(CARD_BOOK_SERVICE, 'UnlockCardByFragment', Buffer.from(request));
            const errorCode = Number(meta?.error_code ?? 0);
            if (errorCode !== 0) {
                const detail = String(meta?.error_message || '');
                fail(detail || `解锁被拒绝（code=${errorCode}）`, 'TRAVEL_REJECTED');
            }
            return {
                ok: true,
                cardId,
                name: String(card.name || ''),
                cost: Number(card.cost) || 0,
            };
        });
    }

    async function claimInitialItem() {
        return serializeMutation(async () => {
            try {
                const reply = await rpc('ClaimInitialItem', 'TravelClaimInitialItemReply', 'TravelClaimInitialItemReply');
                return { ok: true, trip: tripDto(plainReply(reply)) };
            } catch (error: any) {
                if (Number(error?.code) !== 1049017 && !/1049017|初始道具已领取/.test(String(error?.message || ''))) throw error;
                return { ok: true, alreadyClaimed: true, trip: null };
            }
        });
    }

    /**
     * 领取宠物寄回的信件奖励。
     *
     * 2026-12-11「信.har」：请求 `08 01` = {letter_state:1}（bodyLen 2），
     * 回包 `0a05 08 ed 07 10 14` = repeated Item：[{id:1005, count:20}]（20 金豆豆）。
     * 请求里的 1 与 TravelLetter.letter_id(5) 无关，按「领取待领信件」的标记位发。
     */
    async function claimTravelLetter() {
        return serializeMutation(async () => {
            const reply = await rpc('ClaimLetter', 'TravelClaimLetterRequest', 'TravelClaimLetterReply', { letter_state: 1 });
            const rewards = (reply?.rewards || []).map((item: any) => ({
                id: str(item.id),
                count: num(item.count),
            }));
            return { ok: true, rewards };
        });
    }

    /**
     * 领取游历结算（截图的「游历结算 → 领取」，也就是游历日记那一次旅行的奖励）。
     *
     * 2026-12-11 15:21 抓包实测：TravelService.ClaimSettle 请求 0 字节，
     * 回包 798B = {1: TravelData}，与 GetTravelInfo 同构；领取后 status 1→0、
     * basic 由 {1:1} 变 {1:2, 2:59}（结算给探险经验）、休息中的狗状态归 0。
     * 只在结算待领时调用，避免对空闲账号发无效写请求。
     *
     * 服务端返回 1049013「没有可领取的结算」时不算失败：这份结算单已经领过，
     * 记下标识并返回 alreadyClaimed，让页面与自动化刷新状态后继续出发，
     * 否则每 10 分钟会重复领一次并永久卡在「先结算再出发」。
     */
    async function claimTravelSettle() {
        return serializeMutation(async () => {
            const result = await claimSettleOnce();
            // 对外沿用旧语义：1049013（没有可领）也算 ok，只是标记 alreadyClaimed，
            // 让自动化不再每轮重复领；是否真的解锁了行囊看 claimed。
            return result.claimed
                ? { ok: true, trip: result.trip }
                : { ok: true, alreadyClaimed: true, trip: result.trip };
        });
    }

    /**
     * 领取一次游历结算（**不串行**）。
     *
     * 单独拆出来是给 placeItem 用的：placeItem 已经在自己那一格 mutation 临界区里，
     * 若改调 claimTravelSettle() 会再进一次 serializeMutation，两次请求互相排队即死锁。
     *
     * claimed=true 表示服务端真的受理了（回包 status 归 0）；
     * claimed=false 表示回 1049013「没有可领取的结算」——行囊依旧锁着，重发出发也没意义。
     */
    async function claimSettleOnce(): Promise<{ claimed: boolean, trip: any }> {
        let reply: any;
        try {
            reply = await rpc('ClaimSettle', 'TravelClaimSettleRequest', 'TravelClaimSettleReply', {});
        } catch (error: any) {
            const text = String(error?.message || error || '');
            if (!/1049013|没有可领取的结算/.test(text)) throw error;
            let data: any = null;
            try { data = plainReply(await readInfo()); }
            catch { /* 读状态失败也不影响后续按 status / 缓存判定 */ }
            if (data) markSettleClaimed(data);
            return { claimed: false, trip: data ? tripDto(data) : null };
        }
        const data = plainReply(reply);
        markSettleClaimed(data);
        return { claimed: true, trip: tripDto(data) };
    }

    /**
     * 行囊食物购买（TravelService.BuyGoods）。
     *
     * 2026-12-11「购买行囊食物2.har」：请求解密后 `08 b1 ea 01 10 01`
     * = {goods_id: 30001, num: 1}；回包 goods 里仍是同一商品，get_items /
     * cost_items 分别给出获得的食物与消耗的货币。goods_id 取 Goods.id，
     * 与 TravelFoodEntry.entry_id 一致；单次上限来自 Goods.one_buy_count。
     *
     * 2026-12-13：线上出现 error_code=0 但回包按 shoppb.BuyGoodsReply 解码抛
     * `index out of range: 777 + 10 > 777`，刷新后食物确实到账。说明服务端回包
     * 结构与本地 schema 不一致，不能再把解码异常当购买失败（否则自动化会中断）。
     * 这里以网关错误码为准，回包解不开就只返回 decodeFailed，由前端刷新后的库存兜底。
     */
    async function buyTravelFood(goodsIdInput: unknown, countInput: unknown) {
        const goodsId = str(goodsIdInput);
        const food = (catalog.foods || []).find((row: any) => str(row.shop?.goods_id) === goodsId);
        if (!food)
            fail('商品不存在或已下架', 'TRAVEL_INPUT_INVALID');
        const maxCount = Number(food.shop?.one_buy_count) || 99;
        const count = Number(countInput);
        if (!Number.isSafeInteger(count) || count < 1 || count > maxCount)
            fail(`购买数量需在 1 ~ ${maxCount} 之间`, 'TRAVEL_INPUT_INVALID');
        return serializeMutation(async () => {
            const reply = await rpc('BuyGoods', 'BuyGoodsRequest', 'BuyGoodsReply', {
                goods_id: Number(goodsId),
                num: count,
            }, true);
            const decodeFailed = reply?.__decodeFailed === true;
            return {
                ok: true,
                goodsId,
                count,
                decodeFailed,
                gained: decodeFailed ? [] : (reply?.get_items || []).map((item: any) => itemDto(item)),
                cost: decodeFailed ? [] : (reply?.cost_items || []).map((item: any) => itemDto(item)),
            };
        });
    }

    async function getTravelMap() {
        try {
            const reply = await rpc('GetMap', 'TravelGetMapRequest', 'TravelGetMapReply');
            return {
                ok: true,
                cities: (reply.cities || []).map((row: any) => ({
                    id: str(row.city_id), arriveAt: num(row.arrive_at), visits: num(row.visits),
                    cards: unpackVarints(row.cards).map(String),
                })),
            };
        } catch {
            // 地图暂不可读时，已拥有的明信片和日记仍可点亮到访城市。
            return { ok: false, cities: [] as any[] };
        }
    }

    async function getTravelDiaries() {
        return readDiaries();
    }

    /** 活动列表里递归找川蜀纪行的节点（活动组下一层才是主活动）。 */
    function findEntry(activities: any[], activityId: string): any {
        const queue = [...(activities || [])];
        while (queue.length) {
            const entry = queue.shift();
            if (!entry) continue;
            if (str(entry.activity?.activity_id) === activityId) return entry;
            queue.push(...(entry.children || []));
        }
        return null;
    }

    async function readActivityEntry() {
        const request = types.ActivityListRequest.encode(types.ActivityListRequest.fromObject({ game_scene_id: 1 })).finish();
        const { body, meta } = await sendMsgAsync('gamepb.activitypb.ActivityService', 'List', Buffer.from(request));
        const errorCode = Number(meta?.error_code ?? 0);
        if (errorCode !== 0) fail(`活动列表读取失败（code=${errorCode}）`, 'TRAVEL_REJECTED');
        const reply = types.ActivityListReply.decode(body);
        const entry = findEntry(reply.activities || [], ACTIVITY_ID);
        if (!entry) fail('服务端未返回川蜀纪行活动');
        return entry;
    }

    // 自动巡检刚读完战令就会调用领取。只允许本账号在两秒内复用一次，写入前即失效。
    let recentPass: { at: number; value: Awaited<ReturnType<typeof readTravelPass>> } | null = null;
    async function getTravelPass() {
        const value = await readTravelPass();
        recentPass = { at: Date.now(), value };
        return value;
    }

    /** 每档仅展示实际下发的一组奖励，state 1=未达成 2=可领 3=已领。 */
    async function readTravelPass() {
        const entry = await readActivityEntry();
        const fund = entry?.growth_fund || {};
        const begin = toTimeSec(entry?.activity?.begin_time) || ACTIVITY_BEGIN;
        const end = toTimeSec(entry?.activity?.end_time) || ACTIVITY_END;
        const now = getServerTimeSec();
        const tiers = (fund.tiers || []).map((tier: any) => {
            const conditions = (tier.conditions || []).map((condition: any) => ({
                type: String(condition.type || ''),
                current: num(condition.current_value) || 0,
                target: num(condition.target_value) || 0,
                reached: !!condition.reached,
            }));
            return {
                id: num(tier.tier_id) || 0,
                state: num(tier.state) || 0,
                rewards: (tier.reward || []).map(itemDto),
                conditions,
            };
        });
        const progress = tiers
            .flatMap((tier: any) => tier.conditions)
            .reduce((best: number, condition: any) => Math.max(best, condition.current), 0);
        return {
            activityId: ACTIVITY_ID,
            title: String(entry?.activity?.name || TRAVEL_PASS.name),
            beginTime: begin, endTime: end, serverTime: now,
            unlocked: !!fund.unlocked,
            costs: (fund.unlock_cost || []).map(itemDto),
            progress,
            tiers,
            claimable: now >= begin && now < end ? tiers.filter((tier: any) => tier.state === 2 && tier.id > 0).map((tier: any) => tier.id) : [],
        };
    }

    /** 领取成长基金档位（operate_type 76，实测一次领掉所有可领档）。 */
    async function claimTravelPass() {
        return serializeMutation(async () => {
            const cached = recentPass;
            recentPass = null;
            const before = cached && Date.now() - cached.at < 2000 ? cached.value : await readTravelPass();
            if (getServerTimeSec() >= before.endTime) fail('本期纪行已经结束');
            const pending = new Set<number>(before.claimable);
            if (!pending.size) fail('当前没有可领取的纪行奖励，请刷新后查看');
            const request = types.TravelGrowthFundOperateRequest.encode(types.TravelGrowthFundOperateRequest.fromObject({
                activity_id: ACTIVITY_ID,
                operate_type: 76,
            })).finish();
            const { body, meta } = await sendMsgAsync('gamepb.activitypb.ActivityService', 'Operate', Buffer.from(request));
            const errorCode = Number(meta?.error_code ?? 0);
            if (errorCode !== 0) {
                const detail = String(meta?.error_message || '');
                fail(`领取被拒绝（code=${errorCode}${detail ? ` ${detail}` : ''}）`, 'TRAVEL_REJECTED');
            }
            const reply = types.ActivityOperateReply.decode(body);
            if ((num(reply.activity_id) && str(reply.activity_id) !== ACTIVITY_ID)
                || (num(reply.operate_type) && num(reply.operate_type) !== 76)) {
                fail('纪行奖励回执不匹配，请刷新核对');
            }
            // 部分版本只返回新领取的档位，另一些返回完整档位状态。只计入本次可领的档位。
            const changed = reply.growth_fund_claim;
            const claimed = new Set<number>();
            for (const id of changed?.claimed_tier_ids || []) {
                if (pending.has(num(id))) claimed.add(num(id));
            }
            const tiers = reply.data?.growth_fund?.tiers || [];
            for (const tier of tiers) {
                const id = num(tier.tier_id);
                if (pending.has(id) && num(tier.state) === 3) claimed.add(id);
            }
            const rewards = (changed?.awards?.length ? changed.awards : reply.rewards || []).map(itemDto);
            if (!claimed.size && !rewards.length) {
                const after = await readTravelPass().catch(() => null);
                for (const tier of after?.tiers || []) {
                    if (tier.state === 3 && pending.has(tier.id)) claimed.add(tier.id);
                }
                if (!claimed.size) fail('未确认纪行奖励是否到账，请刷新核对');
            }
            return { claimed: [...claimed], rewards };
        });
    }

    // 对外签名统一成 (accountId, input)：accountId 由路由层带进来，连接上下文
    // 已经在 sendMsgAsync 内部持有，这里只做参数摆位。
    return {
        getTravelActivity: () => buildTravelActivity('all'),
        getTravelAutomationState: (includeLoadout = true) => buildTravelActivity(includeLoadout ? 'automation' : 'status'),
        getTravelTrip: () => buildTravelActivity('trip'),
        getTravelMemory: () => buildTravelActivity('memory'),
        /** 邀请后只刷邀请列表：避免全量面板的 6 个并发请求把网关打限流 */
        getTravelInvites: () => readInvites(),
        placeTravelItem: (_accountId: any, input: any) => placeItem(input),
        sendTravelInvite: (_accountId: any, uid: any) => sendInvite(uid),
        claimTravelInitialItem: () => claimInitialItem(),
        claimTravelLetter: (_accountId: any) => claimTravelLetter(),
        /** 领取游历结算 / 游历日记奖励（TravelService.ClaimSettle，空请求） */
        claimTravelSettle: (_accountId: any) => claimTravelSettle(),
        /** 购买行囊食物（TravelService.BuyGoods，请求 {goods_id, num}） */
        buyTravelFood: (_accountId: any, goodsId: unknown, count: unknown) => buyTravelFood(goodsId, count),
        /** 用卡牌碎片解锁明信片（CardBookService.UnlockCardByFragment） */
        unlockTravelCard: (_accountId: any, cardId: unknown) => unlockCardByFragment(cardId),
        /** 好友持有该明信片的数量（索要面板用） */
        ...cards.methods,
        withdrawTravelDog: (_accountId: any) => withdrawGuardDog(),
        deployTravelDog: (_accountId: any, dogId: unknown) => deployGuardDog(dogId),
        getTravelMap: () => getTravelMap(),
        getTravelDiaries: () => getTravelDiaries(),
        getTravelPass: () => getTravelPass(),
        claimTravelPass: (_accountId: any) => claimTravelPass(),
    };
}

module.exports = { createTravelService, ACTIVITY_ID, ACTIVITY_GROUP_ID };
