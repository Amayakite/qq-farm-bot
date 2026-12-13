export {};

import crypto from 'node:crypto';
import { httpRequest, numericCode, parseJson } from './http';
import { ChannelExchangeError } from './types';
import type { ChannelId } from './types';

const YYB_HOST = 'https://yybadaccess.3g.qq.com';
export const YYB_LOGIN_BUFFER_URL = `${YYB_HOST}/pc_yyb_auth/pcyyb_get_wx_login_buffer_auth`;
export const YYB_REFRESH_URL = `${YYB_HOST}/pc_yyb/pcyyb_refresh_token`;
export const YYB_REFRESH_TOKEN_URL = `${YYB_HOST}/pc_yyb_auth/pcyyb_refresh_token_auth`;
export const YYB_CHECK_LOGIN_URL = `${YYB_HOST}/pc_yyb/pcyyb_check_login`;
export const SYZS_REFRESH_URL = `${YYB_HOST}/v3/syzs_refresh_token`;
export const SYZS_CHECK_LOGIN_URL = `${YYB_HOST}/v3/syzs_check_login`;
/** pc_yyb_auth 业务头使用的签名口令（公开脚本常量，不是用户凭据）。 */
export const AUTH_ACCESS_KEY = 'wgrdg373hy26ww2';

export interface TokenSet {
    openid: string;
    accessToken: string;
    refreshToken: string;
    loginType: string;
    expiresIn: number;
    expiresAt: number;
    refreshBusiness: string;
}

export function signBody(body: string, nonce: string, timestamp: string, key: string): string {
    return crypto.createHash('md5').update(`${body}${timestamp}${key}${nonce}`).digest('hex');
}

function firstString(source: Record<string, any>, ...keys: string[]): string {
    for (const key of keys) {
        const value = source?.[key];
        if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return '';
}

function firstInt(source: Record<string, any>, ...keys: string[]): number {
    for (const key of keys) {
        const parsed = Number.parseInt(String(source?.[key] ?? ''), 10);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    return 0;
}

export interface TokenResponse {
    code: number | null;
    message: string;
    accessToken: string;
    refreshToken: string;
    openid: string;
    loginType: string;
    expiresIn: number;
}

// Some callbacks serialize user_info as JSON inside the outer JSON response.
// Resolve aliases per field, rejecting conflicting identities across sources.
function userFields(data: any, cookies: Map<string, string> = new Map()) {
    const sources = [data, data?.user_info, data?.userInfo, Object.fromEntries(cookies)].map(value => {
        if (typeof value === 'string' && value.trim()) {
            try { value = JSON.parse(value); }
            catch { throw new Error('微信授权信息格式无效'); }
        }
        return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    });
    const ids = new Set<string>();
    for (const source of sources) {
        for (const key of ['openid', 'open_id', 'openId']) {
            const id = source[key];
            if (id == null || id === '') continue;
            if (typeof id !== 'string' || !id.trim()) throw new Error('微信授权身份无效');
            ids.add(id.trim());
        }
    }
    if (ids.size > 1) throw new Error('微信授权身份不匹配');
    const read = (...keys: string[]) => sources.map(source => firstString(source, ...keys)).find(Boolean) || '';
    return {
        openid: read('openid', 'open_id', 'openId'),
        accessToken: read('access_token', 'accessToken', 'accesstoken'),
        refreshToken: read('refresh_token', 'refreshToken', 'refreshtoken'),
        loginType: read('login_type', 'loginType', 'logintype'),
        nickname: read('nick_name', 'nickName', 'nickname'),
        scope: read('scope'),
        expiresIn: sources.map(source => firstInt(source, 'expires_in', 'expiresIn', 'expireTime', 'expiretime')).find(Boolean) || 0,
    };
}

export function callbackFields(channel: ChannelId, body: Buffer, cookies: Map<string, string>, state: string) {
    const text = body.toString('utf8').trim();
    let data: Record<string, unknown> = {};
    if (text.startsWith('{')) {
        try { data = JSON.parse(text); }
        catch { throw new ChannelExchangeError(channel, 'oauth_callback', 'invalid callback JSON'); }
        const returnedState = Number.isSafeInteger(data.state) ? String(data.state) : data.state;
        if (returnedState != null && returnedState !== state)
            throw new ChannelExchangeError(channel, 'oauth_callback', 'state is invalid');
        if (['code', 'errcode'].some(key => Object.hasOwn(data, key) && numericCode(data[key]) !== 0))
            throw new ChannelExchangeError(channel, 'oauth_callback', 'callback rejected');
    }
    const fields = userFields(data, cookies);
    if (channel === 'gameassist' && fields.scope) {
        const scopes = fields.scope.replace(/%2c|%20/gi, ',').split(/[,\s+]+/);
        if (!scopes.includes('snsapi_runtime_pcsdk'))
            throw new ChannelExchangeError(channel, 'oauth_callback', 'missing snsapi_runtime_pcsdk scope');
    }
    if (!fields.openid) throw new ChannelExchangeError(channel, 'oauth_callback', 'callback did not provide openid');
    if (!fields.accessToken) throw new ChannelExchangeError(channel, 'oauth_callback', 'callback did not provide access token');
    return fields;
}

export function loginBufferValue(data: any): string {
    // During migrations an empty legacy object can accompany the populated alias.
    const values = new Set<string>();
    for (const ext of [data?.ext_info, data?.extInfo]) {
        for (const list of [ext?.list_s, ext?.listS]) {
            for (const slot of [list?.login_buffer, list?.loginBuffer]) {
                const first = Array.isArray(slot?.value) ? slot.value[0] : slot?.value;
                if (typeof first === 'string' && first.trim()) values.add(first.trim());
            }
        }
    }
    return values.size === 1 ? [...values][0] : '';
}

/** 刷新 / check_login 的回包解析：同时兼容 snake_case 与 syzs 的 camelCase。 */
export function parseTokenResponse(data: any): TokenResponse {
    const code = numericCode(data?.code);
    const info = userFields(code === 0 ? data : null);
    return {
        code,
        message: String(data?.msg || data?.message || '').slice(0, 200),
        accessToken: info.accessToken,
        refreshToken: info.refreshToken,
        openid: info.openid,
        loginType: info.loginType,
        expiresIn: info.expiresIn || 7200,
    };
}

function cleanCookieValue(value: unknown): string {
    return String(value || '').replace(/[\r\n;]/g, '');
}

/** 渠道共用的 token 滚动请求：不同渠道只在端点 / business / 签名口令上有差异。 */
export async function requestTokenRefresh(
    tokens: Pick<TokenSet, 'openid' | 'accessToken' | 'refreshToken' | 'loginType'>,
    endpoint: string,
    business: string,
    key: string,
    timeoutMs: number,
): Promise<TokenResponse> {
    const body = JSON.stringify({
        userInfo: {
            openId: tokens.openid,
            refreshToken: tokens.refreshToken,
            accessToken: tokens.accessToken,
            loginType: tokens.loginType || 'WX',
        },
    });
    const timestamp = String(Date.now());
    const nonce = String(crypto.randomInt(0, 10000));
    const response = await httpRequest(endpoint, null, {
        method: 'POST',
        body,
        timeout: timeoutMs,
        headers: {
            'Content-Type': 'application/json',
            'Ual-Access-Businessid': business,
            'Ual-Access-Timestamp': timestamp,
            'Ual-Access-Nonce': nonce,
            'Ual-Access-Signature': signBody(body, nonce, timestamp, key),
            'Cookie': `openid=${cleanCookieValue(tokens.openid)}; accesstoken=${cleanCookieValue(tokens.accessToken)}; refreshtoken=${cleanCookieValue(tokens.refreshToken)}`,
        },
    });
    if (response.status < 200 || response.status >= 300) {
        throw new Error(`credential endpoint HTTP ${response.status}`);
    }
    return parseTokenResponse(parseJson(response.body));
}
