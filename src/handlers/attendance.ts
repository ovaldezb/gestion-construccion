import { APIGatewayProxyHandler } from 'aws-lambda';
import { executeConnection } from '../libs/db';
import { Attendance } from '../models/Attendance';
import { Employee } from '../models/Employee';
import { Location } from '../models/Location';
import { callerFrom } from '../libs/auth';
import { DEFAULT_RADIUS_METERS, distanceMeters, parseCoords, parseGps } from '../libs/geo';
import { isObjectId, json, parseBody } from '../libs/http';
import * as ExcelJS from 'exceljs';

const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Credentials': true,
};

const TYPES = ['ENTRADA', 'SALIDA'];

/** Centro de México: UTC-6 todo el año (sin horario de verano desde 2022). */
const MX_OFFSET_MS = 6 * 60 * 60 * 1000;
/** Día (yyyy-mm-dd) en hora del centro de México. */
const mxDay = (d: Date) => new Date(d.getTime() - MX_OFFSET_MS).toISOString().slice(0, 10);

/**
 * Registra una marca de asistencia.
 * - Quién la registra sale del token de Cognito (no del body), salvo que la
 *   ruta no tenga authorizer (serverless-offline): ahí se usa body.supervisorId.
 * - `clientId` (opcional) hace la llamada idempotente: si la app reintenta un
 *   registro que ya llegó (p. ej. lo tenía en cola sin internet) responde 200
 *   con el registro existente en vez de duplicarlo.
 * - `gps` (opcional) se compara contra las coordenadas de la obra
 *   (body.locationId o la obra asignada al empleado) y deja distanciaMetros y fueraDeObra.
 */
export const registerAttendance: APIGatewayProxyHandler = async (event) => {
    try {
        await executeConnection();
        const body = parseBody(event.body);
        if (!body) return json(400, { error: 'Body inválido' });

        const caller = callerFrom(event);
        const supervisorId = caller?.sub ?? (typeof body.supervisorId === 'string' ? body.supervisorId : '');
        const { employeeId, type } = body;
        const timestamp = new Date(typeof body.timestamp === 'string' ? body.timestamp : NaN);

        if (!employeeId || !type || !supervisorId || !body.timestamp) {
            return json(400, { error: 'Missing required fields: employeeId, type, timestamp' });
        }
        if (!isObjectId(employeeId)) return json(400, { error: 'employeeId inválido' });
        if (!TYPES.includes(type as string)) return json(400, { error: 'type debe ser ENTRADA o SALIDA' });
        if (Number.isNaN(timestamp.getTime())) return json(400, { error: 'timestamp inválido' });

        const clientId = typeof body.clientId === 'string' && body.clientId.trim() ? body.clientId.trim().slice(0, 100) : undefined;
        if (clientId) {
            const existing = await Attendance.findOne({ clientId });
            if (existing) return json(200, existing);
        }

        const gps = body.gps === undefined || body.gps === null ? null : parseGps(body.gps);
        if (body.gps && !gps) return json(400, { error: 'gps inválido: se espera { lat, lng, precision? }' });
        if (body.locationId && !isObjectId(body.locationId)) return json(400, { error: 'locationId inválido' });

        const employee = await Employee.findById(employeeId);
        if (!employee) return json(404, { error: 'Empleado no encontrado' });
        if (employee.isActivo === false) return json(409, { error: 'El empleado está dado de baja' });

        const record: Record<string, unknown> = {
            employeeId,
            type,
            timestamp,
            supervisorId,
            supervisorNombre: caller?.nombre,
            supervisorEmail: caller?.email,
            clientId,
        };

        const locationId = (body.locationId as string | undefined) ?? employee.idLocacion?.toString();
        if (locationId) record.locationId = locationId;
        if (gps) {
            record.gps = gps;
            const location = locationId ? await Location.findById(locationId) : null;
            const obra = parseCoords(location?.coordenadas);
            if (obra) {
                const distancia = Math.round(distanceMeters(gps, obra));
                record.distanciaMetros = distancia;
                record.fueraDeObra = distancia > (location?.radioMetros ?? DEFAULT_RADIUS_METERS);
            }
        }

        try {
            const attendance = await Attendance.create(record);
            return json(201, attendance);
        } catch (error) {
            // Dos reintentos simultáneos con el mismo clientId: gana el primero.
            if (clientId && (error as { code?: number }).code === 11000) {
                const existing = await Attendance.findOne({ clientId });
                if (existing) return json(200, existing);
            }
            throw error;
        }
    } catch (error) {
        console.error('Error registering attendance', error);
        return json(500, { error: 'Error registering attendance' });
    }
};

/** Filtros: employeeId, locationId, startDate, endDate, limit. */
export const listAttendance: APIGatewayProxyHandler = async (event) => {
    try {
        await executeConnection();
        const { employeeId, locationId, startDate, endDate, limit } = event.queryStringParameters || {};

        const query: Record<string, any> = {};
        if (employeeId) {
            if (!isObjectId(employeeId)) return json(400, { error: 'employeeId inválido' });
            query.employeeId = employeeId;
        }
        if (locationId) {
            if (!isObjectId(locationId)) return json(400, { error: 'locationId inválido' });
            query.locationId = locationId;
        }
        if (startDate || endDate) {
            query.timestamp = {};
            if (startDate) query.timestamp.$gte = new Date(startDate);
            if (endDate) query.timestamp.$lte = new Date(endDate);
        }

        let dbQuery = Attendance.find(query)
            .populate('employeeId', 'nombre apellidoPaterno apellidoMaterno puesto')
            .populate('locationId', 'nombre')
            .sort({ timestamp: -1 });

        const max = limit ? parseInt(limit, 10) : NaN;
        if (Number.isInteger(max) && max > 0) dbQuery = dbQuery.limit(max);

        return json(200, await dbQuery);
    } catch (error) {
        console.error('Error listing attendance', error);
        return json(500, { error: 'Error listing attendance' });
    }
};

export const reportAttendance: APIGatewayProxyHandler = async (event) => {
    try {
        await executeConnection();
        const { startDate, endDate } = event.queryStringParameters || {};

        if (!startDate || !endDate) {
            return {
                statusCode: 400,
                headers,
                body: JSON.stringify({ error: 'startDate and endDate are required' }),
            };
        }

        const start = new Date(startDate);
        const end = new Date(endDate);

        if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return json(400, { error: 'Fechas inválidas' });

        // Días del calendario pedidos (la hora no cuenta)
        start.setUTCHours(0, 0, 0, 0);
        end.setUTCHours(23, 59, 59, 999);

        // Generar lista de días en el rango (L M M J V...)
        const days = [];
        let currentDay = new Date(start);
        while (currentDay <= end) {
            days.push(new Date(currentDay));
            currentDay.setUTCDate(currentDay.getUTCDate() + 1);
        }

        // Asistencias de ENTRADA en el rango, con los días en hora de México: en UTC, lo
        // registrado después de las 18:00 caía en el día siguiente.
        const attendances = await Attendance.find({
            type: 'ENTRADA',
            timestamp: { $gte: new Date(start.getTime() + MX_OFFSET_MS), $lte: new Date(end.getTime() + MX_OFFSET_MS) }
        });

        // Activos, más quien vino en el rango aunque ya esté de baja: si no, falta en la nómina.
        const employees = await Employee.find({ $or: [{ isActivo: true }, { _id: { $in: attendances.map((a) => a.employeeId) } }] })
            .sort({ apellidoPaterno: 1, apellidoMaterno: 1, nombre: 1 });

        // Map para la búsqueda rápida de asistencias: { "employeeId_YYYY-MM-DD": true }
        const attendanceMap = new Set<string>();
        const daysWithList = new Set<string>();
        attendances.forEach(att => {
            const empId = att.employeeId.toString();
            const dateStr = mxDay(att.timestamp);
            attendanceMap.add(`${empId}_${dateStr}`);
            daysWithList.add(dateStr);
        });

        // Construir Excel
        const workbook = new ExcelJS.Workbook();
        const worksheet = workbook.addWorksheet('Reporte de Asistencias');

        // Headers
        const headerDays = days.map(d => {
            const diasSemana = ['Dom', 'Lun', 'Mar', 'Mie', 'Jue', 'Vie', 'Sab'];
            const meses = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
            return `${diasSemana[d.getUTCDay()]} ${d.getUTCDate()} ${meses[d.getUTCMonth()]}`;
        });

        const columnHeaders = ['Empleado', 'Puesto', ...headerDays];
        worksheet.addRow(columnHeaders);

        // Header Styling
        const headerRow = worksheet.getRow(1);
        headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        headerRow.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: 'FF4CAF50' }, // Green background
        };
        headerRow.alignment = { horizontal: 'center', vertical: 'middle' };

        worksheet.getColumn(1).width = 35; // Wider Employee column
        worksheet.getColumn(2).width = 20; // Puesto column

        // Filas de datos
        for (const emp of employees) {
            const empName = `${emp.nombre} ${emp.apellidoPaterno} ${emp.apellidoMaterno ?? ''}`.trim() + (emp.isActivo === false ? ' (baja)' : '');

            // Si es Oficial de albañil mostrar especialidad
            let puestoCompleto = emp.puesto || 'Desconocido';
            if (emp.puesto === 'Oficial de albañil' && emp.especialidad) {
                puestoCompleto = `${emp.puesto} (${emp.especialidad})`;
            }

            const rowData: (string | number)[] = [empName, puestoCompleto];

            for (const day of days) {
                const dayStr = day.toISOString().split('T')[0];
                const key = `${emp._id}_${dayStr}`;
                // Un día en que nadie checó (domingo, sin lista) no es falta de todos.
                rowData.push(attendanceMap.has(key) ? '✔' : daysWithList.has(dayStr) ? 'X' : '—');
            }

            const row = worksheet.addRow(rowData);

            // Center align the checkmarks (starting from column 3)
            for (let i = 3; i <= rowData.length; i++) {
                row.getCell(i).alignment = { horizontal: 'center' };
                if (row.getCell(i).value === '✔') {
                    row.getCell(i).font = { color: { argb: 'FF008000' }, bold: true }; // Dark green
                } else if (row.getCell(i).value === 'X') {
                    row.getCell(i).font = { color: { argb: 'FFFF0000' }, bold: true }; // Red
                }
            }
        }

        const buffer = await workbook.xlsx.writeBuffer();

        return {
            statusCode: 200,
            isBase64Encoded: true,
            headers: {
                ...headers,
                'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                'Content-Disposition': 'attachment; filename="reporte_asistencia.xlsx"'
            },
            body: Buffer.from(buffer).toString('base64'),
        };
    } catch (error) {
        console.error("Error generating report:", error);
        return {
            statusCode: 500,
            headers,
            body: JSON.stringify({ error: 'Error generating report', details: error }),
        };
    }
};
