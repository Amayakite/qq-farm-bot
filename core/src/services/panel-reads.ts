// The account worker owns this cache. It never retains a completed response.
export function createPanelReads(maxActive = 3, maxWaiting = 20, waitMs = 5000) {
    let active = 0;
    const waiting = new Set<() => void>();
    const requests = new Map<string, Promise<unknown>>();

    async function execute<T>(read: () => Promise<T>): Promise<T> {
        if (active < maxActive) active++;
        else {
            if (waiting.size >= maxWaiting) throw new Error('面板请求队列已满，请稍后重试');
            await new Promise<void>((resolve, reject) => {
                const proceed = () => { clearTimeout(timer); resolve(); };
                const timer = setTimeout(() => {
                    waiting.delete(proceed);
                    reject(new Error('面板请求超时，请稍后重试'));
                }, waitMs);
                waiting.add(proceed);
            });
        }
        try { return await read(); }
        finally {
            const next = waiting.values().next().value;
            if (next) {
                waiting.delete(next);
                next();
            } else active--;
        }
    }

    return function run<T>(key: string, read: () => Promise<T>): Promise<T> {
        const current = requests.get(key);
        if (current) return current as Promise<T>;
        const pending = execute(read).finally(() => requests.delete(key));
        requests.set(key, pending);
        return pending;
    };
}

export const runPanelRead = createPanelReads();
