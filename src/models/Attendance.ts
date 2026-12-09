import { Schema, model, Document, Types } from 'mongoose';

export interface IAttendance extends Document {
    employeeId: Types.ObjectId;
    /** `sub` de Cognito de quien registró (tomado del token). */
    supervisorId: string;
    supervisorNombre?: string;
    supervisorEmail?: string;
    type: 'ENTRADA' | 'SALIDA';
    timestamp: Date;
    /** Id que genera la app por registro: si reintenta (sin internet), no se duplica. */
    clientId?: string;
    /** Lectura de GPS del teléfono al registrar. */
    gps?: { lat: number; lng: number; precision?: number };
    /** Obra contra la que se comparó la ubicación. */
    locationId?: Types.ObjectId;
    distanciaMetros?: number;
    fueraDeObra?: boolean;
}

const AttendanceSchema = new Schema<IAttendance>({
    employeeId: { type: Schema.Types.ObjectId, ref: 'Employee', required: true },
    supervisorId: { type: String, required: true },
    supervisorNombre: { type: String },
    supervisorEmail: { type: String },
    type: { type: String, enum: ['ENTRADA', 'SALIDA'], required: true },
    timestamp: { type: Date, default: Date.now },
    clientId: { type: String },
    gps: {
        type: new Schema({ lat: Number, lng: Number, precision: Number }, { _id: false }),
        default: undefined,
    },
    locationId: { type: Schema.Types.ObjectId, ref: 'Location' },
    distanciaMetros: { type: Number },
    fueraDeObra: { type: Boolean },
}, {
    timestamps: true
});

// Indexes for common queries
AttendanceSchema.index({ locationId: 1, timestamp: -1 });
AttendanceSchema.index({ employeeId: 1, timestamp: -1 });
AttendanceSchema.index({ clientId: 1 }, { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } });

export const Attendance = model<IAttendance>('Attendance', AttendanceSchema);
