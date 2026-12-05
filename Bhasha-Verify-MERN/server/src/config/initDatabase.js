import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { Scan } from '../models/Scan.js';
import { DeletionRequest } from '../models/DeletionRequest.js';
import { WebhookEvent } from '../models/WebhookEvent.js';
import { ExperimentLog } from '../models/ExperimentLog.js';
import { OfficialTemplate } from '../models/OfficialTemplate.js';

export const APPLICATION_MODELS = [
  User,
  Scan,
  DeletionRequest,
  WebhookEvent,
  ExperimentLog,
  OfficialTemplate,
];

/**
 * Inspects current MongoDB collections and indexes across all core application models
 * without writing or mutating any documents or indexes.
 */
export async function inspectApplicationDatabaseState() {
  const existingCols = new Set(
    (await mongoose.connection.db.listCollections().toArray()).map((c) => c.name)
  );
  const results = {};

  for (const Model of APPLICATION_MODELS) {
    const collectionExists = existingCols.has(Model.collection.name);
    const indexes = collectionExists ? await Model.collection.indexes() : [];
    const documentCount = collectionExists ? await Model.countDocuments({}) : 0;

    results[Model.modelName] = {
      collectionName: Model.collection.name,
      collectionExists,
      documentCount,
      indexes: indexes.map((idx) => ({
        name: idx.name,
        key: idx.key,
        unique: Boolean(idx.unique),
        sparse: Boolean(idx.sparse),
        partialFilterExpression: idx.partialFilterExpression || null,
        expireAfterSeconds:
          typeof idx.expireAfterSeconds === 'number' ? idx.expireAfterSeconds : null,
      })),
    };
  }

  return results;
}

/**
 * Safely and repeatably initializes collections and synchronizes indexes for all 6
 * application models without overwriting, modifying, or deleting any existing documents.
 */
export async function initializeFreshDatabaseSchema() {
  const summary = {};

  for (const Model of APPLICATION_MODELS) {
    try {
      await Model.createCollection();
    } catch (err) {
      // Ignore NamespaceExists (code 48) on repeatable runs
      if (err?.code !== 48 && !/already exists/i.test(err?.message || '')) {
        throw err;
      }
    }

    const synced = await Model.syncIndexes();
    const indexes = await Model.collection.indexes();

    summary[Model.modelName] = {
      collectionName: Model.collection.name,
      syncedChanges: synced,
      indexCount: indexes.length,
      indexNames: indexes.map((i) => i.name),
    };
  }

  return summary;
}

