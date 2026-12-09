import { describe, expect, it } from 'vitest';
import { updateEmployee } from '../src/handlers/employees';
import { registerInventoryMovement } from '../src/handlers/inventory';
import { createLocation, deleteLocation, getLocation, listLocations, updateLocation } from '../src/handlers/locations';
import { Location } from '../src/models/Location';
import { aLocation, anEmployee, aProduct } from './fixtures';
import { invoke } from './helpers';

const names = (list: { nombre: string }[]) => list.map((l) => l.nombre);

describe('POST /locations', () => {
    it('crea la locación con nombre y ubicación sin espacios sobrantes', async () => {
        const res = await invoke(createLocation, { body: { nombre: '  Obra Norte ', ubicacion: ' Calle 1 ' } });
        expect(res.statusCode).toBe(201);
        expect(res.json).toMatchObject({ nombre: 'Obra Norte', ubicacion: 'Calle 1', isActivo: true });
    });

    it('rechaza nombre o ubicación vacíos', async () => {
        const res = await invoke(createLocation, { body: { nombre: '   ', ubicacion: 'x' } });
        expect(res.statusCode).toBe(400);
        expect(await Location.countDocuments()).toBe(0);
    });

    it('no duplica una locación activa aunque cambien mayúsculas o acentos (doble clic, reintento)', async () => {
        await aLocation('Obra Centro');
        const again = await invoke(createLocation, { body: { nombre: 'obra céntro', ubicacion: 'otra' } });
        expect(again.statusCode).toBe(409);
        expect(again.json.error).toContain('Obra Centro');
        expect(await Location.countDocuments()).toBe(1);
    });

    it('si existe pero estaba dada de baja, la reactiva en lugar de duplicarla', async () => {
        const loc = await aLocation('Obra Centro');
        await Location.updateOne({ _id: loc._id }, { isActivo: false });

        const res = await invoke(createLocation, { body: { nombre: 'Obra Centro', ubicacion: 'Nueva dirección' } });

        expect(res.statusCode).toBe(200);
        expect(res.json).toMatchObject({ _id: loc._id, isActivo: true, ubicacion: 'Nueva dirección' });
        expect(await Location.countDocuments()).toBe(1);
    });
});

describe('GET /locations', () => {
    it('por defecto solo regresa las activas, ordenadas por nombre', async () => {
        await aLocation('Zeta');
        const baja = await aLocation('Beta');
        await aLocation('alfa');
        await Location.updateOne({ _id: baja._id }, { isActivo: false });

        const res = await invoke(listLocations);

        expect(res.statusCode).toBe(200);
        expect(names(res.json)).toEqual(['alfa', 'Zeta']);
    });

    it('con includeInactive=true también regresa las inactivas (pantalla de administración)', async () => {
        await aLocation('Activa');
        const baja = await aLocation('Inactiva');
        await Location.updateOne({ _id: baja._id }, { isActivo: false });

        const res = await invoke(listLocations, { queryStringParameters: { includeInactive: 'true' } });

        expect(names(res.json)).toEqual(['Activa', 'Inactiva']);
    });
});

describe('PUT /locations/{id}', () => {
    it('actualiza solo los campos permitidos', async () => {
        const loc = await aLocation('Obra Centro');
        const res = await invoke(updateLocation, {
            pathParameters: { id: loc._id },
            body: { nombre: 'Obra Centro II', createdAt: '2000-01-01', _id: 'otro' },
        });
        expect(res.statusCode).toBe(200);
        expect(res.json).toMatchObject({ _id: loc._id, nombre: 'Obra Centro II', ubicacion: 'Av. Reforma 123' });
        expect(res.json.createdAt).toBe(loc.createdAt);
    });

    it('no permite renombrarla igual que otra activa', async () => {
        await aLocation('Obra Centro');
        const otra = await aLocation('Obra Sur');
        const res = await invoke(updateLocation, { pathParameters: { id: otra._id }, body: { nombre: 'OBRA CENTRO' } });
        expect(res.statusCode).toBe(409);
    });

    it('no permite reactivar una inactiva si ya hay otra activa con el mismo nombre', async () => {
        const vieja = await aLocation('Obra Centro');
        await Location.updateOne({ _id: vieja._id }, { isActivo: false });
        await Location.create({ nombre: 'Obra Centro', ubicacion: 'Otra' }); // duplicado que ya existía en la base

        const res = await invoke(updateLocation, { pathParameters: { id: vieja._id }, body: { isActivo: true } });
        expect(res.statusCode).toBe(409);
    });

    it('responde 400 con un id mal formado y 404 si no existe', async () => {
        expect((await invoke(updateLocation, { pathParameters: { id: 'abc' }, body: {} })).statusCode).toBe(400);
        expect(
            (await invoke(updateLocation, { pathParameters: { id: '000000000000000000000000' }, body: {} })).statusCode,
        ).toBe(404);
    });
});

describe('DELETE /locations/{id}', () => {
    it('borra de verdad una locación sin uso (p. ej. un duplicado)', async () => {
        const loc = await aLocation();

        const res = await invoke(deleteLocation, { pathParameters: { id: loc._id } });

        expect(res.statusCode).toBe(200);
        expect(res.json).toMatchObject({ deleted: true });
        expect(await Location.findById(loc._id)).toBeNull();
        expect((await invoke(listLocations, { queryStringParameters: { includeInactive: 'true' } })).json).toEqual([]);
    });

    it('si tiene empleados asignados solo la desactiva y deja de listarse', async () => {
        const loc = await aLocation();
        const emp = await anEmployee();
        await invoke(updateEmployee, { pathParameters: { id: emp._id }, body: { idLocacion: loc._id } });

        const res = await invoke(deleteLocation, { pathParameters: { id: loc._id } });

        expect(res.json).toMatchObject({ deleted: false, deactivated: true });
        expect((await invoke(getLocation, { pathParameters: { id: loc._id } })).json.isActivo).toBe(false);
        expect((await invoke(listLocations)).json).toEqual([]);
    });

    it('si tiene movimientos de inventario solo la desactiva (conserva el historial)', async () => {
        const loc = await aLocation();
        const product = await aProduct();
        const mv = await invoke(registerInventoryMovement, {
            body: { productId: product._id, quantity: 5, type: 'SALIDA', locationId: loc._id },
        });
        expect(mv.statusCode).toBe(201);

        const res = await invoke(deleteLocation, { pathParameters: { id: loc._id } });

        expect(res.json).toMatchObject({ deleted: false, deactivated: true });
        expect(await Location.findById(loc._id)).not.toBeNull();
    });

    it('responde 404 si no existe y 400 con un id mal formado', async () => {
        expect((await invoke(deleteLocation, { pathParameters: { id: '000000000000000000000000' } })).statusCode).toBe(404);
        expect((await invoke(deleteLocation, { pathParameters: { id: 'nope' } })).statusCode).toBe(400);
    });
});

describe('POST /inventory (salidas a locación)', () => {
    it('rechaza una salida hacia una locación desactivada', async () => {
        const loc = await aLocation();
        await Location.updateOne({ _id: loc._id }, { isActivo: false });
        const product = await aProduct();

        const res = await invoke(registerInventoryMovement, {
            body: { productId: product._id, quantity: 1, type: 'SALIDA', locationId: loc._id },
        });

        expect(res.statusCode).toBe(400);
    });

    it('rechaza una salida sin locación', async () => {
        const product = await aProduct();
        const res = await invoke(registerInventoryMovement, { body: { productId: product._id, quantity: 1, type: 'SALIDA' } });
        expect(res.statusCode).toBe(400);
    });

    it('una entrada no necesita locación', async () => {
        const product = await aProduct(0);
        const res = await invoke(registerInventoryMovement, { body: { productId: product._id, quantity: 3, type: 'ENTRADA' } });
        expect(res.statusCode).toBe(201);
        expect(res.json.newStock).toBe(3);
    });
});

describe('coordenadas de la obra (asistencia por GPS)', () => {
    it('se guardan al crear y se pueden cambiar o quitar al editar', async () => {
        const res = await invoke(createLocation, {
            body: { nombre: 'Obra GPS', ubicacion: 'Centro', coordenadas: { lat: 19.43, lng: -99.13 }, radioMetros: 250.4 },
        });
        expect(res.statusCode).toBe(201);
        expect(res.json).toMatchObject({ coordenadas: { lat: 19.43, lng: -99.13 }, radioMetros: 250 });

        const id = res.json._id;
        const moved = await invoke(updateLocation, { pathParameters: { id }, body: { coordenadas: { lat: 20.1, lng: -100.2 } } });
        expect(moved.json.coordenadas).toEqual({ lat: 20.1, lng: -100.2 });
        expect(moved.json.radioMetros).toBe(250);

        const cleared = await invoke(updateLocation, { pathParameters: { id }, body: { coordenadas: null, radioMetros: null } });
        expect(cleared.statusCode).toBe(200);
        expect(cleared.json.coordenadas ?? null).toBeNull();
        expect(cleared.json.radioMetros).toBeUndefined();
    });

    it('rechaza coordenadas o radio fuera de rango', async () => {
        const bad = (body: Record<string, unknown>) => invoke(createLocation, { body: { nombre: 'X', ubicacion: 'Y', ...body } });
        expect((await bad({ coordenadas: { lat: 95, lng: 0 } })).statusCode).toBe(400);
        expect((await bad({ coordenadas: { lat: '19', lng: '-99' } })).statusCode).toBe(400);
        expect((await bad({ radioMetros: 5 })).statusCode).toBe(400);
        expect((await bad({ radioMetros: 9000 })).statusCode).toBe(400);
    });
});
