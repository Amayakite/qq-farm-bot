import type { ActivityWindow } from '../../config/sell-conditions';
import { periodFor } from './seasonal';

// 这类活动只能从当前账号的场景 List 确认入口。公共时间表不代表玩家资格。
const editions = [
    { group: '2026122900', child: '2026122901', type: 34, name: '餐厅相聚', detail: reunion,
        start: '2026-12-28T10:00:00+08:00', end: '2027-01-04T00:00:00+08:00' },
    { group: '2026123100', child: '2026123101', type: 30, name: '新手红包', detail: packet,
        start: '2026-12-28T10:00:00+08:00', end: '2027-01-04T00:00:00+08:00' },
    { group: '2027010100', child: '2027010101', type: 37, name: '年度报告', detail: annual,
        start: '2026-12-31T10:00:00+08:00', end: '2027-01-08T00:00:00+08:00' },
];

function extra(node: any) {
    const raw = node.activity.extra;
    if (!raw?.length || raw.length > 65536) return;
    try { return JSON.parse(Buffer.from(raw).toString('utf8')); } catch { return; }
}

function annual(node: any) {
    if (extra(node)?.uid === 'AnnualReportStartUI') {
        return { summary: '在小游戏内查看你的年度报告', paragraphs: ['打开小游戏的活动中心，进入「年度报告」查看个人回顾。面板仅读取入口状态。'] };
    }
}

function packet(node: any) {
    const tasks = node.task?.tasks;
    const task = tasks?.length === 1 && tasks[0];
    const progress = Number(task?.progress);
    const target = Number(task?.target);
    const confirmed = task && Number(task.task_id) > 0 && Object.hasOwn(task, 'progress')
        && Number.isSafeInteger(progress) && progress >= 0 && Number.isSafeInteger(target) && target > 0;
    return {
        summary: confirmed ? `红包任务进度 ${progress} / ${target}` : '在小游戏内查看红包任务',
        paragraphs: ['请在小游戏内确认参与资格和领取结果。任务进度不代表已领取红包。'],
    };
}

// 仅提取已知规则里的数字，不把玩家信息、富文本或活动配置透传给前端。
function reunion(node: any) {
    const payload = extra(node);
    if (payload?.uid !== 'RestaurantReunionUI') return;
    function extract(lines: unknown, pattern: RegExp) {
        if (!Array.isArray(lines) || lines.length > 80) return;
        const matches = lines.flatMap(line => typeof line === 'string' && line.length < 2048
            ? [...line.replace(/<[^>]{1,100}>|\s/g, '').matchAll(pattern)] : []);
        if (matches.length === 1) return matches[0].slice(1);
    }
    const tips = payload.tips?.txt;
    const tiers = extract(tips, /共有([1-9]\d{0,2})档相聚任务[，,]每档任务可最多各完成([1-9]\d{0,2})次/g);
    const daily = extract(tips, /活跃玩家每日可获取相聚互动礼包([1-9]\d{0,2})次/g);
    const bonus = extract(payload.buffTips?.txt, /新手与回归农场主每日相聚互动礼包获取上限为([1-9]\d{0,2})次/g);
    const delay = extract(tips, /成功回归的玩家进入([1-9]\d{0,2})天冷却期/g);
    const paragraphs = [];
    if (daily) paragraphs.push(`活跃玩家每天最多获得 ${daily[0]} 次相聚互动礼包。`);
    if (bonus) paragraphs.push(`新手与回归农场主每天最多获得 ${bonus[0]} 次相聚互动礼包。`);
    if (delay) paragraphs.push(`成功回归后有 ${delay[0]} 天冷却期。`);
    return {
        summary: tiers ? `${tiers[0]} 档相聚任务 · 每档最多 ${tiers[1]} 次` : '在小游戏内参与餐厅相聚',
        paragraphs: paragraphs.length ? paragraphs : ['请在小游戏内查看相聚任务和每日礼包上限。'],
    };
}

export function gameEventRows<T extends ActivityWindow>(windows: T[], groups: any[], now: number) {
    const ids = new Set(editions.flatMap(entry => [entry.group, entry.child]));
    const rows: Array<ActivityWindow & { gameSummary?: string; instanceId?: string; rules?: { title: string; paragraphs: string[] }; rulesSource?: string; type?: string }> =
        windows.filter(row => !ids.has(row.id));
    if (!Array.isArray(groups)) return rows;
    for (const spec of editions) {
        const parents = groups.filter(group => String(group?.activity?.activity_id) === spec.group);
        const parent = parents.length === 1 && parents[0];
        if (!Array.isArray(parent?.children) || Number(parent.activity.field_20) !== 1) continue;
        const children = parent.children.filter((node: any) => String(node?.activity?.activity_id) === spec.child);
        const node = children.length === 1 && children[0];
        const head = node?.activity;
        if (!head || Number(head.field_20) !== 1 || Number(head.type) !== spec.type
            || (Number(head.group_id) && String(head.group_id) !== spec.group)) continue;
        const defaults = { beginTime: Date.parse(spec.start) / 1000, endTime: Date.parse(spec.end) / 1000 };
        const groupTime = periodFor(parent.activity, defaults);
        const childTime = periodFor(head, groupTime);
        const beginTime = Math.max(groupTime.beginTime, childTime.beginTime);
        const endTime = Math.min(groupTime.endTime, childTime.endTime);
        if (now < beginTime || now >= endTime) continue;
        const detail = spec.detail(node);
        if (!detail) continue;
        rows.push({
            id: spec.child, instanceId: spec.child, type: String(spec.type), name: spec.name, beginTime, endTime,
            gameSummary: detail.summary, rules: { title: spec.name, paragraphs: detail.paragraphs }, rulesSource: 'supplement',
        });
    }
    return rows;
}
