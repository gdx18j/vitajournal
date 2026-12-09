import { randomUUID } from 'node:crypto';
import { listenService, RequestError } from './http.js';
import { openStorage } from './storage.js';
import { demoData } from './demo.js';

function dateValue(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value) || !Number.isFinite(Date.parse(value))) {
    throw new RequestError('Укажите дату и время.');
  }
  return new Date(value).toISOString();
}

function numberValue(value, label) {
  if (!Number.isFinite(value) || value <= 0 || value > 1000) {
    throw new RequestError(`Проверьте поле «${label}».`);
  }
  return value;
}

function textValue(value, limit, required = false) {
  const text = typeof value === 'string' ? value.trim() : '';
  if ((required && !text) || text.length > limit) {
    throw new RequestError(`Проверьте длину текста. Допустимо до ${limit} символов.`);
  }
  return text;
}

const kinds = new Set(['PULSE', 'PRESSURE', 'WEIGHT', 'TEMPERATURE']);
const categories = new Set(['VISIT', 'TEST', 'NOTE', 'PRESCRIPTION']);

function measurement(input) {
  if (!kinds.has(input.kind)) throw new RequestError('Выберите тип показателя.');
  const value = numberValue(input.value, 'Значение');
  const secondary = input.kind === 'PRESSURE' ? numberValue(input.secondary, 'Нижнее давление') : null;
  if (secondary !== null && secondary >= value) {
    throw new RequestError('Нижнее давление должно быть меньше верхнего.');
  }
  return {
    kind: input.kind, value, secondary,
    measuredAt: dateValue(input.measuredAt), note: textValue(input.note, 300)
  };
}

function record(input) {
  if (!categories.has(input.category)) throw new RequestError('Выберите категорию записи.');
  return {
    category: input.category, title: textValue(input.title, 100, true),
    recordedAt: dateValue(input.recordedAt), details: textValue(input.details, 3000, true)
  };
}

function changeCollection(collection, timeField, normalize) {
  return {
    list: ({ ownerId }) => collection.list({ ownerId }, timeField),
    async add({ ownerId, input }) {
      const item = { id: randomUUID(), ownerId, ...normalize(input) };
      await collection.add(item);
      return item;
    },
    async update({ ownerId, id, input }) {
      const item = await collection.update({ id, ownerId }, normalize(input));
      if (!item) throw new RequestError('Запись не найдена.', 404);
      return item;
    },
    async remove({ ownerId, id }) {
      if (!await collection.remove({ id, ownerId })) throw new RequestError('Запись не найдена.', 404);
      return true;
    }
  };
}

export async function startHealth(settings) {
  const storage = await openStorage(settings, 'vitajournal_health');
  try {
    const measurements = await storage.collection('measurements', { indexes: [{ ownerId: 1, measuredAt: -1 }] });
    const records = await storage.collection('records', { indexes: [{ ownerId: 1, recordedAt: -1 }] });
    const metrics = changeCollection(measurements, 'measuredAt', measurement);
    const notes = changeCollection(records, 'recordedAt', record);

    const server = await listenService('health', settings, {
      measurements: metrics.list,
      addMeasurement: metrics.add,
      updateMeasurement: metrics.update,
      deleteMeasurement: metrics.remove,
      records: notes.list,
      addRecord: notes.add,
      updateRecord: notes.update,
      deleteRecord: notes.remove,
      async seed({ ownerId }) {
        const demo = demoData(ownerId);
        await Promise.all([measurements.addAll(demo.measurements), records.addAll(demo.records)]);
        return true;
      }
    });
    server.on('close', () => void storage.close());
    return server;
  } catch (error) {
    await storage.close();
    throw error;
  }
}
