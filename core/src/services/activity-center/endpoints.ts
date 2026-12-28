/**
 * 活动中心的 HTTP、provider 和账号 worker 都使用这份静态清单。
 * 只声明公开动作。实现、后台任务和网络依赖留在账号 worker，主进程不加载它们。
 */
type ArgumentsFrom = (input: Record<string, unknown>) => unknown[];

interface Endpoint {
    verb: 'get' | 'post';
    path: string;
    args: ArgumentsFrom;
    parallel?: boolean;
    accountSlot?: boolean;
    positiveParam?: string;
}

const noArgs = () => [];
const get = (path: string, args: ArgumentsFrom = noArgs): Endpoint => ({ verb: 'get', path, args });
const post = (path: string, args: ArgumentsFrom = noArgs): Endpoint => ({ verb: 'post', path, args });
// 仅不切换场景、不修改状态的小型查询可以和自动化并行。其余 GET 也走原有互斥锁。
const panelRead = (path: string, args: ArgumentsFrom = noArgs): Endpoint => ({ ...get(path, args), parallel: true });
// 旅行服务的部分写方法首参为 accountId 占位。实际身份始终来自已授权的账号 worker。
const travelWrite = (path: string, args: ArgumentsFrom): Endpoint => ({ ...post('travel/' + path, args), accountSlot: true });

const routes = {
    getActivityDirectorySnapshot: get('activities'),
    getRanchActivityDirectorySnapshot: get('ranch-activities'),
    getActivityCenterSnapshot: get('snapshot'),

    getTravelActivity: get('travel'),
    getTravelTrip: panelRead('travel/trip'),
    getTravelMemory: panelRead('travel/memory'),
    getTravelInvites: panelRead('travel/invites'),
    getTravelMap: panelRead('travel/map'),
    getTravelDiaries: panelRead('travel/diaries'),
    getTravelPass: panelRead('travel/pass'),
    claimTravelPass: post('travel/pass/claim'),
    placeTravelItem: travelWrite('place', ({ foodId, foodCount, toyId, toyCount, dogId, companionUid, companionTrip, inviteCode }) =>
        [{ foodId, foodCount, toyId, toyCount, dogId, companionUid, companionTrip, inviteCode }]),
    sendTravelInvite: travelWrite('invite/send', input => [input.uid]),
    claimTravelInitialItem: post('travel/initial/claim'),
    claimTravelLetter: post('travel/letter/claim'),
    claimTravelSettle: post('travel/settle/claim'),
    buyTravelFood: travelWrite('food/buy', input => [input.goodsId, input.count]),
    withdrawTravelDog: post('travel/dog/withdraw'),
    deployTravelDog: travelWrite('dog/deploy', input => [input.dogId]),
    unlockTravelCard: travelWrite('card/unlock', input => [input.cardId]),
    getTravelCardHolders: panelRead('travel/card/holders', input => [input.cardId]),
    getTravelCardInbox: panelRead('travel/card/inbox'),
    giftTravelCard: travelWrite('card/gift', input => [input.uid, input.cardId]),
    requestTravelCard: travelWrite('card/request', input => [input.uid, input.cardId]),
    claimTravelCardGift: travelWrite('card/claim', input => [input.message]),
    agreeTravelCardRequest: travelWrite('card/agree', input => [input.message]),
    declineTravelCardRequest: travelWrite('card/decline', input => [input.message]),
    markTravelCardsRead: travelWrite('card/mark-read', input => [input.ids]),
    claimBookProgressReward: travelWrite('card/progress/claim', input => [input.target]),

    getWinterWishActivity: get('winter-wish'),
    drawWinterWish: post('winter-wish/draw', ({ count }) => [count]),
    exchangeWinterWishGoods: post('winter-wish/exchange', ({ goodsId, count, expected }) => [goodsId, count, expected]),

    getInviteGifts: get('invite-gifts'),
    exchangeInviteGift: post('invite-gifts/exchange', ({ kind, goodsId, expected }) => [kind, goodsId, expected]),

    getFriendRecallActivity: get('friend-recall', input => [input.activityId]),
    operateFriendRecallActivity: post('friend-recall/operate', ({ action, activityId }) => {
        if (action !== 'claimRecallReward' && action !== 'claimReturnGift') {
            throw Object.assign(new Error('请选择有效的故友重逢奖励'), { code: 'FR_INVALID_ACTION' });
        }
        return [action, activityId];
    }),

    getCurrentSeasonEvent: get('season'),
    getCurrentStellarActivity: get('stellar'),
    getCurrentStarSandShop: get('shop'),
    getCurrentSolarTerms: get('solar-terms'),
    claimBattlePassRewards: post('pass/claim'),
    lightConstellation: post('constellation/light'),
    exchangeStarSandGoods: post('shop/exchange', input => [input.goodsId, input.count]),
    claimSolarTerm: { ...post('solar-terms/:termId/claim'), positiveParam: 'termId' },

    getCurrentQixiActivity: get('qixi'),
    claimQixiBridgeRewards: post('qixi/bridge/claim'),
    giftQixiSachet: post('qixi/gift', input => [input.friendGid, input.messageTextId ?? 15]),

    getCurrentCharityRedFlowerActivity: get('charity-red-flower'),
    claimCharityRedFlowerSeeds: post('charity-red-flower/seeds/claim'),
    donateCharityRedFlowerLove: post('charity-red-flower/love/donate'),
    claimCharityRedFlowerDailyGift: post('charity-red-flower/daily-gift/claim'),
    claimCharityRedFlowerProgressReward: post('charity-red-flower/progress/claim', input => [input.target]),

    getPetDiary: get('pet-diary'),
    getPetDiaryRecords: get('pet-diary/records', input => [input.kind]),
    getPetDiaryFriend: get('pet-diary/friend', input => [input.gid]),
    operatePetDiary: post('pet-diary/operate', input => [input.action, input.params]),

    getCurrentQingMeiActivity: get('qingmei'),
    claimQingMeiDailySeed: post('qingmei/daily-seed/claim'),
    startQingMeiBrew: post('qingmei/brew/start', input => [input.ingredients ?? input.count]),
    continueQingMeiBrew: post('qingmei/brew/continue'),
    settleQingMeiBrew: post('qingmei/brew/settle'),

    getCurrentWeatherActivity: get('weather'),
    getWeatherFriends: get('weather/friends'),
    lightWeatherResearch: post('weather/research/light', input => [input.nodeId ?? input.node_id]),
    buyWeatherBottle: post('weather/bottle/buy', input => [input.count]),
    collectWeatherBottle: post('weather/bottle/collect', input => [input.targetGid ?? input.target_gid]),
    summonWeatherRain: post('weather/rain/summon'),
    exchangeWeatherCollectorBottle: post('weather/shop/exchange'),
    scanWeatherFriends: post('weather/friends/scan', input => [input.friendGids ?? input.friend_gids ?? input.gids]),
    useWeatherCollectorBottle: post('weather/collect', input => [input.friendGid]),
    useWeatherSummonBottle: post('weather/summon'),
    useWeatherFrogBottle: post('weather/mischief/frog', input => [input.friendGid]),
    useWeatherCloudBottle: post('weather/mischief/cloud', input => [input.friendGid, input.landId]),
    advanceWeatherResearch: { ...post('weather/research/:nodeId/advance'), positiveParam: 'nodeId' },

    getCurrentYishuHuanfuActivity: get('yishuhuanfu'),
    queryYishuHuanfuCatalog: get('yishuhuanfu/catalog'),
    queryYishuHuanfuRecords: get('yishuhuanfu/records'),
    scanYishuHuanfuFriendShops: get('yishuhuanfu/friends', input => [{
        limit: input.limit ?? null,
        force: input.force === '1' || input.force === 'true',
    }]),
    claimYishuHuanfuSeeds: post('yishuhuanfu/seed/claim'),
    queryYishuHuanfuShop: get('yishuhuanfu/shop', input => [input.friendGid ?? null]),
    sellYishuHuanfuSweetPotato: post('yishuhuanfu/sell', input => [input.friendGid ?? null, input.count ?? null]),
    exchangeYishuHuanfuGoods: post('yishuhuanfu/exchange', input => [input.index, input.count ?? 1]),
    refreshYishuHuanfuQuote: post('yishuhuanfu/quote/refresh'),
    claimYishuHuanfuCommission: post('yishuhuanfu/commission/claim'),
    shareYishuHuanfuShop: post('yishuhuanfu/share'),
} satisfies Record<string, Endpoint>;

type WorkerCall = (accountId: string, method: string, ...args: unknown[]) => Promise<unknown>;
type Provider = Record<keyof typeof routes, (accountRef: string, ...args: unknown[]) => Promise<unknown>>;

export const activityEndpoints: ReadonlyMap<string, Endpoint> = new Map(Object.entries(routes));

export function createActivityProvider(resolveId: (ref: string) => string, callWorker: WorkerCall): Provider {
    return Object.fromEntries(Object.keys(routes).map(method => [
        method, (ref: string, ...args: unknown[]) => callWorker(resolveId(ref), method, ...args),
    ])) as Provider;
}

export function invokeActivityEndpoint(service: any, method: string, args: unknown[] = []) {
    const endpoint = activityEndpoints.get(method);
    if (!endpoint || !Object.hasOwn(service, method) || typeof service[method] !== 'function') {
        throw new Error('Unknown activity method');
    }
    return endpoint.accountSlot ? service[method](undefined, ...args) : service[method](...args);
}
