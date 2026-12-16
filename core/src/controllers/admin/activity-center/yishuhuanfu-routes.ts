import type { Request } from 'express';
import type { ActivityRouteContext } from './types';

const accountStore = require('../../../models/store');
const tickets = require('../../../models/yishu-tickets');

export function mountYishuHuanfuActivityRoutes({ app, withAccount }: ActivityRouteContext): void {
    app.get('/api/activity-center/yishuhuanfu/own-share', withAccount(async (accountId: string) => (
        tickets.readOwnShare(accountStore.getAccountById(accountId))
    )));
    app.get('/api/activity-center/yishuhuanfu/tickets', withAccount(async (accountId: string) => (
        tickets.listTickets(accountStore.getAccountById(accountId))
    )));
    app.post('/api/activity-center/yishuhuanfu/tickets', withAccount(async (accountId: string, req: Request) => {
        const account = accountStore.getAccountById(accountId);
        tickets.saveTicket(account, req.body?.gid, req.body?.ticket);
        return tickets.listTickets(account);
    }));
    app.delete('/api/activity-center/yishuhuanfu/tickets/:gid', withAccount(async (accountId: string, req: Request) => {
        const account = accountStore.getAccountById(accountId);
        tickets.removeTicket(account, req.params.gid);
        return tickets.listTickets(account);
    }));
}
