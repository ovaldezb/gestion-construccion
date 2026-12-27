import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { json } from './http';

export interface Caller {
    sub: string;
    email?: string;
    nombre?: string;
    profile?: string;
}

/**
 * Usuario que hace la llamada, según las claims del token que validó el
 * authorizer de Cognito. null si la ruta no pasó por el authorizer (p. ej. serverless-offline).
 */
export const callerFrom = (event: Pick<APIGatewayProxyEvent, 'requestContext'>): Caller | null => {
    const claims = (event.requestContext?.authorizer as { claims?: Record<string, unknown> } | undefined)?.claims;
    const sub = typeof claims?.sub === 'string' ? claims.sub : '';
    if (!sub) return null;
    const str = (k: string) => (typeof claims?.[k] === 'string' && claims[k] ? (claims[k] as string) : undefined);
    const nombre = [str('given_name'), str('family_name')].filter(Boolean).join(' ') || str('email');
    return { sub, email: str('email'), nombre, profile: str('custom:PROFILE') };
};

/**
 * 403 si quien llama no es ADMIN; null si puede seguir. Sin token (solo pasa en
 * serverless-offline, que no usa el authorizer) se permite para poder probar en local.
 */
export const requireAdmin = (event: Pick<APIGatewayProxyEvent, 'requestContext'>): APIGatewayProxyResult | null => {
    const caller = callerFrom(event);
    if (caller ? caller.profile === 'ADMIN' : process.env.IS_OFFLINE === 'true') return null;
    return json(403, { error: 'Solo un administrador puede hacer esto', message: 'Solo un administrador puede hacer esto' });
};
