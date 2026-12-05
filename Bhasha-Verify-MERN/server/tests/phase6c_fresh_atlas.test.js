import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import {
  APPLICATION_MODELS,
  initializeFreshDatabaseSchema,
  inspectApplicationDatabaseState,
} from '../src/config/initDatabase.js';
import {
  ADMIN_PROVISION_CONFIRMATION,
  provisionAdminAccount,
} from '../src/scripts/provisionAdmin.js';
import { User } from '../src/models/User.js';
import { DeletionRequest } from '../src/models/DeletionRequest.js';
import { WebhookEvent } from '../src/models/WebhookEvent.js';

describe('Phase 6C Plan A: Fresh Database Initialization & Admin Provisioning Safety', () => {
  let mongoServer;

  beforeAll(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri(), {
      autoIndex: false,
      autoCreate: false,
    });
  }, 60000);

  afterAll(async () => {
    await mongoose.disconnect();
    if (mongoServer) await mongoServer.stop();
  });

  beforeEach(async () => {
    const collections = await mongoose.connection.db.listCollections().toArray();
    for (const col of collections) {
      await mongoose.connection.db.dropCollection(col.name).catch(() => {});
    }
  });

  test('1. Inspects empty database read-only without creating collections or indexes', async () => {
    const rawBefore = await mongoose.connection.db.listCollections().toArray();
    const state = await inspectApplicationDatabaseState();
    expect(Object.keys(state)).toHaveLength(APPLICATION_MODELS.length);
    for (const model of APPLICATION_MODELS) {
      expect(state[model.modelName].documentCount).toBe(0);
    }

    const rawAfter = await mongoose.connection.db.listCollections().toArray();
    expect(rawAfter.map((c) => c.name)).toEqual(rawBefore.map((c) => c.name));
  });

  test('2. Initializes all 6 collections and indexes safely & repeatably without losing existing data', async () => {
    const firstInit = await initializeFreshDatabaseSchema();
    expect(Object.keys(firstInit)).toEqual([
      'User',
      'Scan',
      'DeletionRequest',
      'WebhookEvent',
      'ExperimentLog',
      'OfficialTemplate',
    ]);

    const stateAfterFirst = await inspectApplicationDatabaseState();
    expect(stateAfterFirst.User.collectionExists).toBe(true);
    expect(
      stateAfterFirst.User.indexes.some((i) => i.name === 'email_1' && i.unique)
    ).toBe(true);
    expect(
      stateAfterFirst.DeletionRequest.indexes.some(
        (i) =>
          i.name === 'userId_1' &&
          i.unique &&
          i.partialFilterExpression?.status === 'pending'
      )
    ).toBe(true);
    expect(
      stateAfterFirst.WebhookEvent.indexes.some(
        (i) => i.name === 'createdAt_1' && i.expireAfterSeconds === 86400
      )
    ).toBe(true);

    // Insert real sample user and re-run initialization repeatably
    const existing = await User.create({
      fullName: 'Preserved User',
      email: 'preserved@example.com',
      passwordHash: await bcrypt.hash('StrongPass123!', 10),
    });

    await initializeFreshDatabaseSchema();
    const stateAfterSecond = await inspectApplicationDatabaseState();
    expect(stateAfterSecond.User.documentCount).toBe(1);
    expect((await User.findById(existing._id)).email).toBe('preserved@example.com');

    // Verify unique email & pending deletion index constraints hold cleanly
    await expect(
      User.create({
        fullName: 'Duplicate Email',
        email: 'preserved@example.com',
        passwordHash: 'hash',
      })
    ).rejects.toThrow(/duplicate key/i);

    await DeletionRequest.create({
      userId: existing._id,
      userEmail: existing.email,
      status: 'pending',
    });
    await expect(
      DeletionRequest.create({
        userId: existing._id,
        userEmail: existing.email,
        status: 'pending',
      })
    ).rejects.toThrow(/duplicate key/i);

    await WebhookEvent.create({ messageSid: 'SM_TEST_1' });
    await expect(WebhookEvent.create({ messageSid: 'SM_TEST_1' })).rejects.toThrow(
      /duplicate key/i
    );
  });

  test('3. provisionAdminAccount validates inputs, defaults to dry-run, requires confirmation, and masks logs', async () => {
    // Default dry-run creates 0 documents
    const dryRes = await provisionAdminAccount({
      email: 'admin@example.com',
      fullName: 'Security Admin',
      password: 'StrongAdminPassword123!',
    });
    expect(dryRes.mode).toBe('dry-run');
    expect(dryRes.action).toBe('would_create_admin_user');
    expect(dryRes.emailMasked).toBe('a***n@example.com');
    expect(await User.countDocuments({})).toBe(0);

    // Refuses execution without confirmation token
    await expect(
      provisionAdminAccount({
        email: 'admin@example.com',
        fullName: 'Security Admin',
        password: 'StrongAdminPassword123!',
        dryRun: false,
        confirm: 'WRONG_TOKEN',
      })
    ).rejects.toThrow(/Admin provisioning refused/);

    // Rejects weak password
    await expect(
      provisionAdminAccount({
        email: 'admin@example.com',
        fullName: 'Security Admin',
        password: 'weak',
        dryRun: false,
        confirm: ADMIN_PROVISION_CONFIRMATION,
      })
    ).rejects.toThrow(/Invalid admin provisioning parameters/);

    // Confirmed execution creates new admin
    const execRes = await provisionAdminAccount({
      email: 'admin@example.com',
      fullName: 'Security Admin',
      password: 'StrongAdminPassword123!',
      bcryptCost: 10,
      dryRun: false,
      confirm: ADMIN_PROVISION_CONFIRMATION,
    });
    expect(execRes.mode).toBe('execute');
    expect(execRes.action).toBe('created_new_admin');

    const created = await User.findOne({ email: 'admin@example.com' }).select(
      '+passwordHash'
    );
    expect(created.role).toBe('admin');
    expect(await bcrypt.compare('StrongAdminPassword123!', created.passwordHash)).toBe(
      true
    );

    // Re-running with same active admin email is strictly idempotent (no duplicate)
    const repeatRes = await provisionAdminAccount({
      email: 'admin@example.com',
      fullName: 'Security Admin',
      password: 'StrongAdminPassword123!',
      bcryptCost: 10,
      dryRun: false,
      confirm: ADMIN_PROVISION_CONFIRMATION,
    });
    expect(repeatRes.action).toBe('already_admin');
    expect(await User.countDocuments({ email: 'admin@example.com' })).toBe(1);

    // Safely promotes existing local user without duplicating account
    await User.create({
      fullName: 'Existing Operator',
      email: 'operator@example.com',
      passwordHash: await bcrypt.hash('OperatorPass123!', 10),
      role: 'user',
    });
    const promoteRes = await provisionAdminAccount({
      email: 'operator@example.com',
      fullName: 'Existing Operator',
      password: 'OperatorPass123!',
      dryRun: false,
      confirm: ADMIN_PROVISION_CONFIRMATION,
    });
    expect(promoteRes.action).toBe('promoted_existing_user');
    expect((await User.findOne({ email: 'operator@example.com' })).role).toBe('admin');
  });
});

