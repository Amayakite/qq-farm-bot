import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { activityRules, type Rules } from './rules';

const { getDataDir } = require('../../config/runtime-paths');

interface Season { name: string; year: string; description: string }
interface Event {
    name: string;
    description: string;
    question: string;
    answer: string;
    error_tips: string;
    answer_index?: number;
    rules?: Rules;
    quizVersion?: string;
}

function empty() {
    return {
        events: new Map<number, Event>(), seasons: new Map<number, Season>(),
        farm: new Map<string, Rules>(), ranch: new Map<string, Rules>(),
    };
}

function text(value: unknown, limit: number): string {
    if (value == null) return '';
    if (typeof value !== 'string' || value.length > limit || /[<>\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(value)) throw new Error('invalid text');
    return value.trim();
}

// 按编号整条替换，题干、选项、正确答案必须属于同一份资料。名单、库存和活动开放状态不允许写入补充数据。
function parse(raw: string) {
    const input = JSON.parse(raw);
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('invalid document');
    const result = empty();
    for (const key of ['farm', 'ranch', 'events', 'seasons'] as const) {
        const rows = input[key] ?? [];
        if (!Array.isArray(rows) || rows.length > 256) throw new Error('invalid entries');
        const seen = new Set<string>();
        for (const row of rows) {
            const id = String(row?.id ?? '');
            if (!/^[1-9]\d{0,18}$/.test(id) || (typeof row.id !== 'string' && !Number.isSafeInteger(row.id)) || seen.has(id)) {
                throw new Error('invalid id');
            }
            seen.add(id);
            if (key === 'farm' || key === 'ranch') {
                const rules = activityRules(JSON.stringify({ rules: { title: row.title, paragraphs: row.paragraphs } }));
                if (!rules) throw new Error('empty rules');
                result[key].set(id, rules);
                continue;
            }
            const name = text(row.name, 80);
            if (!name || !Number.isSafeInteger(Number(id))) throw new Error('invalid calendar entry');
            const description = text(row.description, 512);
            if (key === 'seasons') {
                result.seasons.set(Number(id), { name, description, year: text(row.year, 12) });
                continue;
            }
            const question = text(row.question, 512);
            const answer = text(row.answer, 2048);
            const options = answer.split(';');
            if (question || answer) {
                if (!question || options.length < 2 || options.length > 10 || options.some(option => !option.trim())) throw new Error('incomplete quiz');
            }
            const index = row.answer_index;
            const answer_index = question && Number.isInteger(index) && index >= 0 && index < options.length ? index : undefined;
            // 更新选项顺序时，即使题目一字没变，也必须让旧选择失效。
            const quizVersion = question
                ? createHash('sha256').update(JSON.stringify([id, question, answer, answer_index])).digest('hex').slice(0, 16)
                : undefined;
            result.events.set(Number(id), {
                name, description, question, answer, answer_index, quizVersion,
                error_tips: text(row.error_tips, 512), rules: activityRules(row.help),
            });
        }
    }
    return result;
}

const defaults = empty();
let cached = defaults;
let currentPath = '';
let signature = '';

// 仅读服务器上的固定文件。每次取目录或节令日历检查一次文件状态，所有账号仅共享公开文案。
export function getActivitySupplement() {
    const dir = join(getDataDir(), 'activity-data');
    const file = join(dir, 'supplement.json');
    if (file !== currentPath) {
        currentPath = file;
        cached = defaults;
        signature = '';
    }
    let next = 'unreadable';
    try {
        const stat = lstatSync(file, { throwIfNoEntry: false });
        if (!stat) {
            signature = '';
            cached = defaults;
            return cached;
        }
        next = [stat.ino, stat.ctimeMs, stat.mtimeMs, stat.size].join('/');
        if (signature === next) return cached;
        if (!stat.isFile() || stat.size > 256 * 1024 || !lstatSync(dir).isDirectory()) throw new Error('invalid file');
        cached = parse(readFileSync(file, 'utf8'));
    } catch {
        if (signature !== next) console.warn('活动补充资料读取失败，继续使用上一次有效资料或内置资料');
    }
    signature = next;
    return cached;
}

export function withSupplementalRules(entries: any[], scene: 'farm' | 'ranch') {
    const notes = getActivitySupplement()[scene];
    if (!notes.size) return entries;
    return entries.map(entry => {
        if (entry.rules) return entry;
        const rules = notes.get(entry.instanceId || entry.id) || notes.get(entry.id);
        return rules ? { ...entry, rules: { ...rules, paragraphs: [...rules.paragraphs] }, rulesSource: 'supplement' } : entry;
    });
}
