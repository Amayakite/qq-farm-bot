import { travelUid } from './activity-center/travel-cards';
const { TRAVEL_PASS } = require('./activity-gameplay-registry');

/** 旅行、同游、奖励按账号分别授权。每轮串行，出发、看护调整和购买使用该账号最新状态。 */
const TRAVEL_CHECK_INTERVAL_MS = 5 * 60 * 1000;
const TRAVEL_WAKE_GRACE_MS = 5000;
/** 首跑避开登录后 150s 的节令/密友首跑。 */
const TRAVEL_INITIAL_DELAY_MS = 170_000;
const STEP_SPACER_MS = 800;
const MAX_LETTER_CLAIMS_PER_TICK = 5;
const MAX_GIFT_CLAIMS_PER_TICK = 5;
const COLLECT_CHECK_INTERVAL_MS = 30 * 60 * 1000;
const INVITE_QUIET_MS = 1500;

interface TravelTickMemory {
    initialClaimed?: boolean;
    collectionCheckAt?: number;
    invitationTrip?: number;
    invited?: Set<string>;
}

function allowedUids(input: unknown): string[] {
    return Array.isArray(input) ? [...new Set(input.map(travelUid).filter(Boolean))].slice(0, 50) : [];
}

/** 食物商店货币 → 允许自动购买的开关。1001 金币 / 1002 点券 / 1004 钻石（ItemInfo 实测）。 */
const CURRENCY_SWITCH: Record<string, string> = {
    '1001': 'travel_auto_buy_allow_gold',
    '1002': 'travel_auto_buy_allow_coupon',
    '1004': 'travel_auto_buy_allow_diamond',
};
const CURRENCY_NAME_SWITCH: Record<string, string> = {
    '金币': 'travel_auto_buy_allow_gold',
    '点券': 'travel_auto_buy_allow_coupon',
    '钻石': 'travel_auto_buy_allow_diamond',
};

const TRAVEL_AUTOMATION_KEYS = [
    'travel_auto_claim_letter',
    'travel_auto_claim_settle',
    'travel_auto_claim_pass',
    'travel_auto_claim_initial',
    'travel_auto_claim_card',
    'travel_auto_claim_book_progress',
    'travel_auto_activate_collection',
    'travel_auto_claim_collection_score',
] as const;

function isTravelAutomationEnabled(automation: any = {}): boolean {
    // 奖励领取和出游分别授权。
    return automation?.travel_auto_enabled === true
        && (automation.travel_auto_start_trip === true
            || (automation.travel_auto_invite === true && allowedUids(automation.travel_auto_invite_uids).length > 0)
            || TRAVEL_AUTOMATION_KEYS.some(key => automation[key] === true));
}

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function number(value: any): number {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
}

/**
 * 是否已有旅行中：狗状态 state=2 是权威判据，行程剩余时间做兜底。
 * 不能用 trip.status 判——它是行程序号（第 1 次=1、第 2 次=2，领完结算=0），
 * 归家待结算时仍保留上一次的序号。settlePending 由服务层按结算单算好下发。
 */
function isTraveling(state: any): boolean {
    return (state?.dogs || []).some((dog: any) => dog?.busy === true || number(dog?.state) === 2)
        || number(state?.trip?.remainingSec) > 0;
}

/** 按旅行加点降序（同分按 id 降序，与配置表里越靠后的狗越高级一致）。 */
export function rankTravelDogs(dogs: any[]): any[] {
    return (Array.isArray(dogs) ? dogs : [])
        .filter(dog => dog && dog.unlocked === true)
        .slice()
        .sort((a: any, b: any) =>
            number(b.speedBonus) - number(a.speedBonus)
            || number(b.speed) - number(a.speed)
            || number(b.id) - number(a.id));
}

/**
 * 除「正被守护」之外，这只狗本身是否具备出游条件。
 * 守护中只是被农场占用，收回后即可出游，所以召回判断要用这个函数；
 * 用户的诉求就是「循环到守护中的狗，收回，再去出游」。
 */
export function canTravelIgnoringGuard(dog: any): boolean {
    if (!dog || dog.unlocked !== true) return false;
    if (dog.busy === true || number(dog.state) === 2) return false;
    if (dog.resting === true || number(dog.state) === 3 || number(dog.restRemainingSec) > 0) return false;
    if (dog.fatigued === true || number(dog.state) === 4) return false;
    return number(dog.state) === 0;
}

/**
 * 能出游的狗：已解锁、状态空闲、不在休息倒计时、不疲劳、不在守护。
 * 休息判定同时看 state 与 restRemainingSec：服务端休息结束时间戳是权威值，
 * state 有可能先归 0 而倒计时还没走完（或反过来），两处任一命中都不出游。
 */
export function canTravel(dog: any): boolean {
    if (!canTravelIgnoringGuard(dog)) return false;
    if (dog.guarding === true) return false;
    return true;
}

/**
 * 能挑起看护位的狗：已解锁、不是本次出游的那只、不在旅行/守护/疲劳。
 *
 * 休息中的狗**也算**：2026-12-12 实网验证，休息剩余 182 分钟的斑点狗发 DeployDog
 * 服务端直接受理（200，current_dog_id 变成它）。「不能出游」不等于「不能看家」，
 * 早先把它排除会让「一只出游 + 一只休息」的号白丢一个守护位。
 */
export function canGuard(dog: any, tripDogId: string): boolean {
    if (!dog || dog.unlocked !== true || String(dog.id) === String(tripDogId)) return false;
    // 已在看守的那只不用重复启用（补位逻辑只在 guardDogId 为空时走，这里是防御）
    if (dog.guarding === true) return false;
    if (dog.busy === true || number(dog.state) === 2) return false;
    if (dog.fatigued === true || number(dog.state) === 4) return false;
    return true;
}

/** 已解锁的高等级食物优先；库存为 0 时只在允许该货币购买时作为候选。 */
export function pickTravelFood(state: any, automation: any): any | null {
    const foods = (state?.foods || [])
        .filter((food: any) => food && food.unlocked === true)
        .slice()
        .sort((a: any, b: any) =>
            number(b.level) - number(a.level)
            || number(b.unlockLevel) - number(a.unlockLevel)
            || number(b.rarity) - number(a.rarity)
            || number(b.id) - number(a.id));
    for (const food of foods) {
        if (number(food.owned) > 0) return food;
        if (automation?.travel_auto_buy_food !== true) continue;
        if (!food.shop?.goodsId) continue;
        const currencyId = String(food.shop?.currencyId || food.shop?.currency_id || '');
        const switchKey = currencyId ? CURRENCY_SWITCH[currencyId] : CURRENCY_NAME_SWITCH[String(food.currency || '')];
        if (switchKey && automation[switchKey] === true) return food;
    }
    return null;
}

/** 玩具只从有库存的里挑，优先稀有度高的；全没库存就返回 null（不带玩具出发）。 */
export function pickTravelToy(state: any): any | null {
    return (state?.toys || [])
        .filter((toy: any) => toy && number(toy.count) > 0)
        .slice()
        .sort((a: any, b: any) => number(b.rarity) - number(a.rarity) || number(b.id) - number(a.id))[0] || null;
}

/** 行程或休息到期后留出 5 秒供游戏服结算。时间均取自游戏服，不依赖主机时钟。 */
function travelWakeAtMs(state: any, automation: any, now: number): number {
    if (!state || !Number.isFinite(now) || now <= 0) return 0;
    const start = automation.travel_auto_start_trip === true;
    const settle = automation.travel_auto_claim_settle === true;
    const traveling = isTraveling(state);
    const endsAt = (end: any, remaining: any) => number(end)
        || (number(remaining) > 0 ? (number(state.serverTime) || now) + number(remaining) : 0);
    if (traveling) {
        if (!settle && !start && automation.travel_auto_claim_letter !== true) return 0;
        const end = endsAt(state.trip?.endTime, state.trip?.remainingSec);
        return end > now ? end * 1000 + TRAVEL_WAKE_GRACE_MS : 0;
    }
    if (!start || (!settle && state.settlePending)) return 0;
    const eligible = rankTravelDogs(state.dogs)
        .filter(row => !row.guarding || automation.travel_auto_guard_swap === true);
    if (eligible.some(canTravelIgnoringGuard)) return 0;
    const ends = eligible.map(row => endsAt(row.restEndTime, row.restRemainingSec)).filter(end => end > now);
    return ends.length ? Math.min(...ends) * 1000 + TRAVEL_WAKE_GRACE_MS : 0;
}

/** 一轮自动化；依赖全部注入，便于单测且不直接绑定 worker。 */
async function runTravelAutomation(automation: any, deps: any): Promise<any> {
    const {
        getTravelActivity,
        getTravelPass,
        claimTravelLetter,
        claimTravelSettle,
        claimTravelPass,
        getServerTimeSec,
        log,
        sleep: pause = sleep,
    } = deps;

    const todayKey = () => new Date((number(getServerTimeSec?.()) + 8 * 3600) * 1000).toISOString().slice(0, 10);
    const skipLogged: Map<string, string> = deps.skipLogged || new Map();
    const tlog = (message: string, result: string, meta: any = {}) => {
        log('活动', message, { module: 'activity', event: '宠物旅行自动', result, ...meta });
    };
    const skip = (key: string, message: string, meta: any = {}) => {
        const day = todayKey();
        if (skipLogged.get(key) === day) return;
        skipLogged.set(key, day);
        tlog(message, 'skip', { action: key, ...meta });
    };
    const memory: TravelTickMemory = deps.memory || {};
    const summary = {
        initial: 0, letters: 0, settle: 0, pass: 0, cards: 0, bookProgress: 0, collections: 0, collectionRewards: 0,
        invited: 0, accepted: 0, bought: 0, trip: 0, guard: 0, errors: 0,
    };
    const run = async (title: string, action: string, fn: () => Promise<any>) => {
        try {
            return await fn();
        } catch (error: any) {
            summary.errors++;
            tlog(`${title}失败: ${error?.message || error}`, 'error', { action });
            return null;
        }
    };

    if (!isTravelAutomationEnabled(automation)) {
        skip('disabled', '宠物旅行自动化开关未开启，跳过本轮');
        return { ...summary, skipped: true, reason: 'disabled' };
    }

    const inviteTo = automation.travel_auto_invite === true ? allowedUids(automation.travel_auto_invite_uids) : [];
    const acceptFrom = automation.travel_auto_accept_invite === true && automation.travel_auto_start_trip === true
        ? allowedUids(automation.travel_auto_accept_uids) : [];
    const needInitial = automation.travel_auto_claim_initial === true && !memory.initialClaimed;
    const needTrip = needInitial || inviteTo.length || automation.travel_auto_claim_letter === true
        || automation.travel_auto_claim_settle === true || automation.travel_auto_start_trip === true;
    let state: any;
    try {
        // 仅领卡、领奖或激活时不读行程、看护和背包。
        if (needTrip) state = await getTravelActivity(false);
    } catch (error: any) {
        tlog(`旅行状态读取失败: ${error?.message || error}`, 'error', { action: 'read-state' });
        return { skipped: true, reason: 'read-failed', ...summary, errors: 1 };
    }
    let includeLoadout = false;
    const refresh = async () => {
        state = await getTravelActivity(includeLoadout);
        return state;
    };

    // 只在邀请窗口内或即将结伴出发时读取。每轮最多发一份邀请，每次行程同一好友只邀请一次。
    const readInvites = async () => {
        await pause(INVITE_QUIET_MS);
        return run('读取同游名单', 'read-invites', () => deps.getTravelInvites());
    };
    const invite = async () => {
        if (!inviteTo.length || !isTraveling(state) || state?.invites?.inviteOpen !== true || state.invites.alreadyCompanion) return;
        const begin = number(state.trip?.beginTime);
        if (begin <= 0) return;
        if (memory.invitationTrip !== begin) {
            memory.invitationTrip = begin;
            memory.invited = new Set<string>();
        }
        const remaining = inviteTo.filter(uid => !memory.invited?.has(uid));
        if (!remaining.length) return;
        const lists = await readInvites();
        if (!lists || (lists.sentFailed ?? lists.degraded) || number(state.invites.inviteDeadline) <= number(getServerTimeSec())) return;
        for (const uid of remaining) {
            if (deps.canInvite && !deps.canInvite(uid)) break;
            if (number(state.invites.inviteDeadline) <= number(getServerTimeSec())) break;
            if (!lists.sent?.some((row: any) => String(row.uid) === uid && number(row.state) === 1 && !row.pending)) continue;
            // 即使没有收到回包也可能送达，本次行程不要重复邀请。
            memory.invited?.add(uid);
            const sent = await run('邀请好友同游', 'send-invite', () => deps.sendTravelInvite(uid));
            if (sent) {
                summary.invited++;
                tlog('已向选定好友发出同游邀请', 'success', { action: 'send-invite' });
            }
            await pause(STEP_SPACER_MS);
        }
    };
    await invite();

    if (needInitial) {
        if (state?.trip?.starterKnown && !state.trip.starterPending) memory.initialClaimed = true;
        else {
            const result = await run('领取初始行囊', 'claim-initial', () => deps.claimTravelInitialItem());
            if (result) {
                memory.initialClaimed = true;
                if (!result.alreadyClaimed) {
                    summary.initial++;
                    tlog('已领取初始行囊', 'success', { action: 'claim-initial' });
                    await pause(STEP_SPACER_MS);
                    state = await run('刷新初始行囊', 'refresh', refresh);
                    if (!state) return { ...summary, skipped: true, reason: 'refresh-failed' };
                }
            }
        }
    }

    // 1) 领宠物寄回的信：ClaimLetter 请求固定 {letter_state:1}，一封一领，领完重读。
    if (automation.travel_auto_claim_letter === true) {
        for (let i = 0; i < MAX_LETTER_CLAIMS_PER_TICK; i++) {
            const pending = (state?.letters || []).filter((letter: any) => number(letter?.state) === 1);
            if (!pending.length) {
                if (i === 0) skip('no-letter', '当前没有待领取的宠物来信');
                break;
            }
            const result = await run('领取信件奖励', 'claim-letter', () => claimTravelLetter());
            if (!result) break;
            const rewards = (result.rewards || []).map((item: any) => `${item.id}×${item.count}`).join('、');
            summary.letters++;
            tlog(`已领取宠物来信${rewards ? `，获得 ${rewards}` : ''}`, 'success', { action: 'claim-letter' });
            await pause(STEP_SPACER_MS);
            try { await refresh(); }
            catch (error: any) {
                summary.errors++;
                tlog(`领信后刷新状态失败: ${error?.message || error}，本轮剩余领取留到下一轮`, 'error', { action: 'refresh' });
                return { skipped: true, reason: 'refresh-failed', ...summary };
            }
        }
    }

    // 本轮已经处理过结算（领成功 / 服务端说已领过），后面不再用同一份状态把出发卡死。
    let settleClearedThisTick = false;

    // 2) 领游历结算（游历日记那次旅行的奖励）：服务端按结算单算出 settlePending。
    //    本次旅行还在路上时 settle 是空的，绝不会误发 ClaimSettle。
    if (automation.travel_auto_claim_settle === true) {
        if (state?.settlePending === true || state?.trip?.settlePending === true) {
            const result = await run('领取游历结算', 'claim-settle', () => claimTravelSettle());
            if (result) {
                if (result.alreadyClaimed === true) {
                    tlog('游历结算服务端已领取，刷新状态后继续出发', 'skip', { action: 'settle-already-claimed' });
                } else {
                    summary.settle++;
                    tlog('已领取游历结算（基础 / 随机 / 事件 / 剩余道具奖励）', 'success', { action: 'claim-settle' });
                }
                settleClearedThisTick = true;
                await pause(STEP_SPACER_MS);
                try { await refresh(); }
                catch (error: any) {
                    summary.errors++;
                    tlog(`结算后刷新状态失败: ${error?.message || error}，本轮不再出发`, 'error', { action: 'refresh' });
                    return { skipped: true, reason: 'refresh-failed', ...summary };
                }
            }
        } else {
            skip('no-settle', '当前没有待领取的游历结算');
        }
    }

    // 3) 领川蜀纪行战令：一次 Operate 76 领掉所有可领档位。
    const nowSec = number(getServerTimeSec?.());
    const passActive = state?.active ?? (nowSec >= TRAVEL_PASS.beginTime && nowSec <= TRAVEL_PASS.endTime);
    if (automation.travel_auto_claim_pass === true && passActive) {
        const pass = await run('读取川蜀纪行战令', 'read-pass', () => getTravelPass());
        if (pass?.claimable?.length && (!number(pass.endTime) || number(pass.endTime) >= nowSec)) {
            const result = await run('领取川蜀纪行战令', 'claim-pass', () => claimTravelPass());
            if (result) {
                summary.pass++;
                const count = (result.claimed || []).length || (result.rewards || []).length;
                tlog(`已领取川蜀纪行奖励（${count} 份）`, 'success', { action: 'claim-pass' });
                await pause(STEP_SPACER_MS);
            }
        } else if (pass) {
            skip('no-pass', '川蜀纪行当前没有可领取的战令档位');
        }
    }

    // 收取好友赠卡，不自动同意求卡。消息按 id 去重，单轮只读取一次收件箱。
    if (automation.travel_auto_claim_card === true) {
        const inbox = await run('读取明信片收件箱', 'card-inbox', () => deps.getTravelCardInbox());
        const gifts = new Set<string>();
        for (const row of inbox || []) {
            if (number(row.kind) === 1 && row.message) gifts.add(String(row.message));
        }
        for (const message of [...gifts].slice(0, MAX_GIFT_CLAIMS_PER_TICK)) {
            const result = await run('收取明信片', 'claim-card-gift', () => deps.claimTravelCardGift(message));
            if (!result || result.unconfirmed) break;
            summary.cards++;
            await pause(STEP_SPACER_MS);
        }
        if (summary.cards) tlog(`已收取 ${summary.cards} 张好友赠卡`, 'success', { action: 'claim-card-gift' });
    }

    // 图鉴和藏品更新较慢，复用账号 worker 内的计时器，半小时检查一次。
    if (automation.travel_auto_claim_book_progress === true || automation.travel_auto_activate_collection === true
        || automation.travel_auto_claim_collection_score === true) {
        const now = number(getServerTimeSec()) * 1000 || Date.now();
        if (!memory.collectionCheckAt || now - memory.collectionCheckAt >= COLLECT_CHECK_INTERVAL_MS) {
            memory.collectionCheckAt = now;
            if (automation.travel_auto_claim_book_progress === true) {
                const progress = await run('读取四川图鉴进度', 'book-progress', () => deps.getBookProgress());
                for (const target of (progress?.claimable || []).slice(0, 5)) {
                    const result = await run('领取四川图鉴奖励', 'claim-progress', () => deps.claimBookProgressReward(target));
                    if (!result || result.unconfirmed) break;
                    if (!result.alreadyClaimed) summary.bookProgress++;
                    await pause(STEP_SPACER_MS);
                }
                if (summary.bookProgress) tlog(`已领取 ${summary.bookProgress} 档四川图鉴奖励`, 'success', { action: 'claim-progress' });
            }
            if (automation.travel_auto_activate_collection === true) {
                const items = await run('读取川蜀文创', 'collections', () => deps.getTravelActivationCandidates());
                for (const item of (items || []).slice(0, 6)) {
                    // 操作时由藏品服务重新核对星级、消耗与余量。
                    const result = await run('激活川蜀文创', 'activate-collection', () => deps.activateCollection(item));
                    if (!result) break;
                    summary.collections++;
                    await pause(STEP_SPACER_MS);
                }
                if (summary.collections) tlog(`已激活 ${summary.collections} 件川蜀文创`, 'success', { action: 'activate-collection' });
            }
            if (automation.travel_auto_claim_collection_score === true) {
                // 与手动领取共用串行队列，服务内读取最新评分，未达标时不发送领取请求。
                const result = await run('领取藏品评分奖励', 'claim-collection-score', () => deps.claimCollectionRewards());
                if (result && !result.skipped) {
                    summary.collectionRewards = result.claimedScores?.length || 1;
                    tlog('已领取藏品评分奖励', 'success', { action: 'claim-collection-score' });
                }
            }
        }
    }

    const finish = () => ({
        skipped: false,
        ...summary,
        nextWakeAtMs: travelWakeAtMs(state, automation, number(getServerTimeSec?.())),
    });
    if (automation.travel_auto_start_trip !== true) return finish();
    const traveling = isTraveling(state);
    if (traveling) {
        const left = number(state?.trip?.remainingSec);
        skip('traveling', `已有宠物犬在旅行中${left > 0 ? `（剩余 ${Math.ceil(left / 60)} 分钟）` : ''}，跳过本次出发`);
    } else if (!settleClearedThisTick && (state?.settlePending === true || state?.trip?.settlePending === true)) {
        skip('settle-pending', '游历结算待领取，先结算再出发');
    } else {
        // 只在确认当前没有行程、可以开始准备出发后，才要求读到新鲜的看护和库存。
        includeLoadout = true;
        try { await refresh(); }
        catch (error: any) {
            summary.errors++;
            tlog(`出发前刷新状态失败: ${error?.message || error}`, 'error', { action: 'refresh' });
            return { skipped: false, ...summary };
        }
        if (isTraveling(state)) {
            skip('traveling', '出发前复查发现已有宠物犬在旅行中，跳过本次出发');
        } else if (!settleClearedThisTick && (state?.settlePending === true || state?.trip?.settlePending === true)) {
            skip('settle-pending', '出发前复查发现游历结算待领取，先结算再出发');
        } else if (state) {
            let companion: any;
            if (acceptFrom.length) {
                const lists = await readInvites();
                if (lists && !(lists.receivedFailed ?? lists.degraded)) {
                    companion = acceptFrom
                        .map(uid => lists.received?.find((row: any) => String(row.uid) === uid && row.inviteCode && row.trip > 0))
                        .find(Boolean);
                }
            }
            await startTrip(automation, deps, state, { summary, tlog, skip, run, pause, refresh, companion });
            // PlaceItem 有时只回出发时间。换岗已读过行程时复用，否则只补读一次。
            if (summary.trip && !isTraveling(state))
                state = await run('读取出发后的行程', 'refresh', refresh);
            if (summary.trip && !summary.accepted && inviteTo.length && state) await invite();
        }
    }

    tlog(`宠物旅行自动化本轮结束：领信 ${summary.letters}、结算 ${summary.settle}、战令 ${summary.pass}、购买 ${summary.bought}、出发 ${summary.trip}、换岗 ${summary.guard}、异常 ${summary.errors}`,
        summary.errors ? 'error' : 'ok', summary);
    return finish();
}

/**
 * 出发这一步：按加点降序循环选狗（守护中的先收回）→ 选高等级食物（缺货则按货币开关买）
 * → 选有库存的玩具 → PlaceItem → 农场空出看护位时补一只狗看护。
 * 任何一步读不到确认状态就停，不拿旧快照继续发写请求。
 */
async function startTrip(automation: any, deps: any, initialState: any, ctx: any): Promise<void> {
    const { summary, tlog, skip, run, pause, refresh } = ctx;
    let state = initialState;
    /** 出发前农场已有的守护犬 id（空 = 本来没有狗在看守） */
    const guardBefore = String(initialState?.guardDogId || '');
    /** 本轮真正收回过的守护犬 id（空 = 没动守护位） */
    let withdrawnDogId = '';

    /** 不可出游原因，用于 skip 日志（旧版只打休息中的狗，看不出「另一只在守护」）。 */
    const describeDog = (row: any): string => {
        const name = row?.name || row?.id;
        // 「休息 + 守护」会同时成立（休息中的狗也能看护，收回后休息没走完就还是休息）
        const guardTag = row?.guarding === true ? '（在看守）' : '';
        if (row?.busy === true || number(row?.state) === 2) return `${name} 旅行中`;
        if (row?.resting === true || number(row?.state) === 3 || number(row?.restRemainingSec) > 0)
            return `${name} 休息剩余 ${Math.ceil(number(row?.restRemainingSec) / 60)} 分钟${guardTag}`;
        if (row?.fatigued === true || number(row?.state) === 4) return `${name} 疲劳中`;
        if (row?.guarding === true) return `${name} 守护中`;
        return `${name} 状态 ${number(row?.state)}`;
    };

    /**
     * 按旅行加点降序循环选出游狗。
     *
     * 2026-12-12 实网复核出的关键点：
     *   - 收回只解除「守护」占用，**不代表就能出游**：休息倒计时没走完的狗收回后依旧是
     *     休息中（休息中的狗本来就能看护，所以「休息 + 守护」会同时出现在一只狗身上）；
     *   - 所以收回后必须 refresh，并用**收回后的新快照从高到低重新扫一遍**。
     *     旧写法是在原数组上继续 for，拿着收回前的过期状态去判断/出发，
     *     遇到「收回后补了休息倒计时」就会把一只休息狗当出游狗发出去；
     *   - 同一只狗只收回一次，避免 refresh 后它仍带守护标记时重复发写请求。
     */
    const pickTripDog = async (): Promise<any | null> => {
        const allowSwap = automation.travel_auto_guard_swap === true;
        const triedWithdraw = new Set<string>();
        // 狗的数量不多；每成功收回一次就重置一轮重扫，最多 8 轮足够覆盖满编
        for (let round = 0; round < 8; round++) {
            let withdrew = false;
            const preferred = String(automation.travel_auto_preferred_dog || '');
            const dogs = rankTravelDogs(state?.dogs);
            if (preferred) dogs.sort((a, b) => Number(String(b.id) === preferred) - Number(String(a.id) === preferred));
            for (const row of dogs) {
                if (!canTravelIgnoringGuard(row)) continue;
                if (row.guarding !== true) return row;
                if (!allowSwap || triedWithdraw.has(String(row.id))) continue;
                triedWithdraw.add(String(row.id));
                const result = await run(`收回守护中的「${row.name || row.id}」`, 'withdraw-guard', () => deps.withdrawTravelDog());
                if (!result) return null;
                withdrawnDogId = String(result.dogId || row.id);
                await pause(STEP_SPACER_MS);
                try { state = await refresh(); }
                catch (error: any) {
                    summary.errors++;
                    tlog(`收回后刷新状态失败: ${error?.message || error}，本轮不出发`, 'error', { action: 'refresh' });
                    return null;
                }
                tlog(`已收回守护中的「${row.name || row.id}」，按最新状态重新选狗`, 'success', { action: 'withdraw-guard', dogId: row.id });
                // 收回后这只狗到底能不能出游，要看新快照：休息没结束的仍会被挡掉
                const fresh = rankTravelDogs(state?.dogs).find((item: any) => String(item.id) === String(row.id));
                if (fresh && !canTravelIgnoringGuard(fresh)) {
                    tlog(`「${fresh.name || fresh.id}」收回后仍不能出游（${describeDog(fresh)}），继续看下一只`, 'info', {
                        action: 'withdraw-blocked', dogId: fresh.id,
                    });
                }
                withdrew = true;
                break;
            }
            if (!withdrew) return null;
        }
        return null;
    };

    // 确认看护位仍为空且原守护犬没有出发，才允许恢复。出发超时不能直接重试或按旧状态换岗。
    const restoreGuard = async () => {
        if (!withdrawnDogId) return;
        const fresh = await run('复查看护状态', 'read-guard', refresh);
        if (!fresh || fresh.guardDogId) return;
        const row = rankTravelDogs(fresh.dogs).find((item: any) => String(item.id) === withdrawnDogId);
        if (!canGuard(row, '') || (isTraveling(fresh) && String(fresh.trip?.dogId) === withdrawnDogId)) return;
        const restored = await run('恢复守护位', 'restore-guard', () => deps.deployTravelDog(withdrawnDogId));
        if (restored) {
            summary.guard++;
            tlog('本轮未出发，已让「' + (row.name || withdrawnDogId) + '」恢复看护', 'info', { action: 'restore-guard', dogId: withdrawnDogId });
        }
    };

    // 无可用食物时不打断守护。
    if (!ctx.companion && !pickTravelFood(state, automation)) {
        skip('no-food', '没有符合条件的旅行食物，跳过出发');
        return;
    }
    const dog = await pickTripDog();
    if (!dog) {
        await restoreGuard();
        const blocked = rankTravelDogs(state?.dogs).map(describeDog);
        skip('no-dog', blocked.length
            ? `没有可出游的宠物犬（${blocked.join('、')}）`
            : '没有可出游的宠物犬（都在旅行、守护或未解锁）');
        return;
    }

    // 食物：已解锁的高等级优先；选中那份库存为 0 时按允许货币买 1 份，买完重读确认。
    if (isTraveling(state)) return restoreGuard();
    let food = ctx.companion ? null : pickTravelFood(state, automation);
    if (!ctx.companion && !food) {
        skip('no-food', '没有已解锁且可购买（货币开关允许）的行囊食物，跳过出发');
        return restoreGuard();
    }
    if (food && number(food.owned) <= 0) {
        if (automation.travel_auto_buy_food !== true || !food.shop?.goodsId) {
            skip('no-food', '高等级食物库存为 0 且不允许自动购买，跳过出发');
            return restoreGuard();
        }
        const bought = await run(`购买「${food.name || food.id}」`, 'buy-food', () => deps.buyTravelFood(food.shop.goodsId, 1));
        if (!bought) return restoreGuard();
        summary.bought++;
        tlog(`已购买「${food.name || food.id}」×1（${food.currency || food.shop?.currencyId || food.shop?.currency_id || ''} ${number(food.price)}）`, 'success', { action: 'buy-food', goodsId: food.shop.goodsId });
        await pause(STEP_SPACER_MS);
        try { state = await refresh(); }
        catch (error: any) {
            summary.errors++;
            tlog(`购买后刷新状态失败: ${error?.message || error}，本轮不出发`, 'error', { action: 'refresh' });
            return restoreGuard();
        }
        const fresh = (state?.foods || []).find((row: any) => String(row.id) === String(food.id));
        if (!fresh || number(fresh.owned) <= 0) {
            summary.errors++;
            tlog(`购买后「${food.name || food.id}」库存仍为 0，本轮不出发`, 'error', { action: 'buy-food' });
            return restoreGuard();
        }
        food = fresh;
        // 买完可能同时改了狗/玩具状态（服务端回包是全量状态），重新按加点确认出游狗。
        const afterBuy = rankTravelDogs(state?.dogs);
        if (!afterBuy.some((row: any) => String(row.id) === String(dog.id) && canTravel(row))) {
            skip('dog-state-changed', '购买后宠物犬状态变化，本轮不出发，下一轮重新选狗');
            return restoreGuard();
        }
    }

    if (isTraveling(state)) return restoreGuard();
    const toy = ctx.companion ? null : pickTravelToy(state);
    const trip = await run('自动出发', 'place-item', () => deps.placeTravelItem({
        dogId: dog.id,
        ...(ctx.companion ? {
            companionUid: ctx.companion.uid,
            companionTrip: ctx.companion.trip,
            inviteCode: ctx.companion.inviteCode,
        } : { foodId: food.id, toyId: toy ? toy.id : '', foodCount: 1, toyCount: 1 }),
    }));
    if (!trip) return restoreGuard();
    summary.trip++;
    if (ctx.companion) summary.accepted++;
    // autoSettled：出发时撞到 1049003「当前不能调整行囊」，服务层已自动补领上一趟结算并重发成功。
    if (trip.autoSettled)
        tlog('出发前发现上一趟游历结算未领，已自动领取并重新出发', 'success', { action: 'auto-settle', dogId: dog.id });
    tlog(ctx.companion ? `「${dog.name || dog.id}」已结伴出发` : `已出发：「${dog.name || dog.id}」带「${food.name || food.id}」×1${toy ? ` + 「${toy.name || toy.id}」×1` : '（无玩具库存，不带玩具）'}`, 'success', {
        action: 'place-item', dogId: dog.id, foodId: food?.id, toyId: toy ? toy.id : '',
    });

    // 出发成功后补看护位：农场此刻没有守护犬时，从剩下的狗里按加点降序挑一只可看护的。
    // 本来就有守护犬且本轮没动它，就不要重复启用（避免把已在看守的狗换掉）。
    if (automation.travel_auto_guard_swap !== true) return;
    await pause(STEP_SPACER_MS);
    try { state = await refresh(); }
    catch (error: any) {
        summary.errors++;
        tlog(`出发后刷新状态失败: ${error?.message || error}，本轮不换岗`, 'error', { action: 'refresh' });
        return;
    }
    if (String(state?.guardDogId || '')) return;
    if (guardBefore && !withdrawnDogId) return;
    const guard = rankTravelDogs(state?.dogs).find((row: any) => canGuard(row, dog.id));
    if (!guard) {
        skip('no-guard', '出发后没有可看护的宠物犬（其它狗都在旅行或疲劳中，或只有这一只）');
        return;
    }
    const deployed = await run('启用另一条宠物犬看护', 'deploy-guard', () => deps.deployTravelDog(guard.id));
    if (!deployed) return;
    summary.guard++;
    tlog(`已让「${guard.name || guard.id}」接替看护`, 'success', { action: 'deploy-guard', dogId: guard.id });
}

let travelAutomation: any = null;
const timerPlans = new WeakMap<object, object>();

/** 单轮定时器回调：注入账号 worker 进程内的旅行服务。 */
async function runTravelTick(isReady: () => boolean): Promise<any> {
    const { log } = require('../utils/utils');
    if (!isReady()) return;
    const { getAutomation } = require('../models/store');
    const { runExclusiveAutomationTask } = require('./automation-lock');
    if (!isTravelAutomationEnabled(getAutomation())) return;
    if (!travelAutomation) {
        const service = require('./activity-center');
        const { getServerTimeSec } = require('../utils/utils');
        const skipLogged = new Map<string, string>();
        const memory: TravelTickMemory = {};
        const collections = require('./collections');
        travelAutomation = (config: any) => runTravelAutomation(config, {
            skipLogged, memory,
            getTravelCardInbox: () => service.getTravelCardInbox(),
            claimTravelCardGift: (message: string) => service.claimTravelCardGift(undefined, message),
            getBookProgress: () => service.getBookProgress(),
            claimBookProgressReward: (target: number) => service.claimBookProgressReward(undefined, target),
            getTravelActivationCandidates: () => collections.getTravelActivationCandidates(),
            activateCollection: (input: any) => collections.upgradeCollection(input),
            claimCollectionRewards: () => collections.claimCollectionRewards(),
            getTravelInvites: () => service.getTravelInvites(),
            canInvite: (uid: string) => {
                const current = getAutomation();
                return isReady() && current.travel_auto_invite === true && allowedUids(current.travel_auto_invite_uids).includes(uid);
            },
            sendTravelInvite: (uid: string) => service.sendTravelInvite(undefined, uid),
            claimTravelInitialItem: () => service.claimTravelInitialItem(),
            getTravelActivity: (includeLoadout: boolean) => service.getTravelAutomationState(includeLoadout),
            getTravelPass: () => service.getTravelPass(),
            claimTravelLetter: () => service.claimTravelLetter(),
            claimTravelSettle: () => service.claimTravelSettle(),
            claimTravelPass: () => service.claimTravelPass(),
            buyTravelFood: (goodsId: unknown, count: unknown) => service.buyTravelFood(undefined, goodsId, count),
            placeTravelItem: (input: any) => service.placeTravelItem(undefined, { ...input, allowAutoSettle: config.travel_auto_claim_settle === true }),
            withdrawTravelDog: () => service.withdrawTravelDog(),
            deployTravelDog: (dogId: unknown) => service.deployTravelDog(undefined, dogId),
            getServerTimeSec,
            log,
        });
    }
    return runExclusiveAutomationTask('travel', async () => {
        if (!isReady()) return;
        try {
            return await travelAutomation(getAutomation() || {});
        } catch (error: any) {
            log('活动', `宠物旅行自动化本轮异常: ${error?.message || error}`, {
                module: 'activity', event: '宠物旅行自动', result: 'error',
            });
        }
    });
}

/**
 * 只保留一个待执行任务，取到点唤醒与 10 分钟保底中较早者。
 * 上一轮结束后才挂下一次，避免临近到期时定时巡查与额外唤醒连续发出请求。
 */
function scheduleTravelChecks(scheduler: any, deps: any): void {
    const enabled = () => deps.isReady() && isTravelAutomationEnabled(deps.getAutomation());
    if (!enabled()) {
        timerPlans.delete(scheduler);
        scheduler.clear('travel_initial');
        scheduler.clear('travel_interval');
        return;
    }
    if (timerPlans.has(scheduler) && (scheduler.has('travel_initial') || scheduler.has('travel_interval'))) return;
    const token = {};
    timerPlans.set(scheduler, token);
    const active = () => timerPlans.get(scheduler) === token && enabled();
    const check = async () => {
        if (!active()) return;
        let wakeAt = 0;
        try {
            wakeAt = number((await deps.run())?.nextWakeAtMs);
        } finally {
            // 运行中关闭、重新开启或退出后，原回调不得复活上一轮任务。
            if (active()) {
                const nowMs = number(deps.getServerTimeSec()) * 1000;
                const delay = wakeAt && nowMs > 0
                    ? Math.min(TRAVEL_CHECK_INTERVAL_MS, Math.max(TRAVEL_WAKE_GRACE_MS, wakeAt - nowMs))
                    : TRAVEL_CHECK_INTERVAL_MS;
                scheduler.setTimeoutTask('travel_interval', delay, check);
            }
        }
    };
    scheduler.setTimeoutTask('travel_initial', TRAVEL_INITIAL_DELAY_MS, check);
}

function startTravelTimer(scheduler: any, isReady: () => boolean): void {
    const { getAutomation } = require('../models/store');
    const { getServerTimeSec } = require('../utils/utils');
    scheduleTravelChecks(scheduler, {
        getAutomation, getServerTimeSec, isReady,
        run: () => runTravelTick(isReady),
    });
}

module.exports = {
    runTravelAutomation,
    startTravelTimer,
    isTravelAutomationEnabled,
    rankTravelDogs,
    canTravel,
    canTravelIgnoringGuard,
    canGuard,
    pickTravelFood,
    pickTravelToy,
    isTraveling,
    TRAVEL_AUTOMATION_KEYS,
    TRAVEL_CHECK_INTERVAL_MS,
    travelWakeAtMs,
    scheduleTravelChecks,
    TRAVEL_INITIAL_DELAY_MS,
    CURRENCY_SWITCH,
};
