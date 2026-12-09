import { describe, expect, it } from 'vitest';
import { listAttendance, registerAttendance } from '../src/handlers/attendance';
import { createLocation } from '../src/handlers/locations';
import { updateEmployee } from '../src/handlers/employees';
import { Attendance } from '../src/models/Attendance';
import { anEmployee } from './fixtures';
import { invoke } from './helpers';

const claims = { sub: 'sub-123', email: 'super@obra.mx', given_name: 'Rosa', family_name: 'Gómez', 'custom:PROFILE': 'SUPERVISOR' };
const mark = (body: Record<string, unknown>, withClaims: Record<string, string> | null = claims) =>
    invoke(registerAttendance, { body: { type: 'ENTRADA', timestamp: '2026-12-08T14:00:00.000Z', ...body }, claims: withClaims ?? undefined });

// Obra en el Zócalo de la CDMX; ~111 m por cada 0.001° de latitud.
const ZOCALO = { lat: 19.4326, lng: -99.1332 };
async function obra(extra: Record<string, unknown> = {}) {
    const res = await invoke(createLocation, { body: { nombre: 'Obra Zócalo', ubicacion: 'Centro', coordenadas: ZOCALO, ...extra } });
    expect(res.statusCode).toBe(201);
    return res.json;
}

describe('registro de asistencia', () => {
    it('quién registra sale del token, aunque la app mande otro supervisorId', async () => {
        const emp = await anEmployee();
        const res = await mark({ employeeId: emp._id, supervisorId: 'SUPERVISOR_DEV_USER' });
        expect(res.statusCode).toBe(201);
        expect(res.json).toMatchObject({ supervisorId: 'sub-123', supervisorNombre: 'Rosa Gómez', supervisorEmail: 'super@obra.mx' });
    });

    it('sin authorizer (serverless-offline) usa el supervisorId del body', async () => {
        const emp = await anEmployee();
        const res = await mark({ employeeId: emp._id, supervisorId: 'LOCAL' }, null);
        expect(res.statusCode).toBe(201);
        expect(res.json.supervisorId).toBe('LOCAL');
        expect((await mark({ employeeId: emp._id }, null)).statusCode).toBe(400);
    });

    it('valida employeeId, type y timestamp sin tronar con 500', async () => {
        const emp = await anEmployee();
        expect((await mark({ employeeId: 'no-es-id' })).statusCode).toBe(400);
        expect((await mark({ employeeId: emp._id, type: 'COMIDA' })).statusCode).toBe(400);
        expect((await mark({ employeeId: emp._id, timestamp: 'ayer' })).statusCode).toBe(400);
        expect((await mark({ employeeId: '0123456789abcdef01234567' })).statusCode).toBe(404);
    });

    it('rechaza empleados dados de baja', async () => {
        const emp = await anEmployee();
        await invoke(updateEmployee, { pathParameters: { id: emp._id }, body: { isActivo: false } });
        const res = await mark({ employeeId: emp._id });
        expect(res.statusCode).toBe(409);
    });

    it('con clientId un reintento no duplica el registro', async () => {
        const emp = await anEmployee();
        const first = await mark({ employeeId: emp._id, clientId: 'cola-1' });
        const again = await mark({ employeeId: emp._id, clientId: 'cola-1' });
        expect(first.statusCode).toBe(201);
        expect(again.statusCode).toBe(200);
        expect(again.json._id).toBe(first.json._id);
        expect(await Attendance.countDocuments()).toBe(1);

        // Reintentos simultáneos: el índice único evita el duplicado.
        const both = await Promise.all([mark({ employeeId: emp._id, clientId: 'cola-2' }), mark({ employeeId: emp._id, clientId: 'cola-2' })]);
        expect(both.map((r) => r.statusCode).sort()).toEqual([200, 201]);
        expect(await Attendance.countDocuments()).toBe(2);
    });

    it('guarda la hora que manda la app, no la de llegada', async () => {
        const emp = await anEmployee();
        const res = await mark({ employeeId: emp._id, timestamp: '2026-12-01T13:05:00.000Z' });
        expect(res.json.timestamp).toBe('2026-12-01T13:05:00.000Z');
    });
});

describe('asistencia con GPS', () => {
    it('dentro del radio de la obra asignada al empleado', async () => {
        const loc = await obra();
        const emp = await anEmployee({ idLocacion: loc._id });
        const res = await mark({ employeeId: emp._id, gps: { lat: 19.4329, lng: -99.1332, precision: 12.4 } });
        expect(res.statusCode).toBe(201);
        expect(res.json).toMatchObject({ locationId: loc._id, fueraDeObra: false, gps: { lat: 19.4329, lng: -99.1332, precision: 12 } });
        expect(res.json.distanciaMetros).toBeGreaterThan(25);
        expect(res.json.distanciaMetros).toBeLessThan(40);
    });

    it('fuera del radio (300 m por defecto o el de la obra)', async () => {
        const loc = await obra();
        const emp = await anEmployee({ idLocacion: loc._id });
        const lejos = await mark({ employeeId: emp._id, gps: { lat: 19.4366, lng: -99.1332 } }); // ~445 m
        expect(lejos.json.fueraDeObra).toBe(true);

        const amplia = await invoke(createLocation, { body: { nombre: 'Obra amplia', ubicacion: 'X', coordenadas: ZOCALO, radioMetros: 600 } });
        const res = await mark({ employeeId: emp._id, locationId: amplia.json._id, gps: { lat: 19.4366, lng: -99.1332 } });
        expect(res.json).toMatchObject({ locationId: amplia.json._id, fueraDeObra: false });
    });

    it('sin coordenadas de la obra guarda el GPS pero no juzga', async () => {
        const emp = await anEmployee();
        const res = await mark({ employeeId: emp._id, gps: { lat: 19.4, lng: -99.1 } });
        expect(res.statusCode).toBe(201);
        expect(res.json.gps).toEqual({ lat: 19.4, lng: -99.1 });
        expect(res.json.fueraDeObra).toBeUndefined();
        expect(res.json.distanciaMetros).toBeUndefined();
    });

    it('rechaza un GPS mal formado', async () => {
        const emp = await anEmployee();
        expect((await mark({ employeeId: emp._id, gps: { lat: 200, lng: 0 } })).statusCode).toBe(400);
        expect((await mark({ employeeId: emp._id, gps: 'aquí' })).statusCode).toBe(400);
    });

    it('la lista trae el nombre de la obra y filtra por obra', async () => {
        const loc = await obra();
        const emp = await anEmployee({ idLocacion: loc._id });
        const otro = await anEmployee({ nombre: 'Pedro' });
        await mark({ employeeId: emp._id });
        await mark({ employeeId: otro._id });

        const res = await invoke(listAttendance, { queryStringParameters: { locationId: loc._id } });
        expect(res.statusCode).toBe(200);
        expect(res.json).toHaveLength(1);
        expect(res.json[0].locationId).toMatchObject({ _id: loc._id, nombre: 'Obra Zócalo' });
        expect((await invoke(listAttendance, { queryStringParameters: { employeeId: 'x' } })).statusCode).toBe(400);
    });
});
