import type { APIGatewayProxyEvent, APIGatewayProxyResult, Context, Handler } from 'aws-lambda';

interface EventInit {
    body?: unknown;
    pathParameters?: Record<string, string>;
    queryStringParameters?: Record<string, string>;
    headers?: Record<string, string>;
    /** Claims del token de Cognito, como las deja el authorizer. */
    claims?: Record<string, string>;
}

/** Invoca un handler de API Gateway (proxy) como lo haría Lambda. */
export async function invoke(
    handler: Handler<APIGatewayProxyEvent, APIGatewayProxyResult>,
    init: EventInit = {},
): Promise<APIGatewayProxyResult & { json: any }> {
    const event = {
        body: init.body === undefined ? null : JSON.stringify(init.body),
        pathParameters: init.pathParameters ?? null,
        queryStringParameters: init.queryStringParameters ?? null,
        headers: init.headers ?? {},
        requestContext: init.claims ? { authorizer: { claims: init.claims } } : {},
    } as unknown as APIGatewayProxyEvent;
    const result = (await handler(event, {} as Context, () => undefined)) as APIGatewayProxyResult;
    let json: any = undefined;
    if (!result.isBase64Encoded) {
        try {
            json = JSON.parse(result.body);
        } catch {
            json = undefined;
        }
    }
    return { ...result, json };
}
