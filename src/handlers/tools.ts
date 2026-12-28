import { APIGatewayProxyHandler } from 'aws-lambda';
import { executeConnection } from '../libs/db';
import mongoose from 'mongoose';
import { isObjectId, json, parseBody } from '../libs/http';
import { Tool } from '../models/Tool';
import '../models/Employee'; // Ensure Employee model is registered for populate

const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Credentials': true,
};

export const createTool: APIGatewayProxyHandler = async (event) => {
    try {
        await executeConnection();
        const body = JSON.parse(event.body || '{}');

        // 1. Create Tool
        const tool = await Tool.create(body);

        // 2. Generate QR content (tool/{_id})
        const qrContent = `tool/${tool._id}`;

        // 3. Update with QR content
        tool.qrUrl = qrContent;
        await tool.save();

        return {
            statusCode: 201,
            headers,
            body: JSON.stringify(tool),
        };
    } catch (error) {
        return {
            statusCode: 500,
            headers,
            body: JSON.stringify({ error: 'Error creating tool', details: error }),
        };
    }
};

export const listTools: APIGatewayProxyHandler = async () => {
    try {
        await executeConnection();
        // Populate currentHolder to see employee details if borrowed
        const tools = await Tool.find({ isActivo: true }).populate('currentHolder');
        return {
            statusCode: 200,
            headers,
            body: JSON.stringify(tools),
        };
    } catch (error) {
        return {
            statusCode: 500,
            headers,
            body: JSON.stringify({ error: 'Error listing tools', details: error }),
        };
    }
};

export const getTool: APIGatewayProxyHandler = async (event) => {
    try {
        await executeConnection();
        const { id } = event.pathParameters || {};
        const tool = await Tool.findById(id).populate('currentHolder');

        if (!tool) {
            return { statusCode: 404, headers, body: JSON.stringify({ message: 'Tool not found' }) };
        }

        return {
            statusCode: 200,
            headers,
            body: JSON.stringify(tool),
        };
    } catch (error) {
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Error getting tool' }) };
    }
};

/** Campos que se pueden editar directamente; préstamo/QR solo cambian por su propio flujo. */
const EDITABLE_FIELDS = ['descripcion', 'tipo', 'numeroSerie', 'comentario', 'isActivo', 'estado'] as const;

export const updateTool: APIGatewayProxyHandler = async (event) => {
    try {
        await executeConnection();
        const id = event.pathParameters?.id;
        if (!isObjectId(id)) return json(400, { error: 'id inválido' });
        const body = parseBody(event.body);
        if (!body) return json(400, { error: 'Body inválido' });

        const tool = await Tool.findById(id);
        if (!tool) return json(404, { message: 'Tool not found' });

        // El préstamo (quién la tiene, fechas e historial) solo se registra con
        // POST /tool-records; cambiar el estado a mano lo dejaba sin responsable.
        const estado = body.estado;
        if (estado !== undefined && estado !== tool.estado && (estado === 'PRESTADO' || tool.estado === 'PRESTADO')) {
            return json(409, {
                error: estado === 'PRESTADO'
                    ? 'Para prestar una herramienta usa "Asignar": así queda registrado quién la tiene y su historial.'
                    : 'La herramienta está prestada: regístrala con "Recibir" antes de cambiar su estado.',
            });
        }

        // Fecha de devolución de una prestada: se puede poner, cambiar o quitar (null) sin recibirla y volverla a asignar.
        if (body.fechaDevolucionEstimada !== undefined && tool.estado === 'PRESTADO') {
            const fecha = body.fechaDevolucionEstimada === null ? undefined : new Date(String(body.fechaDevolucionEstimada));
            if (fecha && Number.isNaN(fecha.getTime())) return json(400, { error: 'fechaDevolucionEstimada inválida' });
            if (fecha && tool.fechaPrestamo && fecha < tool.fechaPrestamo) {
                return json(400, { error: 'La fecha de devolución no puede ser anterior a la fecha de entrega' });
            }
            tool.fechaDevolucionEstimada = fecha;
        }

        for (const field of EDITABLE_FIELDS) {
            if (body[field] !== undefined) tool.set(field, body[field]);
        }
        await tool.save();
        await tool.populate('currentHolder');

        return json(200, tool);
    } catch (error) {
        if (error instanceof mongoose.Error.ValidationError) return json(400, { error: error.message });
        console.error('Error updating tool', error);
        return json(500, { error: 'Error updating tool' });
    }
};

export const deleteTool: APIGatewayProxyHandler = async (event) => {
    try {
        await executeConnection();
        const { id } = event.pathParameters || {};
        const tool = await Tool.findByIdAndUpdate(id, { isActivo: false }, { returnDocument: 'after' });

        if (!tool) {
            return { statusCode: 404, headers, body: JSON.stringify({ message: 'Tool not found' }) };
        }

        return {
            statusCode: 200,
            headers,
            body: JSON.stringify({ message: 'Tool deleted (soft)', tool }),
        };
    } catch (error) {
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Error deleting tool' }) };
    }
};
