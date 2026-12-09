import { createEmployee } from '../src/handlers/employees';
import { createLocation } from '../src/handlers/locations';
import { createProduct } from '../src/handlers/products';
import { createTool } from '../src/handlers/tools';
import { invoke } from './helpers';

export async function anEmployee(overrides: Record<string, unknown> = {}) {
    const res = await invoke(createEmployee, {
        body: { nombre: 'Juan', apellidoPaterno: 'Pérez', apellidoMaterno: 'López', puesto: 'Peón', tipoEmpleado: 'FIJO', ...overrides },
    });
    if (res.statusCode !== 201) throw new Error(res.body);
    return res.json;
}

export async function aTool(overrides: Record<string, unknown> = {}) {
    const res = await invoke(createTool, { body: { descripcion: 'Taladro', tipo: 'Eléctrica', ...overrides } });
    if (res.statusCode !== 201) throw new Error(res.body);
    return res.json;
}

export async function aLocation(nombre = 'Obra Centro', ubicacion = 'Av. Reforma 123') {
    const res = await invoke(createLocation, { body: { nombre, ubicacion } });
    if (res.statusCode !== 201) throw new Error(res.body);
    return res.json;
}

export async function aProduct(cantidad = 100) {
    const res = await invoke(createProduct, { body: { nombre: 'Cemento', descripcion: 'Saco 50kg', unidad: 'bulto', cantidad } });
    if (res.statusCode !== 201) throw new Error(res.body);
    return res.json;
}
