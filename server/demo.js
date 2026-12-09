const pulse = [69, 72, 71, 74, 73, 70, 72, 69, 72, 68, 75, 74, 77, 72];
const weight = [71.8, 71.9, 71.5, 71.7, 71.6, 71.3, 71.4];
const pressure = [[121, 78], [120, 78], [119, 77], [122, 80], [118, 76], [120, 78], [118, 76]];
const temperature = [36.5, 36.6, 36.6, 36.7, 36.5, 36.6, 36.6];

export function demoData(ownerId) {
  function daysAgo(days, hour = 9) {
    const date = new Date();
    date.setDate(date.getDate() - days);
    date.setHours(hour, 0, 0, 0);
    return date.toISOString();
  }

  function series(kind, values, hour) {
    return values.map((entry, index) => {
      const [value, secondary] = Array.isArray(entry) ? entry : [entry, null];
      return {
        id: `${ownerId}-${kind}-${index}`, ownerId, kind, value, secondary,
        measuredAt: daysAgo(values.length - 1 - index, hour),
        note: index === values.length - 1 ? 'Утреннее измерение' : ''
      };
    });
  }

  return {
    measurements: [
      ...series('PULSE', pulse, 9),
      ...series('PRESSURE', pressure, 8),
      ...series('WEIGHT', weight, 7),
      ...series('TEMPERATURE', temperature, 8)
    ],
    records: [
      {
        id: `${ownerId}-visit`, ownerId, category: 'VISIT', title: 'Плановый приём',
        recordedAt: daysAgo(1), details: 'Плановый визит к терапевту. Записал вопросы для следующей встречи.'
      },
      {
        id: `${ownerId}-test`, ownerId, category: 'TEST', title: 'Общий анализ крови',
        recordedAt: daysAgo(3), details: 'Отметка о получении результатов. Оригинал храню в личной папке.'
      },
      {
        id: `${ownerId}-note`, ownerId, category: 'NOTE', title: 'Заметка о самочувствии',
        recordedAt: daysAgo(5), details: 'Добавил прогулки по вечерам. Хочу понаблюдать за режимом сна.'
      }
    ]
  };
}
