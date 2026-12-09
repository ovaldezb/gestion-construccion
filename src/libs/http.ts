import { APIGatewayProxyResult } from 'aws-lambda';
import { isValidObjectId } from 'mongoose';

export const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Credentials': true,
};

export const json = (statusCode: number, body: unknown): APIGatewayProxyResult => ({
    statusCode,
    headers: corsHeaders,
    body: JSON.stringify(body),
});

/** true si el id de la ruta es un ObjectId válido (evita CastError → 500). */
export const isObjectId = (id: unknown): id is string => typeof id === 'string' && isValidObjectId(id);

/** Lee el body JSON; null si no es JSON válido. */
export const parseBody = (raw: string | null): Record<string, unknown> | null => {
    try {
        const parsed = JSON.parse(raw || '{}');
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
};

/** Comparación de nombres que ignora mayúsculas y acentos ("Obra Centro" == "obra centro" == "Obra Céntro"). */
export const CASE_AND_ACCENT_INSENSITIVE = { locale: 'es', strength: 1 } as const;
