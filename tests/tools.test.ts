import { describe, expect, it } from 'vitest';
import { listToolRecords, movementConflict, registerToolMovement } from '../src/handlers/toolRecord';
import { getTool, listTools, updateTool } from '../src/handlers/tools';
import { ToolRecord } from '../src/models/ToolRecord';
import { aTool, anEmployee } from './fixtures';
import { invoke } from './helpers';

const lend = (toolId: string, employeeId: string, extra: Record<string, unknown> = {}) =>
    invoke(registerToolMovement, { body: { toolId, employeeId, type: 'SALIDA', ...extra } });
const giveBack = (toolId: string, employeeId: string, extra: Record<string, unknown> = {}) =>
    invoke(registerToolMovement, { body: { toolId, employeeId, type: 'ENTRADA', ...extra } });

describe('préstamo de herramientas', () => {
    it('al asignar queda quién la tiene, desde cuándo y el movimiento en el historial', async () => {
        const emp = await anEmployee();
        const tool = await aTool();

        const res = await lend(tool._id, emp._id, {
            timestamp: '2026-12-01T15:00:00.000Z',
            fechaDevolucionEstimada: '2026-12-05T23:59:00.000Z',
            comentario: 'Para la losa',
        });
        expect(res.statusCode).toBe(201);

        const [listed] = (await invoke(listTools)).json;
        expect(listed.estado).toBe('PRESTADO');
        expect(listed.currentHolder).toMatchObject({ _id: emp._id, nombre: 'Juan', apellidoPaterno: 'Pérez' });
        expect(listed.fechaPrestamo).toBe('2026-12-01T15:00:00.000Z');
        expect(listed.fechaDevolucionEstimada).toBe('2026-12-05T23:59:00.000Z');

        const history = await invoke(listToolRecords, { queryStringParameters: { toolId: tool._id, limit: '5' } });
        expect(history.statusCode).toBe(200);
        expect(history.json).toHaveLength(1);
        expect(history.json[0]).toMatchObject({
            type: 'SALIDA',
            comentario: 'Para la losa',
            employeeId: { _id: emp._id, nombre: 'Juan', apellidoPaterno: 'Pérez', apellidoMaterno: 'López' },
            toolId: { _id: tool._id, descripcion: 'Taladro' },
        });
    });

    it('al recibirla se libera y el historial conserva ambos movimientos, el más reciente primero', async () => {
        const emp = await anEmployee();
        const tool = await aTool();
        await lend(tool._id, emp._id, { timestamp: '2026-12-01T15:00:00.000Z' });

        const res = await giveBack(tool._id, emp._id, { timestamp: '2026-12-03T10:00:00.000Z' });
        expect(res.statusCode).toBe(201);

        const current = (await invoke(getTool, { pathParameters: { id: tool._id } })).json;
        expect(current.estado).toBe('DISPONIBLE');
        expect(current.currentHolder).toBeUndefined();
        expect(current.fechaPrestamo).toBeUndefined();

        const history = (await invoke(listToolRecords, { queryStringParameters: { toolId: tool._id } })).json;
        expect(history.map((r: { type: string }) => r.type)).toEqual(['ENTRADA', 'SALIDA']);
    });

    it('el historial se puede consultar por empleado', async () => {
        const juan = await anEmployee();
        const ana = await anEmployee({ nombre: 'Ana' });
        const taladro = await aTool();
        const pulidora = await aTool({ descripcion: 'Pulidora' });
        await lend(taladro._id, juan._id);
        await lend(pulidora._id, ana._id);

        const res = await invoke(listToolRecords, { queryStringParameters: { searchType: 'employee', id: ana._id } });

        expect(res.json).toHaveLength(1);
        expect(res.json[0].toolId.descripcion).toBe('Pulidora');
    });

    it('no deja prestar una herramienta que ya tiene otra persona', async () => {
        const juan = await anEmployee();
        const ana = await anEmployee({ nombre: 'Ana' });
        const tool = await aTool();
        await lend(tool._id, juan._id);

        const res = await lend(tool._id, ana._id);

        expect(res.statusCode).toBe(409);
        expect((await invoke(getTool, { pathParameters: { id: tool._id } })).json.currentHolder._id).toBe(juan._id);
        expect(await ToolRecord.countDocuments()).toBe(1);
    });

    it('no registra una devolución de algo que no está prestado', async () => {
        const emp = await anEmployee();
        const tool = await aTool();
        const res = await giveBack(tool._id, emp._id);
        expect(res.statusCode).toBe(409);
        expect(await ToolRecord.countDocuments()).toBe(0);
    });

    it('permite asignar una herramienta que quedó "Prestada" sin responsable (datos viejos) para corregirla', async () => {
        const emp = await anEmployee();
        const tool = await aTool({ estado: 'PRESTADO' });

        const res = await lend(tool._id, emp._id);

        expect(res.statusCode).toBe(201);
        expect((await invoke(getTool, { pathParameters: { id: tool._id } })).json.currentHolder._id).toBe(emp._id);
    });

    it('valida ids y la fecha de devolución', async () => {
        const emp = await anEmployee();
        const tool = await aTool();
        expect((await lend('tool/123', emp._id)).statusCode).toBe(400);
        expect((await invoke(listToolRecords, { queryStringParameters: { toolId: 'xyz' } })).statusCode).toBe(400);
        const res = await lend(tool._id, emp._id, {
            timestamp: '2026-12-05T10:00:00.000Z',
            fechaDevolucionEstimada: '2026-12-01T10:00:00.000Z',
        });
        expect(res.statusCode).toBe(400);
    });
});

describe('PUT /tools/{id}', () => {
    it('no deja marcarla como "Prestada" a mano (quedaría sin responsable ni historial)', async () => {
        const tool = await aTool();

        const res = await invoke(updateTool, { pathParameters: { id: tool._id }, body: { estado: 'PRESTADO' } });

        expect(res.statusCode).toBe(409);
        expect((await invoke(getTool, { pathParameters: { id: tool._id } })).json.estado).toBe('DISPONIBLE');
    });

    it('no deja liberar a mano una herramienta prestada', async () => {
        const emp = await anEmployee();
        const tool = await aTool();
        await lend(tool._id, emp._id);

        const res = await invoke(updateTool, { pathParameters: { id: tool._id }, body: { estado: 'DISPONIBLE' } });

        expect(res.statusCode).toBe(409);
    });

    it('editar datos de una herramienta prestada no borra a quién se le prestó', async () => {
        const emp = await anEmployee();
        const tool = await aTool();
        await lend(tool._id, emp._id);

        // La app manda el formulario completo, incluido el estado actual.
        const res = await invoke(updateTool, {
            pathParameters: { id: tool._id },
            body: { descripcion: 'Taladro DeWalt', estado: 'PRESTADO', currentHolder: null, fechaPrestamo: null },
        });

        expect(res.statusCode).toBe(200);
        expect(res.json.descripcion).toBe('Taladro DeWalt');
        expect(res.json.currentHolder).toMatchObject({ _id: emp._id });
        expect(res.json.fechaPrestamo).toBeDefined();
    });

    it('sí permite pasarla a reparación o baja cuando está disponible', async () => {
        const tool = await aTool();
        const res = await invoke(updateTool, { pathParameters: { id: tool._id }, body: { estado: 'EN_REPARACION' } });
        expect(res.statusCode).toBe(200);
        expect(res.json.estado).toBe('EN_REPARACION');
        expect((await lend(tool._id, (await anEmployee())._id)).statusCode).toBe(409);
    });

    it('responde 400 con un estado inexistente', async () => {
        const tool = await aTool();
        const res = await invoke(updateTool, { pathParameters: { id: tool._id }, body: { estado: 'PERDIDA' } });
        expect(res.statusCode).toBe(400);
    });
});

describe('movementConflict', () => {
    it.each([
        ['DISPONIBLE', undefined, 'SALIDA', false],
        ['PRESTADO', 'emp', 'SALIDA', true],
        ['PRESTADO', undefined, 'SALIDA', false],
        ['EN_REPARACION', undefined, 'SALIDA', true],
        ['BAJA', undefined, 'SALIDA', true],
        ['PRESTADO', 'emp', 'ENTRADA', false],
        ['DISPONIBLE', undefined, 'ENTRADA', true],
    ] as const)('estado %s (holder %s) + %s → conflicto=%s', (estado, holder, type, conflict) => {
        expect(movementConflict({ estado, currentHolder: holder }, type) !== null).toBe(conflict);
    });
});
