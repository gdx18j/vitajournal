import { MongoClient } from 'mongodb';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

function mongodbCollection(collection) {
  return {
    add: async (document) => {
      try {
        await collection.insertOne({ ...document, _id: document.id });
        return true;
      } catch (error) {
        if (error.code === 11000) return false;
        throw error;
      }
    },
    addAll: async (documents) => {
      if (documents.length) {
        await collection.bulkWrite(documents.map(document => ({
          updateOne: {
            filter: { _id: document.id },
            update: { $setOnInsert: document },
            upsert: true
          }
        })));
      }
    },
    one: filter => collection.findOne(filter),
    list: (filter, field) => collection.find(filter).sort({ [field]: -1, _id: 1 }).toArray(),
    update: (filter, patch) => collection.findOneAndUpdate(filter, { $set: patch }, { returnDocument: 'after' }),
    remove: async filter => (await collection.deleteOne(filter)).deletedCount === 1
  };
}

async function fileCollection(directory, name, unique) {
  const path = join(directory, `${name}.json`);
  let documents = [];
  try {
    documents = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  let pending = Promise.resolve();
  function mutate(change) {
    const task = pending.then(async () => {
      const next = documents.slice();
      const result = change(next);
      await writeFile(`${path}.tmp`, JSON.stringify(next, null, 2), { mode: 0o600 });
      await rename(`${path}.tmp`, path);
      documents = next;
      return result;
    });
    pending = task.catch(() => {});
    return task;
  }

  const matches = (document, filter) =>
    Object.entries(filter).every(([key, value]) => document[key] === value);

  return {
    add: document => mutate(next => {
      const exists = next.some(item => item.id === document.id || unique.some(field => item[field] === document[field]));
      if (exists) return false;
      next.push(document);
      return true;
    }),
    addAll: incoming => mutate(next => {
      const ids = new Set(next.map(document => document.id));
      for (const document of incoming) if (!ids.has(document.id)) next.push(document);
    }),
    one: async filter => documents.find(document => matches(document, filter)) ?? null,
    list: async (filter, field) => documents
      .filter(document => matches(document, filter))
      .sort((a, b) => b[field].localeCompare(a[field]) || a.id.localeCompare(b.id)),
    update: (filter, patch) => mutate(next => {
      const index = next.findIndex(document => matches(document, filter));
      if (index < 0) return null;
      next[index] = { ...next[index], ...patch };
      return next[index];
    }),
    remove: filter => mutate(next => {
      const index = next.findIndex(document => matches(document, filter));
      if (index < 0) return false;
      next.splice(index, 1);
      return true;
    })
  };
}

export async function openStorage(settings, database) {
  if (settings.mongoUri) {
    const client = new MongoClient(settings.mongoUri, { serverSelectionTimeoutMS: 8000 });
    try {
      await client.connect();
    } catch (error) {
      await client.close();
      throw error;
    }
    const db = client.db(database);
    return {
      async collection(name, { unique = [], indexes = [] } = {}) {
        const collection = db.collection(name);
        for (const field of unique) await collection.createIndex({ [field]: 1 }, { unique: true });
        for (const keys of indexes) await collection.createIndex(keys);
        return mongodbCollection(collection);
      },
      close: () => client.close()
    };
  }

  const directory = join(settings.dataDir, database);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  return {
    collection: (name, { unique = [] } = {}) => fileCollection(directory, name, unique),
    close: async () => {}
  };
}
