import type { Application } from 'express';
import type { AdminContext } from '../context';
import { activityEndpoints } from '../../../services/activity-center/endpoints';
import { createActivityRouteContext } from './context';
import { mountYishuHuanfuActivityRoutes } from './yishuhuanfu-routes';

function mountActivityCenterRoutes(app: Application, ctx: AdminContext): void {
    const routes = createActivityRouteContext(app, ctx);
    for (const [method, spec] of activityEndpoints) {
        app[spec.verb]('/api/activity-center/' + spec.path, routes.withAccount(async (accountId, req, res) => {
            if (spec.positiveParam) {
                const value = String(req.params[spec.positiveParam] || '');
                if (!/^[1-9]\d*$/.test(value)) {
                    return res.status(400).json({ ok: false, error: spec.positiveParam + ' 必须是正十进制整数' });
                }
                return ctx.provider[method](accountId, value);
            }
            const input = spec.verb === 'get' ? req.query : req.body;
            return ctx.provider[method](accountId, ...spec.args(input ?? {}));
        }));
    }
    // 分享票据存储在主进程的账号数据中，不通过游戏 worker 分发。
    mountYishuHuanfuActivityRoutes(routes);
}

module.exports = { mountActivityCenterRoutes };
