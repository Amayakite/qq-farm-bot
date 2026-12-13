import type { LoginSettings } from '../../types/config';
export {};

const axios = require('axios').default;
const store = require('../../models/store');

const QQ_MINIAPP_APP_ID = '1112386029';
const REQUEST_TIMEOUT_MS = 120_000;

export type QqLoginTaskStatus
    = 'waiting_scan'
    | 'scanned'
    | 'confirmed'
    | 'cancelled'
    | 'expired'
    | 'failed';

export interface QqLoginTask {
    taskId: string;
    status: QqLoginTaskStatus;
    qrImage: string;
    expiresAt: number;
}

export interface QqMiniappLoginResult {
    code: string;
    nickname?: string;
}

function loginSettings(): LoginSettings {
    const settings = store.getLoginSettings();
    if (!settings?.qqQrLogin)
        throw new Error('QQ扫码登录未开启');
    if (!settings.napCatEndpoint || !settings.napCatSignature)
        throw new Error('请先配置 NapCat 接口地址和接口签名');
    return settings;
}

function apiUrl(endpoint: string, path: string): string {
    return `${endpoint.replace(/\/+$/, '')}${path}`;
}

function napCatErrorMessage(data: any): string {
    const errorCode = String(data?.code || '').trim().toUpperCase();
    if (/^QRCode Get Error$/i.test(String(data?.error || '').trim()))
        return 'QQ 扫码服务未生成二维码，请稍后刷新';
    if (/\b(?:timeout|timed out)\b/i.test(String(data?.error || '')))
        return 'QQ 扫码服务响应超时，请稍后重试';
    switch (errorCode) {
        case 'SIGNATURE_REQUIRED':
            return 'NapCat 接口签名缺失，请检查配置';
        case 'INVALID_SIGNATURE':
            return 'NapCat 接口签名无效，请检查配置';
        case 'WORKFLOW_BUSY':
            return 'NapCat 登录工作流繁忙，请稍后重试';
        case 'LOGIN_REQUIRED':
            return 'QQ 登录尚未确认，请先完成扫码确认';
        case 'LOGOUT_REQUIRED':
            return '上一位 QQ 登录尚未注销，请稍后重试';
        case 'LOGOUT_FAILED':
            return 'QQ 登录任务注销失败，请稍后重试';
        case 'TASK_EXPIRED':
            return 'QQ 登录任务已过期，请重新获取二维码';
        default:
            return `NapCat 接口返回失败${errorCode ? `（${errorCode}）` : ''}`;
    }
}

function positiveFlag(value: unknown): boolean {
    return value === true || value === 1 || (typeof value === 'string' && /^(?:true|1)$/i.test(value.trim()));
}

function responseCode(data: any): string {
    return typeof data?.code === 'string' ? data.code.trim().toUpperCase() : '';
}

function taskIdentifier(value: unknown): string {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
    return typeof value === 'string' ? value.trim() : '';
}

function taskStatus(raw: unknown): QqLoginTaskStatus {
    const value = typeof raw === 'string' ? raw.trim().toLowerCase().replace(/[-\s]+/g, '_') : '';
    switch (value) {
        case 'pending': return 'waiting_scan';
        case 'canceled': return 'cancelled';
        case 'waiting_scan': case 'scanned': case 'confirmed':
        case 'cancelled': case 'expired': case 'failed': return value;
        default: throw new Error('NapCat 返回的登录状态无法识别');
    }
}

function normalizeTask(raw: any, expectedId?: string): QqLoginTask {
    const task = raw?.task || {};
    const ids = [task.id, task.taskId, task.task_id].filter(id => id != null);
    const taskId = taskIdentifier(ids[0]);
    if (!taskId || ids.some(id => taskIdentifier(id) !== taskId)
        || (expectedId && taskId !== expectedId)) throw new Error('NapCat 返回的登录任务无效');
    const qrImage = [task.qrImage, task.qr_image].find(item => typeof item === 'string' && item.trim())?.trim() || '';
    // A successful create can contain just an ID and QR. Polls always need an explicit state.
    const status = !expectedId && qrImage && task.status == null ? 'waiting_scan' : taskStatus(task.status);
    const expiresAt = Number(task.expiresAt ?? task.expires_at);
    return {
        taskId,
        status,
        qrImage,
        expiresAt: Number.isFinite(expiresAt) ? expiresAt : 0,
    };
}

async function requestNapCat(settings: LoginSettings, path: string, body: Record<string, unknown>, requireOk = true, signal?: AbortSignal): Promise<any> {
    let response;
    try {
        response = await axios.post(apiUrl(settings.napCatEndpoint, path), body, {
            timeout: REQUEST_TIMEOUT_MS,
            signal,
            validateStatus: status => status >= 200 && status < 300,
            headers: {
                'Content-Type': 'application/json',
                'X-API-Signature': settings.napCatSignature,
            },
        });
    }
    catch (error: any) {
        // Some adapters preserve the HTTP conflict instead of wrapping it in a 200.
        const status = error?.response?.status;
        const code = responseCode(error?.response?.data);
        if ([409, 429].includes(status) && ['WORKFLOW_BUSY', 'LOGOUT_REQUIRED'].includes(code))
            throw Object.assign(new Error(napCatErrorMessage(error.response.data)), { code });
        if (!requireOk && [404, 410].includes(status) && code === 'TASK_EXPIRED')
            return { ok: false, code };
        if (error?.code === 'ECONNABORTED' || error?.message?.includes('timeout'))
            throw new Error('NapCat 接口请求超时，请检查服务状态');
        throw new Error('无法连接 NapCat 接口，请检查地址和服务状态');
    }

    const data = response?.data;
    if (requireOk && !positiveFlag(data?.ok)) {
        throw Object.assign(new Error(napCatErrorMessage(data)), { code: responseCode(data) });
    }
    return data;
}

async function createLoginTask(settings: LoginSettings): Promise<QqLoginTask> {
    const task = normalizeTask(await requestNapCat(settings, '/api/qq/login/qrcode', {}));
    if (!task.qrImage || !['waiting_scan', 'scanned'].includes(task.status))
        throw new Error('NapCat 未返回新的登录二维码');
    return task;
}

async function queryLoginStatus(taskId: string, settings: LoginSettings, signal?: AbortSignal): Promise<QqLoginTask> {
    const id = String(taskId || '').trim();
    if (!id)
        throw new Error('登录任务 ID 不能为空');
    const data = await requestNapCat(settings, '/api/qq/login/status', {
        taskId: id,
        refresh: false,
    }, false, signal);
    if (!data?.task && !positiveFlag(data?.ok) && responseCode(data) === 'TASK_EXPIRED')
        return { taskId: id, status: 'expired', qrImage: '', expiresAt: 0 };
    const task = normalizeTask(data, id);
    if (!positiveFlag(data?.ok) && !['cancelled', 'expired', 'failed'].includes(task.status))
        throw new Error(napCatErrorMessage(data));
    return task;
}

async function getMiniappCode(taskId: string, settings: LoginSettings): Promise<QqMiniappLoginResult> {
    const id = String(taskId || '').trim();
    if (!id)
        throw new Error('登录任务 ID 不能为空');
    const data = await requestNapCat(settings, '/api/qq/miniapp/code', {
        taskId: id,
        appId: QQ_MINIAPP_APP_ID,
    });
    if ([data.taskId, data.task_id, data.loginTaskId, data.login_task_id].some(value => value != null && taskIdentifier(value) !== id))
        throw new Error('NapCat 授权任务不匹配');
    if (data.status != null && !['success', 'confirmed'].includes(String(data.status).trim().toLowerCase()))
        throw new Error('NapCat 授权未完成');
    const code = typeof data.code === 'string' ? data.code.trim() : '';
    if (!code)
        throw new Error('NapCat 未返回小程序授权 Code');
    const nickname = typeof data?.nickname === 'string' ? data.nickname.trim() : '';
    return nickname ? { code, nickname } : { code };
}

async function cancelLoginTask(taskId: string, settings: LoginSettings): Promise<void> {
    const id = String(taskId || '').trim();
    if (!id)
        throw new Error('登录任务 ID 不能为空');
    const data = await requestNapCat(settings, '/api/qq/logout', {
        taskId: id,
    }, false);
    if (!positiveFlag(data?.ok) && responseCode(data) !== 'TASK_EXPIRED')
        throw new Error(napCatErrorMessage(data));
}

function createQqLoginClient() {
    // Every request for a task must reach the instance that issued its QR.
    const settings = { ...loginSettings() };
    return {
        async open() {
            const response = await axios.get(apiUrl(settings.napCatEndpoint, '/api/health'), {
                timeout: 4000,
                validateStatus: status => (status >= 200 && status < 300) || status === 404 || status === 405,
            }).catch(() => { throw new Error('无法检查 QQ 扫码服务状态'); });
            if (positiveFlag(response.data?.workflowBusy) && !positiveFlag(response.data?.logoutRecoveryRequired)) {
                throw Object.assign(new Error('QQ 扫码通道正在使用'), { code: 'WORKFLOW_BUSY' });
            }
            return createLoginTask(settings);
        },
        status: (id: string, signal?: AbortSignal) => queryLoginStatus(id, settings, signal),
        authorize: (id: string) => getMiniappCode(id, settings),
        release: (id: string) => cancelLoginTask(id, settings),
    };
}

export { createQqLoginClient, QQ_MINIAPP_APP_ID };
