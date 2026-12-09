import { Schema, model } from 'mongoose';

export interface ILocation {
    nombre: string;
    ubicacion: string;
    isActivo: boolean;
    /** Punto de la obra para validar la asistencia por GPS (opcional). */
    coordenadas?: { lat: number; lng: number } | null;
    /** Distancia máxima, en metros, para considerar que alguien está en la obra. */
    radioMetros?: number;
}

const LocationSchema = new Schema<ILocation>({
    nombre: { type: String, required: true },
    ubicacion: { type: String, required: true },
    isActivo: { type: Boolean, default: true },
    coordenadas: {
        type: new Schema({ lat: Number, lng: Number }, { _id: false }),
        default: undefined,
    },
    radioMetros: { type: Number, min: 20, max: 5000 },
}, {
    timestamps: true
});

export const Location = model<ILocation>('Location', LocationSchema);
