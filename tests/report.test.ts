import * as ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { registerAttendance, reportAttendance } from '../src/handlers/attendance';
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
        expect(sheet.getRow(2).values).toEqual([undefined, 'Juan Pérez López', 'Peón', 'X', '✔', 'X']);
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
