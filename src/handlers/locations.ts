import { APIGatewayProxyHandler } from 'aws-lambda';
import { executeConnection } from '../libs/db';
import { CASE_AND_ACCENT_INSENSITIVE, isObjectId, json, parseBody } from '../libs/http';
import { Location } from '../models/Location';
import { Employee } from '../models/Employee';
import { Inventory } from '../models/Inventory';

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value.trim() : undefined);

/** Otra locación activa con el mismo nombre (sin importar mayúsculas/acentos). */
const findActiveDuplicate = (nombre: string, excludeId?: string) =>
    Location.findOne({
        nombre,
        isActivo: { $ne: false },
        ...(excludeId ? { _id: { $ne: excludeId } } : {}),
    }).collation(CASE_AND_ACCENT_INSENSITIVE);

const duplicateError = (nombre: string) => ({ error: `Ya existe una locación activa llamada "${nombre}".` });

export const createLocation: APIGatewayProxyHandler = async (event) => {
    try {
        await executeConnection();
        const body = parseBody(event.body);
        const nombre = text(body?.nombre);
        const ubicacion = text(body?.ubicacion);
        if (!nombre || !ubicacion) {
            return json(400, { error: 'nombre y ubicacion son obligatorios' });
        }

        const existing = await Location.findOne({ nombre }).collation(CASE_AND_ACCENT_INSENSITIVE).sort({ isActivo: -1 });
        if (existing && existing.isActivo !== false) {
            return json(409, { ...duplicateError(existing.nombre), location: existing });
        }
        if (existing) {
            // Se había dado de baja: se reactiva en lugar de crear un duplicado.
            existing.isActivo = true;
            existing.ubicacion = ubicacion;
            await existing.save();
            return json(200, existing);
        }

        const location = await Location.create({ nombre, ubicacion });
        return json(201, location);
    } catch (error) {
        console.error('Error creating location', error);
        return json(500, { error: 'Error creating location' });
    }
};

/** Por defecto solo activas; `?includeInactive=true` para la pantalla de administración. */
export const listLocations: APIGatewayProxyHandler = async (event) => {
    try {
        await executeConnection();
        const includeInactive = event.queryStringParameters?.includeInactive === 'true';
        const locations = await Location.find(includeInactive ? {} : { isActivo: { $ne: false } })
            .collation(CASE_AND_ACCENT_INSENSITIVE)
            .sort({ nombre: 1 });
        return json(200, locations);
    } catch (error) {
        console.error('Error listing locations', error);
        return json(500, { error: 'Error listing locations' });
    }
};

export const getLocation: APIGatewayProxyHandler = async (event) => {
    try {
        await executeConnection();
        const id = event.pathParameters?.id;
        if (!isObjectId(id)) return json(400, { error: 'id inválido' });

        const location = await Location.findById(id);
        if (!location) return json(404, { message: 'Location not found' });
        return json(200, location);
    } catch (error) {
        console.error('Error getting location', error);
        return json(500, { error: 'Error getting location' });
    }
};

export const updateLocation: APIGatewayProxyHandler = async (event) => {
    try {
        await executeConnection();
        const id = event.pathParameters?.id;
        if (!isObjectId(id)) return json(400, { error: 'id inválido' });
        const body = parseBody(event.body);
        if (!body) return json(400, { error: 'Body inválido' });

        const location = await Location.findById(id);
        if (!location) return json(404, { message: 'Location not found' });

        const nombre = text(body.nombre);
        const ubicacion = text(body.ubicacion);
        if (nombre === '' || ubicacion === '') {
            return json(400, { error: 'nombre y ubicacion no pueden quedar vacíos' });
        }
        if (nombre !== undefined) location.nombre = nombre;
        if (ubicacion !== undefined) location.ubicacion = ubicacion;
        if (typeof body.isActivo === 'boolean') location.isActivo = body.isActivo;

        if (location.isActivo !== false && (await findActiveDuplicate(location.nombre, id))) {
            return json(409, duplicateError(location.nombre));
        }

        await location.save();
        return json(200, location);
    } catch (error) {
        console.error('Error updating location', error);
        return json(500, { error: 'Error updating location' });
    }
};

/**
 * Borra la locación. Si ya tiene empleados o movimientos de inventario ligados,
 * solo la desactiva para no romper ese historial (deja de salir en las listas).
 */
export const deleteLocation: APIGatewayProxyHandler = async (event) => {
    try {
        await executeConnection();
        const id = event.pathParameters?.id;
        if (!isObjectId(id)) return json(400, { error: 'id inválido' });

        const location = await Location.findById(id);
        if (!location) return json(404, { message: 'Location not found' });

        const [hasEmployees, hasInventory] = await Promise.all([
            Employee.exists({ idLocacion: id }),
            Inventory.exists({ locationId: id }),
        ]);

        if (hasEmployees || hasInventory) {
            location.isActivo = false;
            await location.save();
            return json(200, {
                deleted: false,
                deactivated: true,
                message: 'La locación tiene empleados o movimientos de inventario: se desactivó y ya no aparecerá en las listas.',
                location,
            });
        }

        await location.deleteOne();
        return json(200, { deleted: true, deactivated: false, message: 'Locación eliminada.' });
    } catch (error) {
        console.error('Error deleting location', error);
        return json(500, { error: 'Error deleting location' });
    }
};
