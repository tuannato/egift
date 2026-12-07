/*
 * The platform's door to the hosted guard: every request to `/api/guard/<operation>`, whatever its method, is
 * handed on as it came. All that is decided is decided in `server/guard/host/serve.ts`.
 */
import { serve, type HostEnv } from '../../../server/guard/host/serve';

/** What the platform gives a function, as far as it is used. */
interface Context {
    readonly request: Request;
    readonly env: HostEnv;
    waitUntil(promise: Promise<unknown>): void;
}

export const onRequest = (context: Context): Promise<Response> => serve(context.request, context.env, context);
