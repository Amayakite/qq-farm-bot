import type { ActivityWindow } from '../../config/sell-conditions';

const MAX_LINES = 8;
const MAX_CHARS = 200;
const MAX_BYTES = 64 * 1024;

export interface Rules {
    title: string;
    paragraphs: string[];
}

interface Details {
    type?: string;
    rules?: Rules;
    rulesSource?: 'activity' | 'group' | 'child';
}

function cleanText(value: string): string[] {
    // 解析游戏富文本的换行、颜色和字号标签。隐藏内容、链接、配置片段等均不下发。
    if (value.length > 4096 || /<(?:script|style|iframe|object|svg)\b/i.test(value)) return [];
    return value
        .replace(/<br\s*\/?>|<\/p>/gi, '\n')
        .replace(/<[^<>]{1,200}>/g, '')
        .replace(/&nbsp;|&#160;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
        .split(/\r?\n/, 24)
        .map(line => line.replace(/\s+/g, ' ').trim())
        .filter(line => /\p{Script=Han}|[a-z]{2,}\s+[a-z]{2,}/iu.test(line)
            && !/[<>\uFFFD{}]|&(?:lt|gt|#)|https?:\/\/|(?:javascript|data):|\b(?:open_?id|union_?id|token|access_?token|password|cookie|ticket|secret|session_?key)\b/i.test(line));
}

function limited(value: string, length: number) {
    const chars = Array.from(value);
    return chars.length <= length ? value : chars.slice(0, length - 1).join('') + '…';
}

/** extra 还会包含资源、配置和玩家数据。只读取已知说明字段，禁止遍历并拼接任意对象。 */
export function activityRules(extra: unknown): Rules | undefined {
    if (!(typeof extra === 'string' || extra instanceof Uint8Array) || !extra.length || extra.length > MAX_BYTES) return;
    const raw = (typeof extra === 'string' ? extra : Buffer.from(extra).toString('utf8')).trim();
    if (!raw || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFD]/.test(raw)) return;
    let title = '';
    let values: unknown[];
    try {
        const content = JSON.parse(raw);
        if (!content || typeof content !== 'object' || Array.isArray(content)) return;
        const heading = content.tips?.title ?? content.rules?.title;
        if (typeof heading === 'string') title = limited(cleanText(heading)[0] || '', 40);
        values = [
            content.tips?.txt, content.tips?.text, content.buffTips?.txt,
            content.rules?.txt, content.rules?.paragraphs, content.rules,
            content.description, content.desc,
        ];
    } catch {
        // 部分版本直接下发中文段落。疑似截断的 JSON 不做文本兜底。
        if (/^[{["]/.test(raw) || !/\p{Script=Han}/u.test(raw)) return;
        values = [raw];
    }
    const lines = new Set<string>();
    for (const value of values) {
        for (const item of Array.isArray(value) ? value.slice(0, 24) : [value]) {
            if (typeof item !== 'string') continue;
            for (const line of cleanText(item)) {
                if (line !== title) lines.add(limited(line, MAX_CHARS));
                if (lines.size === MAX_LINES) return { title, paragraphs: [...lines] };
            }
        }
    }
    if (lines.size) return { title, paragraphs: [...lines] };
}

function positiveId(value: unknown) {
    const id = String(value || '');
    return /^[1-9]\d{0,18}$/.test(id) ? id : '';
}

/** 先用活动自身说明，再查所在组。仅当组内唯一子活动有说明时才将其用于整个组。 */
export function withDirectoryDetails<T extends ActivityWindow>(
    windows: readonly T[],
    activities: any[],
): Array<T & Details> {
    const details = new Map<string, Details>();
    for (const group of Array.isArray(activities) ? activities : []) {
        const parent = group?.activity;
        const parentId = positiveId(parent?.activity_id);
        const groupRules = activityRules(parent?.extra);
        const children = Array.isArray(group?.children) ? group.children : [];
        if (parentId) {
            const type = positiveId(parent.type);
            details.set(parentId, { ...(type && { type }), ...(groupRules && { rules: groupRules, rulesSource: 'activity' }) });
        }
        for (const child of children) {
            const head = child?.activity;
            const id = positiveId(head?.activity_id);
            if (!id) continue;
            const own = activityRules(head.extra);
            const rules = own || groupRules;
            const type = positiveId(head.type);
            details.set(id, {
                ...(type && { type }),
                ...(rules && { rules, rulesSource: own ? 'activity' : 'group' }),
            });
            if (parentId && children.length === 1 && own && !groupRules) {
                details.set(parentId, { ...details.get(parentId), rules: own, rulesSource: 'child' });
            }
        }
    }
    return windows.map(window => ({ ...window, ...details.get(window.id) }));
}
