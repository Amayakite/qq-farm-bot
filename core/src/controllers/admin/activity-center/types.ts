import type { Application, Request, Response } from 'express';

export type ActivityAccountHandler = (accountId: string, req: Request, res: Response) => Promise<any>;

export interface ActivityRouteContext {
    app: Application;
    withAccount: (handler: ActivityAccountHandler) => (req: Request, res: Response) => Promise<any>;
}
