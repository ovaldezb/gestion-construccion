import * as ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { registerAttendance, reportAttendance } from '../src/handlers/attendance';
import { deleteEmployee } from '../src/handlers/employees';
import { anEmployee } from './fixtures';
import { invoke } from './helpers';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

describe('GET /attendance/report', () => {
    it('regresa un .xlsx válido en base64 para que API Gateway lo entregue como binario', async () => {
        const emp = await anEmployee();
        await invoke(registerAttendance, {
            body: { employeeId: emp._id, type: 'ENTRADA', supervisorId: 'sup', timestamp: '2026-12-02T14:00:00.000Z' },
        });

        const res = await invoke(reportAttendance, { queryStringParameters: { startDate: '2026-12-01', endDate: '2026-12-03' } });

        expect(res.statusCode).toBe(200);
        expect(res.isBase64Encoded).toBe(true);
        expect(res.headers?.['Content-Type']).toBe(XLSX);

        const bytes = Buffer.from(res.body, 'base64');
        expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK'); // un .xlsx es un ZIP

        const book = new ExcelJS.Workbook();
        await book.xlsx.load(bytes as unknown as ArrayBuffer);
        const sheet = book.getWorksheet('Reporte de Asistencias')!;
        expect(sheet.getRow(1).values).toEqual([undefined, 'Empleado', 'Puesto', 'Mar 1 Dic', 'Mie 2 Dic', 'Jue 3 Dic']);
        expect(sheet.getRow(2).values).toEqual([undefined, 'Juan Pérez López', 'Peón', '—', '✔', '—']);
    });

    const table = async (startDate: string, endDate: string) => {
        const res = await invoke(reportAttendance, { queryStringParameters: { startDate, endDate } });
        const book = new ExcelJS.Workbook();
        await book.xlsx.load(Buffer.from(res.body, 'base64') as unknown as ArrayBuffer);
        const sheet = book.getWorksheet('Reporte de Asistencias')!;
        return Array.from({ length: sheet.rowCount - 1 }, (_, i) => (sheet.getRow(i + 2).values as unknown[]).slice(1));
    };
    const enter = (employeeId: string, timestamp: string) =>
        invoke(registerAttendance, { body: { employeeId, type: 'ENTRADA', supervisorId: 'sup', timestamp } });

    it('usa el día de México: una entrada de las 19:00 no cae en el día siguiente', async () => {
        const emp = await anEmployee();
        await enter(emp._id, '2026-12-03T01:00:00.000Z'); // 2 de diciembre, 19:00
        expect(await table('2026-12-02', '2026-12-03')).toEqual([['Juan Pérez López', 'Peón', '✔', '—']]);
        expect(await table('2026-12-03', '2026-12-03')).toEqual([['Juan Pérez López', 'Peón', '—']]);
    });

    it('incluye a quien vino y ya está de baja, y solo marca falta los días con lista', async () => {
        const ana = await anEmployee({ nombre: 'Ana', apellidoPaterno: 'Arce' });
        const beto = await anEmployee({ nombre: 'Beto', apellidoPaterno: 'Báez' });
        const caro = await anEmployee({ nombre: 'Caro', apellidoPaterno: 'Cano' });
        await enter(ana._id, '2026-12-05T14:00:00.000Z');
        await invoke(deleteEmployee, { pathParameters: { id: ana._id } });
        await invoke(deleteEmployee, { pathParameters: { id: caro._id } });
        expect(await table('2026-12-05', '2026-12-06')).toEqual([
            ['Ana Arce López (baja)', 'Peón', '✔', '—'],
            ['Beto Báez López', 'Peón', 'X', '—'],
        ]);
        expect(beto.isActivo).toBe(true);
    });

    it('pide el rango de fechas', async () => {
        const res = await invoke(reportAttendance, { queryStringParameters: { startDate: '2026-12-01' } });
        expect(res.statusCode).toBe(400);
    });

    it('API Gateway declara el tipo xlsx como binario (si no, el archivo llega dañado)', () => {
        const config = readFileSync(join(__dirname, '..', 'serverless.ts'), 'utf8');
        expect(config).toMatch(new RegExp(`binaryMediaTypes:\\s*\\[[^\\]]*'${XLSX}'`));
    });
});
