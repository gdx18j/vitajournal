import { drawChart } from './chart.js';

const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const dialogContent = document.querySelector('#dialog-content');
const toast = document.querySelector('#toast');

const metrics = {
  PULSE: { title: 'Пульс', unit: 'уд/мин', step: '1' },
  PRESSURE: { title: 'Давление', unit: 'мм рт. ст.', step: '1' },
  WEIGHT: { title: 'Вес', unit: 'кг', step: '0.1' },
  TEMPERATURE: { title: 'Температура', unit: '°C', step: '0.1' }
};
const categories = {
  VISIT: { title: 'Приём' },
  TEST: { title: 'Анализ' },
  NOTE: { title: 'Заметка' },
  PRESCRIPTION: { title: 'Назначение' }
};
const pages = {
  overview: 'Обзор',
  measurements: 'Показатели',
  records: 'Медицинские записи'
};
const state = {
  user: null, measurements: [], records: [],
  page: 'overview', authMode: 'login',
  chartKind: 'PULSE', chartDays: 7, metricFilter: '', recordFilter: '', recordSearch: ''
};
const measurementFields = 'id kind value secondary measuredAt note';
const recordFields = 'id category title recordedAt details';
const userFields = 'id name email demo';
const ruDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
const ruFullDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const ruDay = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
const ruTime = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
const ruNumber = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
let chartCleanup = () => {};
let toastTimer;
let dialogAction;

function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, match => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[match]);
}

function icon(name) {
  return `<i class="ph ph-${name}" aria-hidden="true"></i>`;
}

function brand() {
  return `<span class="brand"><span class="brand-mark">${icon('heartbeat')}</span>VitaJournal</span>`;
}

function showToast(message) {
  clearTimeout(toastTimer);
  toast.innerHTML = `${icon('check-circle')}<span>${escapeHtml(message)}</span>`;
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3500);
}

async function api(query, variables = {}) {
  const response = await fetch('/graphql', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables })
  });
  const result = await response.json();
  if (result.errors?.length) throw new Error(result.errors[0].message);
  if (!response.ok) throw new Error(result.error || 'Сервис временно недоступен.');
  return result.data;
}

async function refreshData() {
  const data = await api(`query { measurements { ${measurementFields} } records { ${recordFields} } }`);
  state.measurements = data.measurements;
  state.records = data.records;
}

function readPage() {
  const page = location.hash.slice(1);
  return Object.hasOwn(pages, page) ? page : 'overview';
}

function render() {
  chartCleanup();
  chartCleanup = () => {};
  if (state.user) renderApp();
  else renderAuth();
}

function renderAuth(message = '') {
  const signup = state.authMode === 'register';
  app.innerHTML = `
    <main class="auth">
      <div class="auth-box">
        <div class="auth-brand">${brand()}</div>
        <section class="auth-panel">
          <h1>${signup ? 'Регистрация' : 'Войдите в дневник'}</h1>
          <form id="auth-form">
            ${signup ? '<label>Имя<input name="name" autocomplete="name" minlength="2" maxlength="60" required placeholder="Ваше имя"></label>' : ''}
            <label>Электронная почта<input type="email" name="email" autocomplete="email" maxlength="254" required placeholder="name@example.com"></label>
            <label>Пароль<input type="password" name="password" autocomplete="${signup ? 'new-password' : 'current-password'}" minlength="8" maxlength="128" required placeholder="От 8 символов"></label>
            <p class="form-error" id="auth-error" role="alert" ${message ? '' : 'hidden'}>${escapeHtml(message)}</p>
            <button type="submit" class="button primary wide">${signup ? 'Создать аккаунт' : 'Войти'}</button>
          </form>
          <div class="auth-demo">
            <button type="button" class="button secondary wide" data-action="demo">Открыть демо</button>
            <p class="muted">Дневник с вымышленными данными</p>
          </div>
        </section>
        <p class="auth-switch"><button type="button" class="text-button" data-action="auth-switch">${signup ? 'Вернуться ко входу' : 'Создать аккаунт'}</button></p>
      </div>
    </main>`;
}

function navItem(page, title) {
  const active = page === state.page;
  return `<a class="nav-item" href="#${page}" ${active ? 'aria-current="page"' : ''}>${title}</a>`;
}

function renderApp() {
  const { user, page } = state;
  const date = ruDay.format(new Date());
  app.innerHTML = `
    <header class="site-header">
      <div class="site-header-inner">
        <a class="site-brand" href="#overview" aria-label="VitaJournal, обзор">${brand()}</a>
        <nav class="navigation" aria-label="Разделы">${Object.entries(pages).map(([id, title]) => navItem(id, title)).join('')}</nav>
        <div class="profile">
          <span class="profile-name">${user.demo ? 'Демо-сеанс' : escapeHtml(user.name)}</span>
          <button type="button" class="icon-button" title="Выйти" aria-label="Выйти" data-action="logout">${icon('sign-out')}</button>
        </div>
      </div>
    </header>
    <main class="workspace" id="workspace">
      <header class="page-header">
        <div><h1>${pages[page]}</h1>${page === 'overview' ? `<p class="page-date">${date[0].toLocaleUpperCase('ru')}${date.slice(1)}</p>` : ''}</div>
        ${page === 'records' ? actionButton('new-record', 'Новая запись') : actionButton('new-measurement', 'Добавить показатель')}
      </header>
      <div id="page-content"></div>
    </main>`;
  renderPage();
}

function actionButton(action, title) {
  return `<button type="button" class="button primary" data-action="${action}">${icon('plus')}${title}</button>`;
}

function renderPage() {
  chartCleanup();
  chartCleanup = () => {};
  const container = document.querySelector('#page-content');
  if (state.page === 'overview') {
    container.innerHTML = overviewPage();
    renderChart();
  } else if (state.page === 'measurements') {
    container.innerHTML = measurementsPage();
  } else {
    container.innerHTML = recordsPage();
    renderRecordList();
  }
}

function overviewPage() {
  return `
    <section aria-labelledby="metrics-title">
      <div class="section-title"><h2 id="metrics-title">Последние показатели</h2><a href="#measurements" class="text-link">Журнал измерений ${icon('arrow-right')}</a></div>
      <div class="metrics-grid">${Object.entries(metrics).map(([kind, info]) => metricCard(kind, info)).join('')}</div>
    </section>
    <div class="overview-grid">
      <section class="panel chart-panel" aria-labelledby="chart-title">
        <div class="panel-heading chart-heading">
          <div><h2 id="chart-title">Динамика</h2><p class="muted">Средние значения по дням</p></div>
          <div class="chart-controls">
            <label class="sr-only" for="chart-kind">Показатель для графика</label>
            <select id="chart-kind" class="compact-select">${options(metrics, state.chartKind)}</select>
            <div class="segmented" role="group" aria-label="Период графика">
              <button type="button" data-days="7" aria-pressed="${state.chartDays === 7}">7 дней</button>
              <button type="button" data-days="30" aria-pressed="${state.chartDays === 30}">30 дней</button>
            </div>
          </div>
        </div>
        <div id="chart-content"></div>
      </section>
      <section class="panel latest-panel" aria-labelledby="latest-title">
        <div class="panel-heading"><h2 id="latest-title">Последние записи</h2>
          <button type="button" class="icon-button bordered" data-action="new-record" aria-label="Добавить медицинскую запись" title="Добавить запись">${icon('plus')}</button>
        </div>
        <div class="latest-list">${state.records.length ? state.records.slice(0, 3).map(latestRecord).join('') :
          empty('folder-open', 'Пока нет записей', 'Добавьте заметку, приём или результат анализа.')}</div>
        ${state.records.length ? `<a href="#records" class="latest-link text-link">Все записи ${icon('arrow-right')}</a>` : ''}
      </section>
    </div>`;
}

function metricCard(kind, info) {
  const latest = state.measurements.find(item => item.kind === kind);
  return `<button type="button" class="metric-card" data-chart="${kind}" aria-pressed="${state.chartKind === kind}" title="Показать график «${info.title}»">
    <span class="metric-name">${info.title}</span>
    <span class="metric-reading"><strong>${latest ? formatMeasurement(latest) : '—'}</strong><span>${info.unit}</span></span>
    <span class="metric-time">${latest ? escapeHtml(ruDate.format(new Date(latest.measuredAt))) : 'Нет измерений'}</span>
  </button>`;
}

function formatMeasurement({ value, secondary }) {
  const main = ruNumber.format(value);
  return secondary === null ? main : `${main}/${ruNumber.format(secondary)}`;
}

function latestRecord(record) {
  const info = categories[record.category];
  return `<button type="button" class="latest-row" data-edit-record="${escapeHtml(record.id)}">
    <span class="latest-copy"><strong>${escapeHtml(record.title)}</strong><span>${info.title}</span></span>
    <span class="latest-date">${ruDate.format(new Date(record.recordedAt))}</span>
  </button>`;
}

function empty(symbol, title, description) {
  return `<div class="empty"><span class="empty-icon">${icon(symbol)}</span><strong>${title}</strong><span>${description}</span></div>`;
}

function renderChart() {
  chartCleanup();
  chartCleanup = () => {};
  const container = document.querySelector('#chart-content');
  const kind = state.chartKind;
  for (const button of app.querySelectorAll('[data-chart]')) {
    button.setAttribute('aria-pressed', String(button.dataset.chart === kind));
  }
  const kindName = metrics[kind].title;
  const data = state.measurements.filter(item => item.kind === kind);
  const scope = new Date();
  scope.setDate(scope.getDate() - state.chartDays + 1);
  scope.setHours(0, 0, 0, 0);
  const shown = data.filter(item => new Date(item.measuredAt) >= scope && new Date(item.measuredAt) <= new Date());

  if (!shown.length) {
    container.innerHTML = `<div class="chart-empty">${empty('chart-line-up', 'Нет данных за этот период', 'Выберите другой период или добавьте показатель.')}</div>`;
    return;
  }
  container.innerHTML = `
    <div class="chart-meta">
      <span class="legend"><span class="legend-dot"></span>${kind === 'PRESSURE' ? 'Верхнее' : kindName}</span>
      ${kind === 'PRESSURE' ? '<span class="legend"><span class="legend-dot second"></span>Нижнее</span>' : ''}
      <span class="chart-unit">${metrics[kind].unit}</span>
    </div>
    <div class="chart-plot">
      <canvas id="trend-chart" role="img" aria-label="${kindName}, график за ${state.chartDays} дней"></canvas>
      <div class="chart-tooltip" id="chart-tooltip" hidden></div>
    </div>`;
  chartCleanup = drawChart(
    container.querySelector('canvas'), container.querySelector('#chart-tooltip'),
    shown, state.chartDays, metrics[kind].unit
  );
}

function options(config, selected) {
  return Object.entries(config).map(([key, { title }]) =>
    `<option value="${key}" ${key === selected ? 'selected' : ''}>${title}</option>`).join('');
}

function measurementsPage() {
  const rows = state.measurements.filter(item => !state.metricFilter || item.kind === state.metricFilter);
  return `
    <section class="panel journal-panel">
      <div class="panel-heading">
        <h2>Журнал измерений</h2>
        <label class="sr-only" for="metric-filter">Тип показателя</label>
        <select id="metric-filter" class="compact-select"><option value="">Все показатели</option>${options(metrics, state.metricFilter)}</select>
      </div>
      ${rows.length ? `
        <div class="table-wrap">
          <table>
            <thead><tr><th>Показатель</th><th>Значение</th><th>Дата и время</th><th>Заметка</th><th><span class="sr-only">Действия</span></th></tr></thead>
            <tbody>${rows.map(measurementRow).join('')}</tbody>
          </table>
        </div>` : empty('heartbeat', 'Нет измерений', 'Добавьте показатель или измените фильтр.')}`
    + '</section>';
}

function measurementRow(item) {
  const info = metrics[item.kind];
  const date = new Date(item.measuredAt);
  return `<tr>
    <td><strong>${info.title}</strong></td>
    <td><strong>${formatMeasurement(item)}</strong> <span class="muted">${info.unit}</span></td>
    <td><span class="table-date">${ruFullDate.format(date)}</span><span class="muted table-time">${ruTime.format(date)}</span></td>
    <td class="table-note">${escapeHtml(item.note || '—')}</td>
    <td><div class="row-actions">
      <button type="button" class="icon-button" data-edit-measurement="${escapeHtml(item.id)}" aria-label="Редактировать показатель" title="Редактировать">${icon('pencil-simple')}</button>
      <button type="button" class="icon-button delete" data-delete-measurement="${escapeHtml(item.id)}" aria-label="Удалить показатель" title="Удалить">${icon('trash')}</button>
    </div></td>
  </tr>`;
}

function recordsPage() {
  return `
    <section class="record-toolbar" aria-label="Поиск и фильтрация">
      <label class="search">${icon('magnifying-glass')}<span class="sr-only">Поиск по записям</span>
        <input id="record-search" type="search" value="${escapeHtml(state.recordSearch)}" placeholder="Поиск по записям">
      </label>
      <label class="sr-only" for="record-filter">Категория записи</label>
      <select id="record-filter" class="compact-select"><option value="">Все категории</option>${options(categories, state.recordFilter)}</select>
    </section>
    <div id="record-list"></div>`;
}

function renderRecordList() {
  const search = state.recordSearch.trim().toLocaleLowerCase('ru');
  const records = state.records.filter(record =>
    (!state.recordFilter || record.category === state.recordFilter) &&
    `${record.title} ${record.details}`.toLocaleLowerCase('ru').includes(search));
  const list = document.querySelector('#record-list');
  list.innerHTML = records.length ? `<div class="records-list">${records.map(recordCard).join('')}</div>` :
    `<section class="panel">${empty('folder-open', 'Записи не найдены', 'Создайте запись или измените параметры поиска.')}</section>`;
}

function recordCard(record) {
  const info = categories[record.category];
  return `
    <article class="record-card">
      <header class="record-header">
        <p class="record-meta">${info.title} · ${ruFullDate.format(new Date(record.recordedAt))}</p>
        <div class="row-actions">
          <button type="button" class="icon-button" data-edit-record="${escapeHtml(record.id)}" aria-label="Редактировать запись" title="Редактировать">${icon('pencil-simple')}</button>
          <button type="button" class="icon-button delete" data-delete-record="${escapeHtml(record.id)}" aria-label="Удалить запись" title="Удалить">${icon('trash')}</button>
        </div>
      </header>
      <h2>${escapeHtml(record.title)}</h2>
      <p class="record-details">${escapeHtml(record.details)}</p>
    </article>`;
}

function localDate(value) {
  const date = value ? new Date(value) : new Date();
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function showDialog(title, body, submitText, action, danger = false) {
  dialogAction = action;
  dialogContent.innerHTML = `
    <div class="dialog-heading">
      <h2 id="dialog-title">${title}</h2>
      <button type="button" class="icon-button" aria-label="Закрыть" data-action="close-dialog">${icon('x')}</button>
    </div>
    <form id="dialog-form">
      <div class="dialog-body">${body}<p class="form-error" id="dialog-error" role="alert" hidden></p></div>
      <div class="dialog-actions">
        <button type="button" class="button secondary" data-action="close-dialog">Отмена</button>
        <button type="submit" class="button ${danger ? 'danger-button' : 'primary'}">${submitText}</button>
      </div>
    </form>`;
  dialog.showModal();
  dialog.querySelector('input, select, textarea, button.secondary')?.focus();
}

function openMeasurement(item) {
  const kind = item?.kind ?? state.chartKind;
  showDialog(item ? 'Редактировать показатель' : 'Добавить показатель', `
    <label>Показатель<select name="kind" id="measurement-kind">${options(metrics, kind)}</select></label>
    <div id="measurement-values" class="input-grid">
      <label><span id="primary-label">Значение</span><input name="value" type="number" min="0.1" max="1000" required value="${item?.value ?? ''}"></label>
      <label id="secondary-field" hidden>Нижнее давление<input name="secondary" type="number" min="1" max="1000" step="1" value="${item?.secondary ?? ''}"></label>
    </div>
    <label>Дата и время<input name="date" type="datetime-local" required value="${localDate(item?.measuredAt)}"></label>
    <label>Заметка <span class="optional">необязательно</span><textarea name="note" rows="2" maxlength="300" placeholder="Например, после прогулки">${escapeHtml(item?.note)}</textarea></label>`,
    item ? 'Сохранить изменения' : 'Сохранить показатель',
    async (data) => {
      const currentKind = data.get('kind');
      const input = {
        kind: currentKind, value: Number(data.get('value')), measuredAt: new Date(data.get('date')).toISOString(),
        secondary: currentKind === 'PRESSURE' ? Number(data.get('secondary')) : null, note: data.get('note')
      };
      if (item) await api(`mutation($id: ID!, $input: MeasurementInput!) { updateMeasurement(id: $id, input: $input) { id } }`, { id: item.id, input });
      else await api(`mutation($input: MeasurementInput!) { addMeasurement(input: $input) { id } }`, { input });
      state.chartKind = currentKind;
      if (state.metricFilter && state.metricFilter !== currentKind) state.metricFilter = '';
      return item ? 'Показатель обновлён' : 'Показатель добавлен';
    });
  setMeasurementFields(kind);
}

function setMeasurementFields(kind) {
  const field = dialog.querySelector('[name="value"]');
  const secondary = dialog.querySelector('[name="secondary"]');
  const isPressure = kind === 'PRESSURE';
  dialog.querySelector('#primary-label').textContent = isPressure ? 'Верхнее давление' : `Значение, ${metrics[kind].unit}`;
  dialog.querySelector('#secondary-field').hidden = !isPressure;
  secondary.required = isPressure;
  secondary.disabled = !isPressure;
  field.step = metrics[kind].step;
  field.min = metrics[kind].step;
}

function openRecord(record) {
  showDialog(record ? 'Редактировать запись' : 'Новая медицинская запись', `
    <label>Название<input name="title" maxlength="100" required placeholder="Например, плановый приём" value="${escapeHtml(record?.title)}"></label>
    <div class="input-grid record-fields">
      <label>Категория<select name="category">${options(categories, record?.category ?? 'NOTE')}</select></label>
      <label>Дата и время<input name="date" type="datetime-local" required value="${localDate(record?.recordedAt)}"></label>
    </div>
    <label>Описание<textarea name="details" rows="4" maxlength="3000" required placeholder="Что хотите сохранить?">${escapeHtml(record?.details)}</textarea></label>`,
    record ? 'Сохранить изменения' : 'Сохранить запись',
    async data => {
      const input = {
        title: data.get('title'), category: data.get('category'), details: data.get('details'),
        recordedAt: new Date(data.get('date')).toISOString()
      };
      if (record) await api(`mutation($id: ID!, $input: MedicalRecordInput!) { updateRecord(id: $id, input: $input) { id } }`, { id: record.id, input });
      else await api(`mutation($input: MedicalRecordInput!) { addRecord(input: $input) { id } }`, { input });
      state.recordFilter = '';
      state.recordSearch = '';
      return record ? 'Запись обновлена' : 'Медицинская запись добавлена';
    });
}

function confirmDelete(id, isRecord) {
  const subject = isRecord ? 'запись' : 'показатель';
  const field = isRecord ? 'deleteRecord' : 'deleteMeasurement';
  showDialog(`Удалить ${subject}?`, '<p class="confirm-text">После удаления восстановить данные будет нельзя.</p>', 'Удалить', async () => {
    await api(`mutation($id: ID!) { ${field}(id: $id) }`, { id });
    return isRecord ? 'Запись удалена' : 'Показатель удалён';
  }, true);
}

function showError(element, error) {
  element.textContent = error.message || 'Не удалось выполнить действие.';
  element.hidden = false;
}

async function signIn(mode, data, button) {
  const errorBox = document.querySelector('#auth-error');
  errorBox.hidden = true;
  button.disabled = true;
  try {
    let result;
    if (mode === 'demo') {
      result = await api(`mutation { demo { ${userFields} } }`);
    } else if (mode === 'register') {
      result = await api(`mutation($name: String!, $email: String!, $password: String!) {
        register(name: $name, email: $email, password: $password) { ${userFields} }
      }`, { name: data.get('name'), email: data.get('email'), password: data.get('password') });
    } else {
      result = await api(`mutation($email: String!, $password: String!) {
        login(email: $email, password: $password) { ${userFields} }
      }`, { email: data.get('email'), password: data.get('password') });
    }
    await refreshData();
    state.user = result[mode];
    state.page = readPage();
    render();
  } catch (error) {
    showError(errorBox, error);
  } finally {
    button.disabled = false;
  }
}

app.addEventListener('submit', event => {
  if (event.target.id !== 'auth-form') return;
  event.preventDefault();
  void signIn(state.authMode, new FormData(event.target), event.submitter ?? event.target.querySelector('button[type="submit"]'));
});

app.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button) return;
  const { action, days, chart, editRecord, editMeasurement, deleteRecord, deleteMeasurement } = button.dataset;
  if (action === 'auth-switch') {
    state.authMode = state.authMode === 'login' ? 'register' : 'login';
    renderAuth();
    app.querySelector('input')?.focus();
  } else if (action === 'demo') {
    await signIn('demo', null, button);
  } else if (action === 'logout') {
    button.disabled = true;
    try {
      await api('mutation { logout }');
      Object.assign(state, {
        user: null, measurements: [], records: [], authMode: 'login', chartKind: 'PULSE',
        chartDays: 7, metricFilter: '', recordFilter: '', recordSearch: ''
      });
      history.replaceState(null, '', location.pathname);
      render();
    } catch (error) {
      showToast(error.message);
      button.disabled = false;
    }
  } else if (action === 'new-measurement') {
    openMeasurement();
  } else if (action === 'new-record') {
    openRecord();
  } else if (editRecord) {
    const record = state.records.find(item => item.id === editRecord);
    if (record) openRecord(record);
  } else if (editMeasurement) {
    const item = state.measurements.find(entry => entry.id === editMeasurement);
    if (item) openMeasurement(item);
  } else if (deleteRecord || deleteMeasurement) {
    confirmDelete(deleteRecord ?? deleteMeasurement, Boolean(deleteRecord));
  } else if (days) {
    state.chartDays = Number(days);
    for (const pill of app.querySelectorAll('[data-days]')) pill.setAttribute('aria-pressed', String(pill === button));
    renderChart();
  } else if (chart) {
    state.chartKind = chart;
    app.querySelector('#chart-kind').value = chart;
    renderChart();
  }
});

app.addEventListener('change', event => {
  const { id, value } = event.target;
  if (id === 'chart-kind') {
    state.chartKind = value;
    renderChart();
  } else if (id === 'metric-filter') {
    state.metricFilter = value;
    renderPage();
    app.querySelector('#metric-filter').focus();
  } else if (id === 'record-filter') {
    state.recordFilter = value;
    renderRecordList();
  }
});

app.addEventListener('input', event => {
  if (event.target.id === 'record-search') {
    state.recordSearch = event.target.value;
    renderRecordList();
  }
});

dialog.addEventListener('click', event => {
  if (event.target.closest('[data-action="close-dialog"]')) dialog.close();
});
dialog.addEventListener('change', event => {
  if (event.target.id === 'measurement-kind') setMeasurementFields(event.target.value);
});
dialog.addEventListener('cancel', event => {
  if (dialog.querySelector('button[type="submit"]:disabled')) event.preventDefault();
});
dialog.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.target;
  const submit = form.querySelector('button[type="submit"]');
  const closeButtons = dialog.querySelectorAll('[data-action="close-dialog"]');
  const errorBox = dialog.querySelector('#dialog-error');
  errorBox.hidden = true;
  submit.disabled = true;
  for (const button of closeButtons) button.disabled = true;
  try {
    const message = await dialogAction(new FormData(form));
    dialog.close();
    try {
      await refreshData();
      renderPage();
      showToast(message);
    } catch {
      showToast('Данные сохранены. Обновите страницу, чтобы их увидеть.');
    }
  } catch (error) {
    showError(errorBox, error);
  } finally {
    submit.disabled = false;
    for (const button of closeButtons) button.disabled = false;
  }
});

window.addEventListener('hashchange', () => {
  if (!state.user) return;
  state.page = readPage();
  renderApp();
  window.scrollTo(0, 0);
});

try {
  const { me } = await api(`query { me { ${userFields} } }`);
  if (me) {
    await refreshData();
    state.user = me;
  }
  state.page = readPage();
  render();
} catch (error) {
  renderAuth(error.message);
}
