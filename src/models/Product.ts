import { Schema, model, Document } from 'mongoose';

export interface IProduct extends Document {
    nombre: string;
    descripcion: string;
    unidad: string; // e.g. 'kg', 'm2', 'pieza', 'litro'
    cantidad: number; // Global Stock
    /** Si la existencia llega a este número (o menos) hay que reabastecer. 0 = sin aviso. */
    stockMinimo: number;
}

const ProductSchema = new Schema<IProduct>({
    nombre: { type: String, required: true },
    descripcion: { type: String },
    unidad: { type: String, required: true },
    cantidad: { type: Number, default: 0, min: 0 },
    stockMinimo: { type: Number, default: 0, min: 0 }
}, {
    timestamps: true
});

export const Product = model<IProduct>('Product', ProductSchema);
