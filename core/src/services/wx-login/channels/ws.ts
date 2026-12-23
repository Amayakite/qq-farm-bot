import WebSocket from 'ws';
import { ChannelExchangeError } from './types';

// The subscription gateway replies with this literal instead of echoing the ping.
// Each connection belongs to exactly one registration and sends only one ping.
const GATEWAY_PONG = 'this is a pong from me';

export class GuidRegistrationError extends ChannelExchangeError {
    constructor(readonly reason: 'timeout' | 'unexpected_pong' | 'connection' | 'closed' | 'cancelled') {
        super('appstore', 'guid_register', reason);
    }
}

export function wsPing(url: string, payload: string, timeoutMs: number, signal?: AbortSignal, hold = false): Promise<(() => void) | undefined> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) throw new GuidRegistrationError('cancelled');
        if (new URL(url).protocol !== 'wss:') throw new Error('Insecure registration endpoint');
        const expected = Buffer.from(payload);
        const socket = new WebSocket(url, { maxPayload: 64 * 1024, perMessageDeflate: false });
        // A single deadline covers both the TLS upgrade and the control frame.
        const timer = setTimeout(() => finish('timeout'), timeoutMs);
        let released = false;
        let expiry: ReturnType<typeof setTimeout>;
        const release = () => {
            if (released) return;
            released = true;
            clearTimeout(expiry);
            signal?.removeEventListener('abort', abort);
            socket.terminate();
        };
        const abort = () => settled ? release() : finish('cancelled');
        let settled = false;
        function finish(reason?: GuidRegistrationError['reason']) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (reason || !hold) release();
            if (reason) return reject(new GuidRegistrationError(reason));
            if (!hold) return resolve(undefined);
            expiry = setTimeout(release, 180_000);
            expiry.unref();
            resolve(release);
        }
        signal?.addEventListener('abort', abort, { once: true });
        socket.on('error', () => finish('connection'));
        socket.once('close', () => settled ? release() : finish('closed'));
        socket.once('open', () => {
            if (settled) return;
            socket.once('pong', data => {
                if (expected.equals(data) || data.toString('utf8').trim().toLowerCase() === GATEWAY_PONG) finish();
                else finish('unexpected_pong');
            });
            try {
                socket.ping(expected, true, error => { if (error) finish('connection'); });
            } catch {
                finish('connection');
            }
        });
    });
}
