import mongoose from 'mongoose';
import { describe, expect, it } from 'vitest';
import { listAttendance, reportAttendance } from '../src/handlers/attendance';
import { registerToolMovement } from '../src/handlers/toolRecord';
import { getTool } from '../src/handlers/tools';
import { BACKUP, aplicar, contar, deshacer, planear } from '../scripts/backfill-horas-6h';
import { aTool, anEmployee } from './fixtures';
import { invoke } from './helpers';

const H = 3_600_000;
const oid = (s: string) => new mongoose.Types.ObjectId(s);
const db = () => mongoose.connection.db!;
const VIEJA = new Date('2026-12-11T22:00:00.000Z'); // 16:00 en México, cuando se registró

async function datos() {
    const emp = await anEmployee();
    const [vigente, devuelta] = [await aTool(), await aTool({ descripcion: 'Pulidora' })];
    const doc = (created: Date, horas: number, extra: object) => ({ createdAt: created, updatedAt: created, timestamp: new Date(+created - horas * H + 150), ...extra });
    const marca = { employeeId: oid(emp._id), supervisorId: 's', type: 'ENTRADA' };
    const mov = { employeeId: oid(emp._id), photoUrls: [], type: 'SALIDA' };
    await db().collection('attendances').insertMany([
        doc(VIEJA, 6, marca),
        doc(VIEJA, 0, { ...marca, type: 'SALIDA', clientId: 'ok' }), // ya estaba bien
        doc(VIEJA, 5, marca), // capturada a mano, no son 6 h
        doc(new Date('2026-12-20T18:00:00.000Z'), 6, marca), // posterior al arreglo de la app
    ]);
    await db().collection('toolrecords').insertMany([
        doc(VIEJA, 6, { ...mov, toolId: oid(vigente._id) }),
        doc(VIEJA, 6, { ...mov, toolId: oid(devuelta._id) }),
        doc(VIEJA, 30, { ...mov, toolId: oid(devuelta._id) }),
    ]);
    await db().collection('tools').updateOne({ _id: oid(vigente._id) }, { $set: { estado: 'PRESTADO', currentHolder: oid(emp._id), fechaPrestamo: new Date(+VIEJA - 6 * H + 150) } });
    return { emp, vigente };
}
const foto = async () =>
    JSON.stringify(await Promise.all(['attendances', 'toolrecords', 'tools', 'employees'].map((c) => db().collection(c).find().sort({ _id: 1 }).toArray())));
const N = { attendances: 1, toolrecords: 2, tools: 1 };

describe('corrección de las 6 horas', () => {
    it('corrige solo los desfasados, no toca updatedAt y se puede deshacer exacto', async () => {
        const { emp, vigente } = await datos();
        const antes = await foto();
        expect(contar(await planear(db()))).toEqual(N);
        expect(await foto()).toBe(antes); // revisar no escribe

        expect(await aplicar(db(), N)).toEqual(N);
        const marcas = await db().collection('attendances').find().toArray();
        expect(marcas.map((m) => Math.abs(Math.round((+m.createdAt - +m.timestamp) / H)))).toEqual([0, 0, 5, 6]);
        expect(marcas.every((m) => +m.updatedAt === +m.createdAt)).toBe(true);
        const t = (await invoke(getTool, { pathParameters: { id: vigente._id } })).json;
        expect([t.estado, t.fechaPrestamo, t.currentHolder._id]).toEqual(['PRESTADO', '2026-12-11T22:00:00.150Z', emp._id]);
        expect(contar(await planear(db()))).toEqual({ attendances: 0, toolrecords: 0, tools: 0 }); // repetir no suma otras 6 h

        expect(await deshacer(db())).toEqual(N);
        expect(await foto()).toBe(antes);
        expect(await db().collection(BACKUP).countDocuments()).toBe(0);
    });

    it('si los números no son los esperados no cambia nada', async () => {
        await datos();
        const antes = await foto();
        await expect(aplicar(db())).rejects.toThrow('no se modificó nada');
        expect(await foto()).toBe(antes);
        expect(await db().collection(BACKUP).countDocuments()).toBe(0);
    });

    it('después de corregir, la app sigue leyendo y recibiendo igual', async () => {
        const { emp, vigente } = await datos();
        await aplicar(db(), N);
        expect((await invoke(listAttendance, { queryStringParameters: { employeeId: emp._id } })).json).toHaveLength(4);
        expect((await invoke(reportAttendance, { queryStringParameters: { startDate: '2026-12-08', endDate: '2026-12-14' } })).statusCode).toBe(200);
        const back = await invoke(registerToolMovement, { body: { toolId: vigente._id, employeeId: emp._id, type: 'ENTRADA', timestamp: '2026-12-28T15:00:00.000Z' } });
        expect(back.statusCode).toBe(201);
    });
});
