/**
 * Corrección única (2026-12): versiones viejas de la app mandaban la hora local sin zona y el
 * backend la guardó como UTC, 6 horas antes. Suma 6 h a esas asistencias, movimientos de
 * herramienta y a la fecha de entrega de los préstamos vigentes que salen de ellos.
 *
 * Lo corre .github/workflows/backfill-horas-6h.yml: revisar (por defecto), aplicar o deshacer.
 */
import mongoose from 'mongoose';

type Db = NonNullable<typeof mongoose.connection.db>;
type Session = mongoose.mongo.ClientSession;

export const BACKUP = 'backfill_horas_6h';
const SEIS_HORAS = 6 * 60 * 60 * 1000;
/** Desde el 15 de diciembre la app manda bien la hora: después de esto no se toca nada. */
const CORTE = new Date('2026-12-16T06:00:00.000Z');
/** Contado en producción el 2026-12-27 (27 préstamos visibles y 1 de una herramienta eliminada); con otros números no se aplica. */
export const ESPERADO = { attendances: 26, toolrecords: 33, tools: 28 };

interface Cambio {
    coleccion: 'attendances' | 'toolrecords' | 'tools';
    id: mongoose.Types.ObjectId;
    campo: 'timestamp' | 'fechaPrestamo';
    antes: Date;
    despues: Date;
}
export type Conteo = Record<Cambio['coleccion'], number>;

const desfasados = (db: Db, coleccion: string) =>
    db.collection(coleccion).find({
        createdAt: { $lt: CORTE },
        // Registrado justo 6 h después de la hora que dice tener (± 1 min).
        $expr: { $lte: [{ $abs: { $subtract: [{ $subtract: ['$createdAt', '$timestamp'] }, SEIS_HORAS] } }, 60_000] },
    });

export async function planear(db: Db): Promise<Cambio[]> {
    const mas6 = (d: Date) => new Date(d.getTime() + SEIS_HORAS);
    const cambios: Cambio[] = [];
    for (const coleccion of ['attendances', 'toolrecords'] as const) {
        for await (const r of desfasados(db, coleccion)) {
            cambios.push({ coleccion, id: r._id, campo: 'timestamp', antes: r.timestamp, despues: mas6(r.timestamp) });
            if (coleccion !== 'toolrecords' || r.type !== 'SALIDA') continue;
            const t = await db.collection('tools').findOne({ _id: r.toolId, estado: 'PRESTADO', fechaPrestamo: r.timestamp });
            if (t) cambios.push({ coleccion: 'tools', id: t._id, campo: 'fechaPrestamo', antes: t.fechaPrestamo, despues: mas6(t.fechaPrestamo) });
        }
    }
    return cambios;
}

export const contar = (cambios: Pick<Cambio, 'coleccion'>[]): Conteo => {
    const n: Conteo = { attendances: 0, toolrecords: 0, tools: 0 };
    for (const c of cambios) n[c.coleccion]++;
    return n;
};

/** Cambia `de` → `a` solo si el valor sigue siendo el que se leyó; si no, cancela todo. */
async function escribir(db: Db, session: Session, cambios: Cambio[], de: 'antes' | 'despues', a: 'antes' | 'despues') {
    for (const c of cambios) {
        const r = await db.collection(c.coleccion).updateOne({ _id: c.id, [c.campo]: c[de] }, { $set: { [c.campo]: c[a] } }, { session });
        if (r.modifiedCount !== 1) throw new Error(`Un registro de ${c.coleccion} cambió mientras tanto: no se modificó nada.`);
    }
}

export async function aplicar(db: Db, esperado: Conteo = ESPERADO): Promise<Conteo> {
    const cambios = await planear(db);
    const n = contar(cambios);
    if (JSON.stringify(n) !== JSON.stringify(esperado)) {
        throw new Error(`Se esperaba ${JSON.stringify(esperado)} y hay ${JSON.stringify(n)}: no se modificó nada.`);
    }
    await mongoose.connection.transaction(async (session) => {
        await db.collection(BACKUP).insertMany(cambios.map((c) => ({ ...c })), { session });
        await escribir(db, session, cambios, 'antes', 'despues');
    });
    return n;
}

export async function deshacer(db: Db): Promise<Conteo> {
    const cambios = (await db.collection(BACKUP).find().toArray()) as unknown as Cambio[];
    await mongoose.connection.transaction(async (session) => {
        await escribir(db, session, cambios, 'despues', 'antes');
        await db.collection(BACKUP).deleteMany({}, { session });
    });
    return contar(cambios);
}

async function main(modo = 'revisar') {
    if (!process.env.MONGODB_URI) throw new Error('Falta MONGODB_URI');
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10_000 });
    try {
        const db = mongoose.connection.db!;
        // Solo conteos: nada de nombres ni datos de empleados en la bitácora.
        if (modo === 'aplicar') console.log('Corregidos:', await aplicar(db), 'Quedan:', contar(await planear(db)));
        else if (modo === 'deshacer') console.log('Regresados a como estaban:', await deshacer(db));
        else {
            const cambios = await planear(db);
            console.log('Por corregir (no se modificó nada):', contar(cambios), 'Esperado:', ESPERADO);
            const ids = [...new Map(cambios.filter((c) => c.coleccion === 'tools').map((c) => [String(c.id), c.id])).values()];
            const eliminadas = await db.collection('tools').countDocuments({ _id: { $in: ids }, isActivo: false });
            console.log(`Préstamos: ${ids.length} herramientas distintas, ${eliminadas} eliminadas (la web y la app no las muestran)`);
        }
    } finally {
        await mongoose.disconnect();
    }
}

if (require.main === module) {
    main(process.argv[2]).catch((e: Error) => {
        // Solo el mensaje: el error de Mongo puede traer la dirección del servidor.
        console.error('No se aplicó:', e.name === 'Error' ? e.message : e.name);
        process.exitCode = 1;
    });
}
