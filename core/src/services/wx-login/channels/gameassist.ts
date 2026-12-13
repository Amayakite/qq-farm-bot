import { randomInt } from 'node:crypto';

import { httpRequest } from './http';
import { requestLoginBuffer } from './appstore';
import { SYZS_CHECK_LOGIN_URL, SYZS_REFRESH_URL, callbackFields, requestTokenRefresh } from './credentials';
import type { ChannelCredential, ExchangeContext, OAuthSpec, RefreshContext, ScanChannel } from './types';
import { ChannelExchangeError } from './types';

const OAUTH_APP_ID = 'wxef99873dbfab493c';
/** 手游助手是 Androws 重编译产物，宿主身份与应用宝相同，登录票据接口也共用。 */
const HOST_APP_ID = 'wxd44977328b36e647';
const CALLBACK_URL = 'https://yybadaccess.3g.qq.com/syzslogin/syzs_oauth';
const SCOPE = 'snsapi_login,snsapi_runtime_pcsdk';
const DEFAULT_EXPIRES_IN_SECONDS = 30 * 86400;

/** expireTime 可能是绝对时间（秒/毫秒）或相对秒数，统一折算成相对秒。 */
function toRelativeSeconds(value: number, now: number): number {
    if (!value) return 0;
    if (value > 1e12) return Math.max(1, Math.round((value - now) / 1000));
    if (value > 1e9) return Math.max(1, Math.round(value - now / 1000));
    return Math.round(value);
}

function parseCookieText(raw: string): Map<string, string> {
    const out = new Map<string, string>();
    for (const piece of String(raw || '').split(';')) {
        const index = piece.indexOf('=');
        if (index <= 0) continue;
        out.set(piece.slice(0, index).trim().toLowerCase(), piece.slice(index + 1).trim());
    }
    return out;
}

/** 从页面内联脚本里抠出 document.cookie = "..." 的赋值，兼容单双引号。 */
function cookiesFromHtml(html: string): Map<string, string> {
    const out = new Map<string, string>();
    const pattern = /document\.cookie\s*=\s*["']([^"']+)["']/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(html)) !== null) {
        for (const [name, value] of parseCookieText(match[1])) out.set(name, value);
    }
    return out;
}

/** 腾讯手游助手支持自动续期。 */
export const gameassistChannel: ScanChannel = {
    id: 'gameassist',
    label: '腾讯手游助手',
    description: '微信扫码 · 支持自动连回',
    hostAppId: HOST_APP_ID,
    canRefresh: true,

    buildOAuth(): OAuthSpec {
        // 该渠道的 state 只接受数字，否则回调页直接报参数错误。
        const state = String(randomInt(10000000, 100000000)) + String(randomInt(100000000)).padStart(8, '0');
        const redirect = `${CALLBACK_URL}?login_type=wx&domain=1&syzs_prefix=`;
        const params = new URLSearchParams({
            appid: OAUTH_APP_ID,
            redirect_uri: redirect,
            response_type: 'code',
            scope: SCOPE,
            state,
            fast_login: '1',
            self_redirect: 'true',
            style: 'black',
        });
        return { url: `https://open.weixin.qq.com/connect/qrconnect?${params.toString()}`, state };
    },

    async exchange(code: string, ctx: ExchangeContext): Promise<ChannelCredential> {
        const timeout = ctx.timeoutMs ?? 35_000;
        const params = new URLSearchParams({
            login_type: 'wx',
            domain: '1',
            syzs_prefix: '',
            code,
            state: ctx.state,
        });
        const response = await httpRequest(`${CALLBACK_URL}?${params.toString()}`, ctx.jar, { timeout });
        if (response.status < 200 || response.status >= 400) {
            throw new ChannelExchangeError('gameassist', 'oauth_callback', `HTTP ${response.status}`);
        }
        const text = response.body.toString('utf8').trim();
        const cookies = text.startsWith('{') ? new Map<string, string>() : cookiesFromHtml(text);
        for (const [key, value] of ctx.jar.entries(new URL(CALLBACK_URL).hostname)) cookies.set(key, value);
        const credential = callbackFields('gameassist', response.body, cookies, ctx.state);
        const expiresIn = toRelativeSeconds(credential.expiresIn, Date.now()) || DEFAULT_EXPIRES_IN_SECONDS;
        const { loginBuffer, hostAppId } = await requestLoginBuffer(
            { openid: credential.openid, accessToken: credential.accessToken, refreshToken: credential.refreshToken },
            timeout,
        );
        return {
            provider: 'gameassist',
            openid: credential.openid,
            unionid: '',
            nickname: credential.nickname,
            loginBuffer,
            accessToken: credential.accessToken,
            refreshToken: credential.refreshToken,
            loginType: credential.loginType || 'WX',
            expiresAt: Date.now() + expiresIn * 1000,
            expiresIn,
            observedAt: Date.now(),
            hostAppId,
            providerData: { scope: credential.scope },
        };
    },

    async refresh(credential: ChannelCredential, ctx: RefreshContext): Promise<ChannelCredential> {
        if (!credential.refreshToken) {
            throw new ChannelExchangeError('gameassist', 'refresh_token', 'empty token');
        }
        const timeout = ctx.timeoutMs ?? 35_000;
        let tokens = await requestTokenRefresh(credential, SYZS_REFRESH_URL, 'syzslogin', '', timeout);
        if (tokens.code === -109) {
            // -109 只是外层包装，check_login 可能拿到真实结论或直接轮换成功。
            tokens = await requestTokenRefresh(credential, SYZS_CHECK_LOGIN_URL, 'syzslogin', '', timeout);
        }
        if (tokens.code !== 0) {
            throw new ChannelExchangeError('gameassist', 'refresh_token', 'credential response rejected', tokens.code);
        }
        if (tokens.openid && tokens.openid !== credential.openid) {
            throw new ChannelExchangeError('gameassist', 'refresh_token', 'unexpected user identity');
        }
        // 官方客户端在 syzs 刷新时只推进过期时间并保留原 token。
        const accessToken = tokens.accessToken || credential.accessToken;
        const refreshToken = tokens.refreshToken || credential.refreshToken;
        const rotated: ChannelCredential = {
            ...credential,
            accessToken,
            refreshToken,
            expiresIn: tokens.expiresIn,
            expiresAt: Date.now() + tokens.expiresIn * 1000,
            observedAt: Date.now(),
            providerData: { ...(credential.providerData || {}), refreshBusiness: 'syzslogin' },
        };
        if (ctx.onRotated) await ctx.onRotated(rotated);
        const { loginBuffer, hostAppId } = await requestLoginBuffer({ openid: rotated.openid, accessToken, refreshToken }, timeout);
        if (hostAppId !== HOST_APP_ID) throw new ChannelExchangeError('gameassist', 'login_buffer', 'unexpected host app id');
        return { ...rotated, loginBuffer, hostAppId };
    },
};
