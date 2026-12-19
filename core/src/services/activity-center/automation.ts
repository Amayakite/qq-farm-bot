import type { AutomationConfig } from '../../types/config';
import { plumBrew } from './seasonal';

const { getServerTimeSec } = require('../../utils/utils');

interface RewardJob {
    key: keyof AutomationConfig;
    consumes?: boolean;
    expiresAt?: number;
    title: string;
    initialDelay: number;
    interval: number;
    run: (service: any, canRun: () => boolean) => Promise<readonly unknown[]>;
}

// 每项活动按账号独立开关，消耗原料的酿造不得借用免费领种开关。
const jobs: readonly RewardJob[] = [
    {
        key: 'plum_auto_claim_seed',
        expiresAt: plumBrew.endTime,
        title: '琼酿换万金',
        initialDelay: 90_000,
        interval: 30 * 60_000,
        run: (service, canRun) => service.runPlumAutomation('seed', canRun),
    },
    {
        key: 'plum_auto_brew_sell',
        expiresAt: plumBrew.endTime,
        title: '黑布林酿造',
        consumes: true,
        initialDelay: 150_000,
        interval: 15 * 60_000,
        run: (service, canRun) => service.runPlumAutomation('brew', canRun),
    },
    {
        key: 'friend_recall_auto_claim',
        title: '故友重逢',
        initialDelay: 210_000,
        interval: 30 * 60_000,
        run: (service, canRun) => service.runFriendRecallAutomation(canRun),
    },
];

interface Dependencies {
    scheduler: {
        has: (name: string) => boolean;
        clear: (name: string) => void;
        setTimeoutTask: (name: string, ms: number, task: () => Promise<void>) => unknown;
        setIntervalTask: (name: string, ms: number, task: () => Promise<void>) => unknown;
    };
    ready: () => boolean;
    nowSec?: () => number;
    getAutomation: () => AutomationConfig;
    getService: () => any;
    runExclusive: (key: string, task: () => Promise<void>) => Promise<void>;
    log: (scope: string, message: string, meta: Record<string, string>) => void;
}

export function syncActivityRewardTimers(deps: Dependencies) {
    const { scheduler, ready, getAutomation, getService, runExclusive, log } = deps;
    for (const job of jobs) {
        const key = job.key;
        const initial = key + '_initial';
        const expired = () => !!job.expiresAt && (deps.nowSec || getServerTimeSec)() >= job.expiresAt;
        const canRun = () => ready() && getAutomation()?.[key] === true && !expired();
        if (!canRun()) {
            scheduler.clear(initial);
            scheduler.clear(key);
            continue;
        }
        // 同一账号变更无关设置时保留已有计时，避免反复延后首轮。
        if (scheduler.has(key) || scheduler.has(initial)) continue;
        const tick = async () => {
            if (expired()) {
                scheduler.clear(key);
                return;
            }
            if (!canRun()) return;
            try {
                await runExclusive(key, async () => {
                    if (!canRun()) return;
                    const claimed = await job.run(getService(), canRun);
                    if (claimed.length) log('活动', job.title + (job.consumes ? '已执行 ' + claimed.length + ' 步' : '已领取 ' + claimed.length + ' 项奖励'), {
                        module: 'activity', event: job.title, result: 'ok',
                    });
                });
            } catch {
                log('活动', job.title + '本轮检查未完成，请在活动页核对奖励', {
                    module: 'activity', event: job.title, result: 'error',
                });
            }
        };
        // 与其他活动错开首轮和后续巡检，所有任务都由当前账号的调度器清理。
        scheduler.setTimeoutTask(initial, job.initialDelay, async () => {
            if (!canRun()) return;
            scheduler.setIntervalTask(key, job.interval, tick);
            await tick();
        });
    }
}
