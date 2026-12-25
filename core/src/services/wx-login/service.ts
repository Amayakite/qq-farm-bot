import crypto from 'node:crypto';
import { getNativeWxLoginCode } from './native-protocol';
import { CookieJar, numericCode } from './channels/http';
import { loginBufferValue, parseTokenResponse } from './channels/credentials';
import { getChannel, isChannelAvailable } from './channels/registry';
import type { ChannelCredential, ChannelId, ScanChannel } from './channels/types';
import { ChannelExchangeError } from './channels/types';
import { GuidRegistrationError } from './channels/ws';

/** Only fixed categories enter task logs. Keep callback parameters and response bodies private. */
export function channelFailureType(error: unknown, phase: 'qr' | 'authorization'): string {
    if (error instanceof GuidRegistrationError) return 'wx_guid_' + error.reason;
    if (error instanceof ChannelExchangeError) {
        if (error.stage === 'guid_register') return 'wx_guid_failed';
        if (error.stage === 'oauth_callback') {
            if (/HTTP 403\b/.test(error.message)) return 'wx_callback_forbidden';
            if (/missing snsapi_runtime_pcsdk scope/.test(error.message)) return 'wx_callback_scope';
            if (/callback did not provide/.test(error.message)) return 'wx_callback_incomplete';
            return 'wx_callback_failed';
        }
        if (error.stage === 'login_buffer') {
            if (/unexpected host app id/.test(error.message)) return 'wx_host_mismatch';
            return error.code != null ? 'wx_buffer_rejected' : 'wx_buffer_failed';
        }
    }
    return phase === 'qr' ? 'wx_qr_failed' : 'wx_authorization_failed';
}

export function describeChannelError(channel: ScanChannel, error: unknown): string {
    // Never expose upstream response text, URLs, OAuth codes or cookies to clients.
    if (error instanceof ChannelExchangeError) {
        if (error.stage === 'guid_register') {
            if (error instanceof GuidRegistrationError && error.reason === 'unexpected_pong')
                return channel.label + '扫码网关返回了无法识别的应答，请切换渠道';
            if (error instanceof GuidRegistrationError && error.reason === 'timeout')
                return channel.label + '扫码网关响应超时，请重新获取二维码或切换渠道';
            return channel.label + '扫码网关连接中断，请重新获取二维码或切换渠道';
        }
        if (error.stage === 'oauth_callback' && /missing snsapi_runtime_pcsdk scope/.test(error.message))
            return channel.label + '未获得小游戏授权，请重新扫码并确认授权';
        if (error.stage === 'oauth_callback' && /callback did not provide/.test(error.message))
            return channel.label + '返回的授权信息不完整，请重新扫码或切换渠道';
        if (error.stage === 'oauth_callback' && /state is invalid/i.test(error.message)) return channel.label + '状态校验失败，请重新打开二维码';
        if (/HTTP 403/.test(error.message)) return channel.label + '暂时拒绝授权，请切换扫码渠道';
        if (error.stage === 'login_buffer') return channel.label + '未能获取登录授权，请重新扫码';
    }
    return channel.label + '扫码服务暂不可用，请稍后重试或切换渠道';
}

const QR_IMAGE_BASE = 'https://open.weixin.qq.com/connect/qrcode/';
const QR_POLL_URL = 'https://long.open.weixin.qq.com/connect/l/qrconnect';
const CALLBACK_URL = 'https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_oauth';
const LOGIN_BUFFER_URL = 'https://yybadaccess.3g.qq.com/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth';
const REFRESH_TOKEN_URL = 'https://yybadaccess.3g.qq.com/pc_yyb_auth/pcyyb_refresh_token_auth';
const USER_INFO_URL = 'https://yybadaccess.3g.qq.com/pc_yyb/pcyyb_get_user_info';
const OAUTH_APP_ID = 'wxd44977328b36e647';
const USER_AGENT = 'Mozilla/5.0';
const LOGIN_BUFFER_ACCESS_KEY = 'wgrdg373hy26ww2';

export type ScanStatus = 'waiting' | 'scanned' | 'authorized' | 'cancelled' | 'expired';

export interface WxLoginSession {
    releaseGuid?: () => void;
    cookies: Map<string, string>;
    uuid: string;
    oauthCode?: string;
    openid?: string;
    nickname?: string;
    loginBuffer?: string;
    refreshToken?: string;
    accessToken?: string;
    channel?: ChannelId;
    state?: string;
    jar?: CookieJar;
    providerData?: Record<string, any>;
    hostAppId?: string;
}

export interface WxCredentials {
    openid: string;
    loginBuffer: string;
    refreshToken: string;
    accessToken: string;
    provider?: ChannelId;
    providerData?: Record<string, any>;
    hostAppId?: string;
}

interface HttpResult {
    status: number;
    body: Buffer;
    headers: Headers;
}

function cookieHeader(cookies: Map<string, string>): string {
    return Array.from(cookies, ([name, value]) => `${name}=${value}`).join('; ');
}

function storeCookies(cookies: Map<string, string>, headers: Headers): void {
    const headerValue = headers.get('set-cookie');
    const values = typeof (headers as any).getSetCookie === 'function'
        ? (headers as any).getSetCookie()
        : headerValue ? [headerValue] : [];
    for (const value of values) {
        const pair = value.split(';', 1)[0].trim();
        const separator = pair.indexOf('=');
        if (separator > 0) cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
    }
}

async function request(url: string, cookies: Map<string, string>, init: RequestInit = {}, timeout = 35_000, signal?: AbortSignal): Promise<HttpResult> {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
        let currentUrl = url;
        let method = init.method || 'GET';
        let body = init.body;
        for (let redirects = 0; redirects <= 5; redirects++) {
            const headers = new Headers(init.headers);
            headers.set('User-Agent', USER_AGENT);
            if (cookies.size) headers.set('Cookie', cookieHeader(cookies));
            const response = await fetch(currentUrl, { ...init, method, body, headers, redirect: 'manual', signal: controller.signal });
            storeCookies(cookies, response.headers);
            const location = response.headers.get('location');
            if (response.status < 300 || response.status >= 400 || !location) {
                return { status: response.status, body: Buffer.from(await response.arrayBuffer()), headers: response.headers };
            }
            const destination = new URL(location, currentUrl);
            if (destination.origin !== new URL(url).origin) throw new Error('Unexpected redirect during WeChat login');
            currentUrl = destination.toString();
            if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
                method = 'GET';
                body = undefined;
            }
        }
        throw new Error('Too many redirects while contacting WeChat');
    } finally {
        signal?.removeEventListener('abort', abort);
        clearTimeout(timer);
    }
}

function requiredCookie(cookies: Map<string, string>, name: string): string {
    const value = cookies.get(name);
    if (!value) throw new Error(`WeChat OAuth callback did not provide ${name}`);
    return value;
}

/**
 * Keep the OAuth callback parser as a fallback. The authoritative profile is
 * fetched from pcyyb_get_user_info after the login buffer is issued.
 */
function extractNickname(body: Buffer): string | undefined {
    let callbackData: unknown;
    try {
        callbackData = JSON.parse(body.toString('utf8'));
    } catch {
        return undefined;
    }

    if (!callbackData || typeof callbackData !== 'object') return undefined;
    let userInfo = (callbackData as Record<string, unknown>).user_info;
    if (typeof userInfo === 'string') {
        try {
            userInfo = JSON.parse(userInfo);
        } catch {
            return undefined;
        }
    }
    if (!userInfo || typeof userInfo !== 'object') return undefined;

    const info = userInfo as Record<string, unknown>;
    for (const key of ['nickname', 'nick_name', 'nickName']) {
        const value = info[key];
        if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return undefined;
}

function extractUserInfoNickname(data: unknown): string | undefined {
    if (!data || typeof data !== 'object') return undefined;
    const info = data as Record<string, unknown>;
    for (const key of ['nick_name', 'nickname', 'nickName']) {
        const value = info[key];
        if (typeof value === 'string' && value.trim()) return value.trim();
    }

    // Some responses wrap the profile in user_info; the Go endpoint normally
    // returns nick_name at the top level, but accepting both keeps parsing
    // compatible with deployed response variants.
    let nested = info.user_info;
    if (typeof nested === 'string') {
        try {
            nested = JSON.parse(nested);
        } catch {
            nested = undefined;
        }
    }
    return extractUserInfoNickname(nested);
}

async function fetchUserInfo(
    cookies: Map<string, string>,
    openid: string,
    accessToken: string,
): Promise<unknown> {
    const timestamp = String(Date.now());
    const nonce = String(crypto.randomInt(0, 10000));
    const requestId = String(crypto.randomInt(1000, 10000));
    const signature = crypto.createHash('md5').update(`${timestamp}${nonce}`).digest('hex');
    const response = await request(USER_INFO_URL, cookies, {
        headers: {
            'Ual-Access-Access-Token': accessToken,
            'Ual-Access-Login-Type': '2',
            'Ual-Access-Openid': openid,
            'Ual-Access-Businessid': 'pc_yyb',
            'Ual-Access-Guid': 'web',
            'Ual-Access-Nonce': nonce,
            'Ual-Access-Requestid': requestId,
            'Ual-Access-Signature': signature,
            'Ual-Access-Timestamp': timestamp,
        },
    });
    if (response.status < 200 || response.status >= 300) {
        throw new Error(`Unable to obtain WeChat user info (HTTP ${response.status})`);
    }
    return JSON.parse(response.body.toString('utf8'));
}

// The OAuth poll endpoint returns either JS assignments or a JSON object.
// Read only complete known fields. Never evaluate a response as JavaScript.
function pollFields(raw: string): { status: number | null; code?: string } {
    const body = raw.trim();
    if (body.startsWith('{')) {
        let parsed: any;
        try { parsed = JSON.parse(body); }
        catch { throw new Error('Unrecognized WeChat QR polling response'); }
        return { status: numericCode(parsed?.wx_errcode), code: parsed?.wx_code };
    }
    const values = new Map<string, string>();
    for (const line of body.split(/[;\r\n]+/)) {
        const match = /^\s*(?:window\s*\.\s*)?(wx_errcode|wx_code)\s*=\s*(?:(["'])([^"']*)\2|(\d+))\s*$/.exec(line);
        if (!match) continue;
        const [, field, , quoted, number] = match;
        if (values.has(field) || (field === 'wx_code' && quoted == null))
            throw new Error('Ambiguous WeChat QR polling response');
        values.set(field, quoted ?? number);
    }
    return { status: numericCode(values.get('wx_errcode')), code: values.get('wx_code') };
}

export class WxLoginService {
    async createQrSession(channelId: ChannelId = 'appstore', signal?: AbortSignal): Promise<{ session: WxLoginSession; qr: Buffer }> {
        const cookies = new Map<string, string>();
        if (!isChannelAvailable(channelId)) throw new Error('微信扫码渠道不可用');
        const channel = getChannel(channelId);
        const spec = await channel.buildOAuth(signal);
        try {
            signal?.throwIfAborted();
            const page = await request(spec.url, cookies, {}, undefined, signal);
            if (page.status < 200 || page.status >= 300) throw new Error(`Unable to create WeChat QR session (HTTP ${page.status})`);
            const uuid = /\/connect\/qrcode\/([^"'<>?#/\s]+)/.exec(page.body.toString('utf8'))?.[1];
            if (!uuid) throw new Error('Unable to parse the WeChat QR session');
            const qr = await request(`${QR_IMAGE_BASE}${encodeURIComponent(uuid)}`, cookies, {}, undefined, signal);
            if (qr.status < 200 || qr.status >= 300) throw new Error(`Unable to download WeChat QR image (HTTP ${qr.status})`);
            return { session: { cookies, uuid, releaseGuid: spec.release, channel: channel.id, state: spec.state, jar: new CookieJar() }, qr: qr.body };
        } catch (error) {
            spec.release?.();
            throw error;
        }
    }

    async poll(session: WxLoginSession, signal?: AbortSignal): Promise<ScanStatus> {
        if (session.oauthCode) return 'authorized';
        const params = new URLSearchParams({ uuid: session.uuid, _: String(Date.now()) });
        const response = await request(`${QR_POLL_URL}?${params}`, session.cookies, {}, 35_000, signal);
        if (response.status < 200 || response.status >= 300) throw new Error(`WeChat QR polling failed (HTTP ${response.status})`);
        const { status, code } = pollFields(response.body.toString('utf8'));
        if (status === 408) return 'waiting';
        if (status === 404) return 'scanned';
        if (status === 403) return 'cancelled';
        if (status === 402) return 'expired';
        if (status === 405) {
            if (typeof code !== 'string' || !code.trim() || /[\s\x00-\x1f]/.test(code.trim()))
                throw new Error('WeChat authorization response did not include a code');
            session.oauthCode = code.trim();
            return 'authorized';
        }
        throw new Error('Unrecognized WeChat QR polling response');
    }

    async confirm(session: WxLoginSession): Promise<{ openid: string; loginBuffer: string }> {
        if (!session.oauthCode) throw new Error('Waiting for scan authorization');
        if (session.channel) {
            if (!session.state || !session.jar) throw new Error('微信授权会话无效，请重新扫码');
            const credential = await getChannel(session.channel).exchange(session.oauthCode, { jar: session.jar, state: session.state })
                .finally(() => session.releaseGuid?.());
            if (credential.provider !== session.channel || credential.hostAppId !== getChannel(session.channel).hostAppId)
                throw new ChannelExchangeError(session.channel, 'login_buffer', 'unexpected host app id');
            session.openid = credential.openid;
            session.nickname = credential.nickname;
            session.loginBuffer = credential.loginBuffer;
            session.refreshToken = credential.refreshToken;
            session.accessToken = credential.accessToken;
            session.providerData = credential.providerData;
            session.hostAppId = credential.hostAppId;
            return { openid: credential.openid, loginBuffer: credential.loginBuffer };
        }
        const params = new URLSearchParams({ login_type: 'WX', code: session.oauthCode, state: 'web' });
        const callback = await request(`${CALLBACK_URL}?${params}`, session.cookies);
        if (callback.status < 200 || callback.status >= 400) throw new Error(`WeChat authorization callback failed (HTTP ${callback.status})`);
        const nickname = extractNickname(callback.body);
        const openid = requiredCookie(session.cookies, 'openid');
        const accessToken = requiredCookie(session.cookies, 'accesstoken');
        const refreshToken = session.cookies.get('refreshtoken') || '';
        const payload = JSON.stringify({ extInfo: { listS: { unionid: { value: [openid] }, user_id: { value: [openid] }, access_token: { value: [accessToken] } }, listI: { user_type: { value: [0] } } } });
        const timestamp = String(Date.now());
        const nonce = String(crypto.randomInt(1000, 10000));
        const signature = crypto.createHash('md5').update(`${payload}${timestamp}${LOGIN_BUFFER_ACCESS_KEY}${nonce}`).digest('hex');
        const response = await request(LOGIN_BUFFER_URL, session.cookies, {
            method: 'POST', body: payload,
            headers: { 'Content-Type': 'application/json', 'Ual-Access-Businessid': 'pc_yyb_auth', 'Ual-Access-Timestamp': timestamp, 'Ual-Access-Nonce': nonce, 'Ual-Access-Signature': signature },
        });
        if (response.status < 200 || response.status >= 300) throw new Error(`Unable to obtain WeChat login buffer (HTTP ${response.status})`);
        const data = JSON.parse(response.body.toString('utf8'));
        const loginBuffer = numericCode(data?.code) === 0 ? loginBufferValue(data) : '';
        if (typeof loginBuffer !== 'string' || !loginBuffer) throw new Error('WeChat login buffer response is invalid');
        let userInfoNickname: string | undefined;
        try {
            const userInfo = await fetchUserInfo(session.cookies, openid, accessToken);
            userInfoNickname = extractUserInfoNickname(userInfo);
        } catch {
            // The Go implementation treats profile lookup as best effort.
        }
        session.releaseGuid?.();
        session.releaseGuid = undefined;
        session.cookies.clear();
        session.openid = openid;
        session.nickname = userInfoNickname || nickname;
        session.loginBuffer = loginBuffer;
        session.refreshToken = refreshToken;
        session.accessToken = accessToken;
        return { openid, loginBuffer };
    }

    async issueCode(session: WxLoginSession, appId: string): Promise<string> {
        if (!session.loginBuffer) throw new Error('WeChat login session has not been confirmed');
        return getNativeWxLoginCode(session.loginBuffer, appId);
    }

    /** Renew the rolling OAuth token, persisting it before requesting the next login buffer. */
    async refreshCredentials(credentials: WxCredentials, onRotated: (value: WxCredentials) => void): Promise<WxCredentials> {
        if (!credentials.openid || !credentials.refreshToken) throw new Error('微信授权凭据不完整，请重新扫码');
        if (credentials.provider && (credentials.hostAppId || credentials.provider !== 'appstore')) {
            const channel = getChannel(credentials.provider);
            if (credentials.provider !== channel.id || !channel.canRefresh || !channel.refresh) throw new Error('该扫码渠道不支持自动恢复');
            if (credentials.hostAppId && credentials.hostAppId !== channel.hostAppId) throw new Error('微信授权渠道不匹配');
            const input: ChannelCredential = { ...credentials, provider: channel.id, unionid: '', nickname: '',
                loginType: 'WX', expiresAt: 0, expiresIn: 0, observedAt: Date.now(), hostAppId: credentials.hostAppId || channel.hostAppId };
            let rotated = false;
            try {
                const result = await channel.refresh(input, { jar: new CookieJar(), state: '', onRotated(value) {
                    if (value.openid !== credentials.openid) throw new Error('微信授权身份不匹配');
                    onRotated(value); rotated = true;
                } });
                if (result.openid !== credentials.openid) throw new Error('微信授权身份不匹配');
                return result;
            } catch (error: any) {
                if (rotated && error instanceof Error && !/unexpected (user identity|host app id)/.test(error.message))
                    Object.assign(error, { wxLoginBufferFailed: true });
                throw error;
            }
        }
        const signedPost = async (url: string, payload: string, cookies: Map<string, string>) => {
            const timestamp = String(Date.now());
            const nonce = String(crypto.randomInt(1000, 10000));
            const signature = crypto.createHash('md5').update(`${payload}${timestamp}${LOGIN_BUFFER_ACCESS_KEY}${nonce}`).digest('hex');
            const response = await request(url, cookies, { method: 'POST', body: payload, headers: {
                'Content-Type': 'application/json', 'Ual-Access-Businessid': 'pc_yyb_auth',
                'Ual-Access-Timestamp': timestamp, 'Ual-Access-Nonce': nonce, 'Ual-Access-Signature': signature,
            } });
            if (response.status < 200 || response.status >= 300) throw new Error(`微信授权服务请求失败 (HTTP ${response.status})`);
            const data = JSON.parse(response.body.toString('utf8'));
            const code = numericCode(data?.code);
            if (code !== 0) throw Object.assign(new Error('微信授权服务拒绝请求'), {
                wxStage: url === LOGIN_BUFFER_URL ? 'login_buffer' : 'refresh_token', wxCode: code,
            });
            return data;
        };
        const body = JSON.stringify({ userInfo: { openId: credentials.openid, refreshToken: credentials.refreshToken, accessToken: credentials.accessToken, loginType: 'WX' } });
        const rotated = await signedPost(REFRESH_TOKEN_URL, body, new Map());
        const info = parseTokenResponse(rotated);
        if (info.openid && info.openid !== credentials.openid) throw new Error('微信授权身份不匹配');
        const accessToken = info.accessToken;
        const refreshToken = info.refreshToken || credentials.refreshToken;
        if (!accessToken) throw new Error('微信授权服务未返回新凭据');
        const next = { ...credentials, accessToken, refreshToken };
        onRotated(next);
        const cookies = new Map([['openid', credentials.openid], ['accesstoken', accessToken], ['refreshtoken', refreshToken]]);
        const bufferBody = JSON.stringify({ extInfo: { listS: { unionid: { value: [credentials.openid] }, user_id: { value: [credentials.openid] }, access_token: { value: [accessToken] } }, listI: { user_type: { value: [0] } } } });
        try {
            const response = await signedPost(LOGIN_BUFFER_URL, bufferBody, cookies);
            const loginBuffer = loginBufferValue(response);
            if (typeof loginBuffer !== 'string' || !loginBuffer) throw new Error('微信授权服务未返回登录凭据');
            return { ...next, loginBuffer };
        } catch (error: any) {
            // The new refresh token is already stored. Distinguish this stage from
            // an invalid refresh token so recovery can try the previous buffer.
            throw Object.assign(error instanceof Error ? error : new Error('微信登录凭据获取失败'), { wxLoginBufferFailed: true });
        }
    }

    destroy(session: WxLoginSession): void {
        session.releaseGuid?.();
        session.releaseGuid = undefined;
        session.cookies.clear();
        session.jar?.clear();
        session.state = undefined;
        session.hostAppId = undefined;
        session.providerData = undefined;
        session.oauthCode = undefined;
        session.openid = undefined;
        session.nickname = undefined;
        session.loginBuffer = undefined;
        session.refreshToken = undefined;
        session.accessToken = undefined;
    }
}
