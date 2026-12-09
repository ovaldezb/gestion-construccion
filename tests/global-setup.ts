import { MongoMemoryReplSet } from 'mongodb-memory-server';

// Replica set: registerInventoryMovement usa transacciones.
let replSet: MongoMemoryReplSet;

export async function setup() {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    process.env.MONGODB_URI = replSet.getUri('luvirex-test');
}

export async function teardown() {
    await replSet?.stop();
}
