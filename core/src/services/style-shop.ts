import { Buffer } from 'node:buffer';

const { getItemById, getItemImageById, getItemsByType } = require('../config/gameConfig');
const { toNum } = require('../utils/utils');

export type StyleKind = 'scene' | 'pet';
type Equipped = { skinId: number; slotType: number };
type Inventory = {
    owned: Map<number, number>;
    equipped: Equipped[];
    canActivate: Set<number>;
    activeDog: number;
    ownershipKnown: boolean;
    warning: string;
};

const SKIN_SERVICE = 'gamepb.skinpb.SkinService';
const SCENE = 18;
const PET = 8;
const PET_SKIN = 30;

export function isStyleItem(kind: StyleKind, itemType: number): boolean {
    return kind === 'scene' ? itemType === SCENE : [PET, PET_SKIN, 9, 38].includes(itemType);
}

export function isUniqueStyle(itemType: number): boolean {
    return itemType === SCENE || itemType === PET || itemType === PET_SKIN;
}

async function readSkins(method: 'SkinsOwned' | 'SkinsEquipped'): Promise<Equipped[]> {
    const { types } = require('../utils/proto');
    const { sendMsgAsync } = require('../utils/network');
    const request = types[method + 'Request'];
    const { body } = await sendMsgAsync(SKIN_SERVICE, method, Buffer.from(request.encode(request.create({})).finish()));
    const reply = types[method + 'Reply'].decode(body);
    return (reply.skins || [])
        .map((item: any) => ({ skinId: toNum(item.skin_id), slotType: toNum(item.slot_type) }))
        .filter((item: Equipped) => Number.isSafeInteger(item.skinId) && item.skinId > 0);
}

// 写操作由 commerce 的账号级购买队列串行执行。Equip 的回包可能为空，以重新读取的槽位为准。
export async function equipOwnedSkin(skinId: number, slotType: number): Promise<{ equipped: Equipped[]; skipped?: boolean }> {
    const matches = (item: Equipped) => item.skinId === skinId && item.slotType === slotType;
    const owned = await readSkins('SkinsOwned');
    if (!owned.some(matches)) throw new Error('该装扮尚未拥有或槽位有变化，请刷新后重试');
    const current = await readSkins('SkinsEquipped');
    if (current.some(matches)) return { equipped: current, skipped: true };
    const { types } = require('../utils/proto');
    const { sendMsgAsync } = require('../utils/network');
    const request = types.EquipSkinRequest;
    const body = request.encode(request.fromObject({ skin_id: skinId, slot_type: slotType })).finish();
    await sendMsgAsync(SKIN_SERVICE, 'Equip', Buffer.from(body));
    const equipped = await readSkins('SkinsEquipped').catch(() => []);
    if (!equipped.some(matches)) throw new Error('装扮切换结果未确认，请刷新后查看');
    return { equipped };
}

export async function readStyleInventory(kind: StyleKind): Promise<Inventory> {
    const result: Inventory = {
        owned: new Map(), equipped: [], canActivate: new Set(), activeDog: 0, ownershipKnown: true, warning: '',
    };
    if (kind === 'scene') {
        const [owned, equipped] = await Promise.all([
            readSkins('SkinsOwned').catch(() => null),
            readSkins('SkinsEquipped').catch(() => null),
        ]);
        for (const item of owned || []) result.owned.set(item.skinId, item.slotType);
        result.equipped = equipped || [];
        result.ownershipKnown = !!owned;
        if (!owned) result.warning = '已拥有装扮暂时无法读取，刷新后可购买或更换装扮。';
        else if (!equipped) result.warning = '当前装备暂时无法读取。';
    } else {
        const state = await require('./pets').getPetInfo().catch(() => null);
        result.ownershipKnown = !!state;
        if (!state) result.warning = '宠物图鉴暂时无法读取，仍可购买食物。';
        for (const dog of state?.dogs || []) {
            if (dog.owned) result.owned.set(dog.id, 0);
            if (dog.activatable) result.canActivate.add(dog.id);
            if (dog.active) result.activeDog = dog.id;
        }
    }
    return result;
}

// 名称只提取活动或礼包名，避免把【装扮】操作入口、【雅致】品质当成活动。
function origin(desc: string) {
    const source = desc.match(/【([^】]{1,24})】(?:活动|装扮礼包)/)?.[1]
        || desc.match(/^([^，。；]{1,16})联动限定/)?.[1]
        || (desc.includes('萌宠活动') ? '萌宠活动' : '');
    const acquire = /SVIP/.test(desc) ? 'SVIP 特权'
        : /联动限定/.test(desc) ? '联动限定'
        : /活动限定/.test(desc) ? '活动限定'
        : /活动获得/.test(desc) ? '活动获得'
        : /装扮礼包/.test(desc) ? '礼包获得'
        : /限时/.test(desc) ? '限时获取' : '';
    return { source, acquire };
}

function styleItem(itemId: number, kind: StyleKind, inventory: Inventory) {
    const item = getItemById(itemId);
    const desc = String(item?.desc || '');
    const color = String(item?.rarity_color || '').replace(/^#/, '');
    const equipped = kind === 'scene'
        ? inventory.equipped.some(entry => entry.skinId === itemId)
        : inventory.activeDog === itemId;
    return {
        itemId, skinId: kind === 'scene' ? itemId : 0, slotType: inventory.owned.get(itemId) || 0,
        itemType: Number(item?.type) || (kind === 'scene' ? SCENE : PET),
        name: String(item?.name || ('物品 #' + itemId)), image: getItemImageById(itemId),
        rarity: Number(item?.rarity) || 0, rarityColor: /^[a-f0-9]{6}$/i.test(color) ? '#' + color : '',
        desc, ...origin(desc), owned: inventory.owned.has(itemId) || equipped, equipped,
    };
}

export function decorateStyleShop(kind: StyleKind, catalog: any, inventory: Inventory) {
    const onSale = new Set<number>();
    const goods = catalog.goods.map((offer: any) => {
        const itemId = offer.rewards[0].id;
        onSale.add(itemId);
        const item = styleItem(itemId, kind, inventory);
        let reason = offer.unavailableReason;
        let status = offer.purchaseStatus;
        if (!item.owned && inventory.canActivate.has(itemId)) {
            status = 'unavailable';
            reason = '已有宠物卡，请到宠物页激活';
        } else if (item.owned || status === 'owned') {
            status = 'owned';
            reason = '已拥有该商品';
            item.owned = true;
        } else if (!inventory.ownershipKnown && isUniqueStyle(item.itemType)) {
            status = 'unavailable';
            reason = '尚未确认拥有状态，请刷新重试';
        } else if (status === 'available' && !offer.isFree && !Number.isSafeInteger(offer.price.balance)) {
            status = 'unavailable';
            reason = '余额暂时无法读取，请刷新重试';
        }
        const available = status === 'available';
        return {
            ...offer, ...item, purchaseStatus: status, unavailableReason: reason,
            available, purchasable: available, maxCount: available ? offer.maxCount : 0,
        };
    });
    const owned = Array.from(inventory.owned.keys(), id => styleItem(id, kind, inventory));
    const activity = (kind === 'scene' ? [SCENE] : [PET, PET_SKIN])
        .flatMap(type => getItemsByType(type))
        .filter(item => !onSale.has(item.id))
        .map(item => styleItem(item.id, kind, inventory))
        .filter(item => item.source || item.acquire)
        .sort((a, b) => Number(b.owned) - Number(a.owned) || b.rarity - a.rarity || a.itemId - b.itemId);
    const warning = [catalog.warning, inventory.warning].filter(Boolean).join(' ');
    return { ...catalog, kind, goods, owned, equipped: inventory.equipped, activity, warning };
}
