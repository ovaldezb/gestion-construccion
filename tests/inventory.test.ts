import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getInventorySummary, registerInventoryMovement } from '../src/handlers/inventory';
import { getProduct } from '../src/handlers/products';
import { Inventory } from '../src/models/Inventory';
import { aLocation, aProduct } from './fixtures';
import { invoke } from './helpers';

const move = (productId: string, type: string, quantity: unknown, locationId?: string) =>
    invoke(registerInventoryMovement, { body: { productId, type, quantity, locationId } });
const stock = async (id: string) => (await invoke(getProduct, { pathParameters: { id } })).json.cantidad;

describe('movimientos de inventario', () => {
    it('acepta fracciones y no deja decimales de más', async () => {
        const obra = await aLocation();
        const p = await aProduct(0.3);
        expect((await move(p._id, 'SALIDA', 0.1, obra._id)).statusCode).toBe(201);
        expect(await stock(p._id)).toBe(0.2);
        expect((await move(p._id, 'ENTRADA', 0.1)).statusCode).toBe(201);
        expect(await stock(p._id)).toBe(0.3);
    });

    it('una cantidad como texto se suma, no se concatena; cero, negativos y basura se rechazan', async () => {
        const p = await aProduct(100);
        expect((await move(p._id, 'ENTRADA', '5')).statusCode).toBe(201);
        expect(await stock(p._id)).toBe(105);
        for (const bad of [0, -1, 'abc', '']) expect((await move(p._id, 'ENTRADA', bad)).statusCode).toBe(400);
        expect(await stock(p._id)).toBe(105);
    });
});

describe('GET /inventory/summary', () => {
    it('suma las salidas por producto desde la fecha, de mayor a menor', async () => {
        const obra = await aLocation();
        const [a, b, c] = [await aProduct(), await aProduct(), await aProduct()];
        await move(a._id, 'SALIDA', 2, obra._id);
        await move(a._id, 'SALIDA', 3.5, obra._id);
        await move(b._id, 'SALIDA', 9, obra._id);
        await move(b._id, 'ENTRADA', 50);
        await Inventory.create({ productId: c._id, quantity: 7, type: 'SALIDA', timestamp: new Date('2020-01-01'), newStock: 1 });

        const res = await invoke(getInventorySummary, { queryStringParameters: { since: '2026-01-01T00:00:00.000Z' } });
        expect(res.statusCode).toBe(200);
        expect(res.json).toEqual([
            { productId: b._id, nombre: 'Cemento', unidad: 'bulto', salidas: 9 },
            { productId: a._id, nombre: 'Cemento', unidad: 'bulto', salidas: 5.5 },
        ]);
    });

    it('pide una fecha válida', async () => {
        expect((await invoke(getInventorySummary)).statusCode).toBe(400);
        expect((await invoke(getInventorySummary, { queryStringParameters: { since: 'ayer' } })).statusCode).toBe(400);
    });
});

describe('rutas protegidas', () => {
    it('solo /env queda sin sesión, y nadie puede registrarse solo', () => {
        const config = require(join(__dirname, '..', 'serverless.ts'));
        const open = Object.entries(config.functions as Record<string, { events: { http: { authorizer?: unknown } }[] }>)
            .filter(([, f]) => f.events.some((e) => !e.http.authorizer))
            .map(([name]) => name);
        expect(open).toEqual(['getEnv']);
        expect(readFileSync(join(__dirname, '..', 'serverless.ts'), 'utf8')).toContain('AllowAdminCreateUserOnly: true');
    });
});
