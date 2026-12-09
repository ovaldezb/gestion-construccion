import mongoose from 'mongoose';
import { afterAll, beforeEach } from 'vitest';
import { executeConnection } from '../src/libs/db';

beforeEach(async () => {
    await executeConnection();
    const collections = await mongoose.connection.db!.collections();
    await Promise.all(collections.map((c) => c.deleteMany({})));
});

afterAll(async () => {
    await mongoose.disconnect();
});
