import { describe, expect, it } from 'vitest';
import { createProduct, getProduct, updateProduct } from '../src/handlers/products';
import { invoke } from './helpers';

describe('stock mínimo de productos', () => {
    it('por defecto 0 (sin aviso) y se puede fijar al crear y al editar', async () => {
        const res = await invoke(createProduct, { body: { nombre: 'Cemento', unidad: 'bulto' } });
        expect(res.statusCode).toBe(201);
        expect(res.json.stockMinimo).toBe(0);

        const upd = await invoke(updateProduct, { pathParameters: { id: res.json._id }, body: { stockMinimo: 50 } });
        expect(upd.statusCode).toBe(200);
        const got = await invoke(getProduct, { pathParameters: { id: res.json._id } });
        expect(got.json.stockMinimo).toBe(50);

        const created = await invoke(createProduct, { body: { nombre: 'Varilla', unidad: 'pieza', stockMinimo: 30 } });
        expect(created.json.stockMinimo).toBe(30);
    });

    it('no acepta un stock mínimo negativo', async () => {
        const res = await invoke(createProduct, { body: { nombre: 'Cal', unidad: 'bulto' } });
        const upd = await invoke(updateProduct, { pathParameters: { id: res.json._id }, body: { stockMinimo: -5 } });
        expect(upd.statusCode).toBe(400);
        expect((await invoke(createProduct, { body: { nombre: 'Arena', unidad: 'm3', stockMinimo: -1 } })).statusCode).toBe(400);
    });
});
