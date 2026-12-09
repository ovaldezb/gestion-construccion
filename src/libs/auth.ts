import type { APIGatewayProxyEvent } from 'aws-lambda';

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
