import type { AutomationConfig } from '../../types/config';

interface RewardJob {
    key: keyof AutomationConfig;
    title: string;
    initialDelay: number;
    interval: number;
    run: (service: any, canRun: () => boolean) => Promise<readonly unknown[]>;
}

// 只登记不涉及购买、消耗或向其他玩家发消息的领奖任务。
const jobs: readonly RewardJob[] = [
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
        const canRun = () => ready() && getAutomation()?.[key] === true;
        if (!canRun()) {
            scheduler.clear(initial);
            scheduler.clear(key);
            continue;
        }
        // 同一账号变更无关设置时保留已有计时，避免反复延后首轮。
        if (scheduler.has(key) || scheduler.has(initial)) continue;
        const tick = async () => {
            if (!canRun()) return;
            try {
                await runExclusive(key, async () => {
                    if (!canRun()) return;
                    const claimed = await job.run(getService(), canRun);
                    if (claimed.length) log('活动', job.title + '已领取 ' + claimed.length + ' 项奖励', {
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
