import { afterEach, describe, expect, it } from 'vitest';
import { getEmployee, updateEmployee } from '../src/handlers/employees';
import { registerToolMovement } from '../src/handlers/toolRecord';
import { getTool, updateTool } from '../src/handlers/tools';
import { createUser, listUsers, toggleUserStatus } from '../src/handlers/users';
import { aLocation, aTool, anEmployee } from './fixtures';
import { invoke } from './helpers';

const as = (profile?: string) => ({ sub: 's1', email: 'a@b.mx', ...(profile ? { 'custom:PROFILE': profile } : {}) });

describe('usuarios: solo ADMIN', () => {
    afterEach(() => {
        delete process.env.IS_OFFLINE;
    });

    it('rechaza a un supervisor, a alguien sin perfil y a quien no trae sesión', async () => {
        for (const handler of [createUser, listUsers, toggleUserStatus]) {
            expect((await invoke(handler, { claims: as('SUPERVISOR'), body: {} })).statusCode).toBe(403);
            expect((await invoke(handler, { claims: as(), body: {} })).statusCode).toBe(403);
            expect((await invoke(handler, { body: {} })).statusCode).toBe(403);
        }
    });

    it('deja pasar a un ADMIN, y en local sin authorizer', async () => {
        // 400: pasó el permiso y llegó a la validación de datos.
        expect((await invoke(createUser, { claims: as('ADMIN'), body: {} })).statusCode).toBe(400);
        process.env.IS_OFFLINE = 'true';
        expect((await invoke(createUser, { body: {} })).statusCode).toBe(400);
    });
});

describe('PUT /employees/{id}', () => {
    it('null quita la obra; si no viene, se queda', async () => {
        const obra = await aLocation();
        const emp = await anEmployee({ idLocacion: obra._id });
        const id = { pathParameters: { id: emp._id } };
        const current = async () => (await invoke(getEmployee, id)).json;

        await invoke(updateEmployee, { ...id, body: { puesto: 'Cabo de obra' } });
        expect((await current()).idLocacion._id).toBe(obra._id);

        const res = await invoke(updateEmployee, { ...id, body: { puesto: 'Residente', idLocacion: null } });
        expect(res.statusCode).toBe(200);
        expect(await current()).toMatchObject({ puesto: 'Residente', nombre: 'Juan' });
        expect((await current()).idLocacion).toBeUndefined();
    });
});

describe('PUT /tools/{id}: fecha de devolución', () => {
    it('se pone, se quita y se valida en una prestada; en una disponible no aplica', async () => {
        const emp = await anEmployee();
        const tool = await aTool();
        const id = { pathParameters: { id: tool._id } };
        const due = async () => (await invoke(getTool, id)).json.fechaDevolucionEstimada;
        const put = (fechaDevolucionEstimada: unknown) => invoke(updateTool, { ...id, body: { fechaDevolucionEstimada } });

        await put('2026-12-20T00:00:00.000Z');
        expect(await due()).toBeUndefined();

        await invoke(registerToolMovement, { body: { toolId: tool._id, employeeId: emp._id, type: 'SALIDA', timestamp: '2026-12-10T15:00:00.000Z' } });
        expect((await put('2026-12-20T00:00:00.000Z')).statusCode).toBe(200);
        expect(await due()).toBe('2026-12-20T00:00:00.000Z');
        expect((await put('2026-12-01T00:00:00.000Z')).statusCode).toBe(400);
        expect((await put('mañana')).statusCode).toBe(400);
        expect(await due()).toBe('2026-12-20T00:00:00.000Z');
        await put(null);
        expect(await due()).toBeUndefined();
    });
});
