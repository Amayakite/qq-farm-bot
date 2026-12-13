import WebSocket from 'ws';

/** Only a matching PONG confirms that this scan's registration reached the server. */
export function wsPing(url: string, payload: string, timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
        if (new URL(url).protocol !== 'wss:') throw new Error('Insecure registration endpoint');
        const socket = new WebSocket(url, { handshakeTimeout: timeoutMs, maxPayload: 64 * 1024, perMessageDeflate: false });
        const expected = Buffer.from(payload);
        const timer = setTimeout(() => finish(new Error('WebSocket registration timed out')), timeoutMs);
        let settled = false;
        function finish(error?: Error) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            socket.terminate();
            if (error) reject(error);
            else resolve();
        }
        socket.on('error', finish);
        socket.once('close', () => finish(new Error('Connection closed before registration')));
        socket.once('open', () => socket.ping(expected, true, error => { if (error) finish(error); }));
        socket.on('pong', data => { if (expected.equals(data)) finish(); });
    });
}
