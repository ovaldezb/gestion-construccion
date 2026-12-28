import { APIGatewayProxyHandler } from 'aws-lambda';
import mongoose from 'mongoose';
import { executeConnection } from '../libs/db';
import { Inventory } from '../models/Inventory';
import { Product } from '../models/Product';
import { Location } from '../models/Location';
import { isObjectId, json } from '../libs/http';

const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Credentials': true,
};

/** Sin los decimales de más que deja sumar fracciones (0.1 + 0.2). */
const round = (n: number) => Math.round(n * 1000) / 1000;

export const registerInventoryMovement: APIGatewayProxyHandler = async (event) => {
    let session;
    try {
        await executeConnection();
        const body = JSON.parse(event.body || '{}');
        const { productId, type, locationId } = body;
        // Number: una cantidad como texto se concatenaba a la existencia en vez de sumarse.
        const quantity = Number(body.quantity);

        // 1. Basic Validation
        if (!productId || !body.quantity || !type) {
            return {
                statusCode: 400,
                headers,
                body: JSON.stringify({ error: 'Missing required fields: productId, quantity, type' }),
            };
        }

        if (!(quantity > 0) || !Number.isFinite(quantity)) {
            return {
                statusCode: 400,
                headers,
                body: JSON.stringify({ error: 'Quantity must be positive' }),
            };
        }

        if (!['ENTRADA', 'SALIDA'].includes(type)) {
            return {
                statusCode: 400,
                headers,
                body: JSON.stringify({ error: 'Invalid type. Must be ENTRADA or SALIDA' }),
            };
        }

        // La salida debe ir a una locación existente y activa (las dadas de baja ya no se ofrecen).
        if (type === 'SALIDA') {
            if (!isObjectId(locationId) || !(await Location.exists({ _id: locationId, isActivo: { $ne: false } }))) {
                return {
                    statusCode: 400,
                    headers,
                    body: JSON.stringify({ error: 'Selecciona una locación de destino activa' }),
                };
            }
        }

        // 2. Ensure Collection Exists (Fix for "catalog changes" error in Transaction)
        await Inventory.createCollection().catch(() => { });

        // 3. Start Transaction
        session = await mongoose.startSession();
        session.startTransaction();

        // 3. Get Product (Locking logic via findById is not implicit in Mongo but Transaction ensures atomicity)
        const product = await Product.findById(productId).session(session);
        if (!product) {
            await session.abortTransaction();
            return { statusCode: 404, headers, body: JSON.stringify({ message: 'Product not found' }) };
        }

        // 4. Update Logic
        if (type === 'ENTRADA') {
            product.cantidad = round(product.cantidad + quantity);
        } else {
            // SALIDA
            if (product.cantidad < quantity) {
                await session.abortTransaction();
                return {
                    statusCode: 400,
                    headers,
                    body: JSON.stringify({ error: 'Insufficient stock', currentStock: product.cantidad }),
                };
            }
            product.cantidad = round(product.cantidad - quantity);
        }

        await product.save({ session });

        // 5. Create Inventory Record
        const inventoryRecord = await Inventory.create([{
            productId,
            quantity,
            type,
            locationId,
            timestamp: new Date(),
            newStock: product.cantidad
        }], { session });

        // 6. Commit Transaction
        await session.commitTransaction();

        return {
            statusCode: 201,
            headers,
            body: JSON.stringify({
                message: 'Movement registered successfully',
                record: inventoryRecord[0],
                newStock: product.cantidad
            }),
        };

    } catch (error) {
        if (session) {
            await session.abortTransaction();
        }
        return {
            statusCode: 500,
            headers,
            body: JSON.stringify({ error: 'Error registering inventory movement', details: error }),
        };
    } finally {
        if (session) {
            session.endSession();
        }
    }
};

export const getInventoryByProduct: APIGatewayProxyHandler = async (event) => {
    try {
        await executeConnection();
        const { productId } = event.pathParameters || {};

        if (!productId) {
            return {
                statusCode: 400,
                headers,
                body: JSON.stringify({ error: 'Missing required field: productId' }),
            };
        }

        const history = await Inventory.find({ productId })
            .sort({ timestamp: -1 })
            .populate('locationId', 'nombre') // Optional: populate location name if needed
            .exec();

        return {
            statusCode: 200,
            headers,
            body: JSON.stringify(history),
        };
    } catch (error) {
        return {
            statusCode: 500,
            headers,
            body: JSON.stringify({ error: 'Error fetching inventory history', details: error }),
        };
    }
};

/**
 * Salidas a obra por producto desde `since`, de mayor a menor. Inicio de la web
 * pedía el historial producto por producto (cientos de llamadas); esto es una sola.
 */
export const getInventorySummary: APIGatewayProxyHandler = async (event) => {
    try {
        const since = new Date(event.queryStringParameters?.since ?? NaN);
        if (Number.isNaN(since.getTime())) return json(400, { error: 'since debe ser una fecha ISO' });
        await executeConnection();
        const rows = await Inventory.aggregate([
            { $match: { type: 'SALIDA', timestamp: { $gte: since } } },
            { $group: { _id: '$productId', salidas: { $sum: '$quantity' } } },
            { $lookup: { from: Product.collection.name, localField: '_id', foreignField: '_id', as: 'product' } },
            { $unwind: '$product' },
            { $project: { _id: 0, productId: '$_id', nombre: '$product.nombre', unidad: '$product.unidad', salidas: 1 } },
            { $sort: { salidas: -1, nombre: 1 } },
        ]);
        return json(200, rows.map((r) => ({ ...r, salidas: round(r.salidas) })));
    } catch (error) {
        console.error('Error summarizing inventory', error);
        return json(500, { error: 'Error summarizing inventory' });
    }
};
