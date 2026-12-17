import { createHash } from 'node:crypto';
import { join } from 'node:path';

const { getDataDir } = require('../config/runtime-paths');
const { readJsonFileStrict, writeJsonFileAtomic } = require('./json-db');
const { getServerTimeSec } = require('../utils/utils');

interface Usage { amount: string; until: number }
export interface Limit { key: string; limit: bigint; until?: number }
export interface Charge extends Limit { amount: bigint }

export function overBudget(): Error {
    return Object.assign(new Error('已达自动操作上限或保留量'), { code: 'AUTOMATION_BUDGET' });
}

// 每个游戏账号由一个 worker 持有写锁。先持久化预扣，只有明确未发出、被拒绝或回执确认后才退还。
export function automationBudget(account = process.env.FARM_ACCOUNT_ID, dir = getDataDir(), now = getServerTimeSec()) {
    if (!account) throw new Error('自动操作缺少账号标识');
    const file = join(dir, 'automation-usage', createHash('sha256').update(account).digest('hex') + '.json');
    const tomorrow = (Math.floor((now + 28800) / 86400) + 1) * 86400 - 28800;
    function read(): Record<string, Usage> {
        const data = readJsonFileStrict(file, () => ({}));
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('自动用量记录无效');
        for (const [key, row] of Object.entries<Usage>(data)) {
            if (!Number.isSafeInteger(row?.until) || !/^\d+$/.test(row.amount)) throw new Error('自动用量记录无效');
            if (row.until <= now) delete data[key];
        }
        return data;
    }
    function remaining(limit: Limit): bigint {
        const used = BigInt(read()[limit.key]?.amount || 0);
        return used < limit.limit ? limit.limit - used : 0n;
    }
    function reserve(charges: Charge[]) {
        const data = read();
        for (const { key, limit, amount, until = tomorrow } of charges) {
            const used = BigInt(data[key]?.amount || 0);
            if (amount <= 0n || used + amount > limit || until <= now) throw overBudget();
            data[key] = { amount: String(used + amount), until };
        }
        writeJsonFileAtomic(file, data, 0, 0o600);
        let closed = false;
        return function settle(actual?: bigint) {
            if (closed) return;
            closed = true;
            if (actual === undefined || charges.every(c => c.amount === actual)) return;
            const latest = read();
            for (const { key, amount } of charges) {
                const row = latest[key];
                if (!row || row.until !== data[key].until || actual < 0n || actual > amount) continue;
                const next = BigInt(row.amount) - amount + actual;
                if (next >= 0n) row.amount = String(next);
            }
            writeJsonFileAtomic(file, latest, 0, 0o600);
        };
    }
    return { remaining, reserve };
}
