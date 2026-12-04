(() => {
  if (!window.gcheckUser) return;

  const byId = id => document.getElementById(id);
  const fields = {
    created: 'Дата создания', description: 'Краткое описание заявки', area: 'Участок',
    equipmentType: 'Тип оборудования', equipment: 'Оборудование', status: 'Статус',
    requester: 'Заявитель', accepted: 'Взято в работу', closed: 'Дата закрытия'
  };
  const dimensions = ['area', 'requester', 'equipmentType', 'equipment', 'status'];
  const timeGroups = { month: 'Месяц создания', day: 'День создания' };
  const durations = {
    accept: 'Время до принятия', close: 'Время до закрытия', work: 'Время в работе'
  };
  const columns = [...Object.keys(fields), ...Object.keys(durations), 'age'];
  const methods = { median: 'медиана', p90: '90-й процентиль', average: 'среднее' };
  const queueBands = [
    { label: 'Меньше суток', from: 0, to: 1440 },
    { label: 'От 1 до 3 дней', from: 1440, to: 4320 },
    { label: 'От 3 до 7 дней', from: 4320, to: 10080 },
    { label: '7 дней и больше', from: 10080, to: Infinity }
  ];
  const dateFields = ['created', 'accepted', 'closed'];
  const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
  const calendar = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });
  const monthFormat = new Intl.DateTimeFormat('ru-RU', { year: 'numeric', month: 'long', timeZone: 'UTC' });
  const dayMs = 86_400_000;
  const minuteMs = 60_000;
  const palette = ['#3a5a52', '#487a89', '#a96d46', '#807397', '#6d8252', '#a58a44', '#a16e72', '#767774'];
  const selection = Object.fromEntries(dimensions.map(key => [key, new Set()]));
  const facets = {};

  let rows = [];
  let filtered = [];
  let matching = [];
  let accepted = [];
  let closed = [];
  let queue = [];
  let flow = [];
  let drill = 'created';
  let activePeriod = '30';
  let groups = [];
  let sortKey = 'created';
  let sortDirection = -1;
  let page = 1;

  function element(tag, value) {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    return node;
  }

  function fieldLabel(key) {
    return fields[key] || durations[key] || timeGroups[key] || 'Возраст открытой заявки';
  }

  function dateStamp(value) {
    // Sheets renders these as local wall-clock times. UTC keeps their subtraction independent of the browser.
    const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value);
    if (!match) return null;
    const [d, m, y, h, min, seconds = 0] = match.slice(1).filter(part => part !== undefined).map(Number);
    const time = Date.UTC(y, m - 1, d, h, min, seconds);
    const date = new Date(time);
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 &&
      date.getUTCDate() === d && date.getUTCHours() === h &&
      date.getUTCMinutes() === min && date.getUTCSeconds() === seconds ? time : null;
  }

  function dateKey(time) {
    return time === null ? '' : new Date(time).toISOString().slice(0, 10);
  }

  function duration(from, to) {
    return from !== null && to !== null && to >= from ? (to - from) / minuteMs : null;
  }

  function parseRows(values) {
    if (!values.length) return [];
    const headers = values[0].map(value => String(value).trim());
    const indexes = Object.fromEntries(Object.entries(fields).map(([key, name]) => [key, headers.indexOf(name)]));
    if (Object.values(indexes).includes(-1)) {
      throw new Error('В таблице не найдены столбцы «' +
        Object.keys(indexes).filter(key => indexes[key] === -1).map(fieldLabel).join('», «') + '».');
    }
    return values.slice(1).map(values => {
      const row = Object.fromEntries(Object.entries(indexes).map(([key, index]) => [key, String(values[index] ?? '').trim()]));
      if (!Object.values(row).some(Boolean)) return null;
      row.times = Object.fromEntries(dateFields.map(key => [key, dateStamp(row[key])]));
      row.day = dateKey(row.times.created);
      row.month = row.day.slice(0, 7);
      row.accept = duration(row.times.created, row.times.accepted);
      row.close = duration(row.times.created, row.times.closed);
      row.work = duration(row.times.accepted, row.times.closed);
      row.searchText = Object.keys(fields).map(key => row[key]).join(' ').toLowerCase();
      return row;
    }).filter(Boolean);
  }

  function moscowNow() {
    // All timestamps on this sheet are recorded in Moscow local time (UTC+3).
    return Date.now() + 180 * minuteMs;
  }

  function isQueue(row) {
    return row.status === 'Открыта' || row.status === 'В работе';
  }

  function dateFromKey(key) {
    return Date.parse(key + 'T00:00:00Z');
  }

  function choosePeriod(days) {
    activePeriod = days;
    const today = moscowNow();
    byId('month').value = '';
    byId('dateFrom').value = days === 'all' ? '' : dateKey(today - (Number(days) - 1) * dayMs);
    byId('dateTo').value = days === 'all' ? '' : dateKey(today);
    applyFilters();
  }

  function showSourceLink() {
    const { type, position } = window.gcheckUser;
    byId('sheetLink').hidden = (type || '').trim().toLowerCase() !== 'администратор' &&
      (position || '').trim().toLowerCase() !== 'сотрудник сги';
  }

  function updateFacetLabel(key) {
    const active = selection[key];
    facets[key].summary.textContent = active.size === 1 ? ([...active][0] || 'Не указано') :
      active.size ? 'Выбрано ' + active.size : 'Все значения';
    facets[key].clear.disabled = !active.size;
  }

  function initFacet(key) {
    const wrap = element('div');
    wrap.className = 'field';
    const title = element('span', fields[key]);
    title.id = 'label-' + key;
    const details = element('details');
    details.className = 'facet';
    const summary = element('summary');
    summary.id = 'summary-' + key;
    summary.setAttribute('aria-labelledby', title.id + ' ' + summary.id);
    const options = element('div');
    options.className = 'facet-options';
    const list = element('div');
    list.className = 'facet-list';
    const clear = element('button', 'Очистить');
    clear.type = 'button';
    clear.addEventListener('click', () => {
      selection[key].clear();
      list.querySelectorAll('input').forEach(input => { input.checked = false; });
      updateFacetLabel(key);
      applyFilters();
    });
    options.append(list, clear);
    details.append(summary, options);
    wrap.append(title, details);
    byId('facets').append(wrap);
    facets[key] = { summary, list, clear, details };
  }

  function refreshOptions() {
    const month = byId('month');
    const chosenMonth = month.value;
    const months = [...new Set(rows.map(row => row.month).filter(Boolean))].sort().reverse();
    month.replaceChildren(new Option('Все месяцы', ''), ...months.map(value => new Option(monthLabel(value), value)));
    month.value = months.includes(chosenMonth) ? chosenMonth : '';

    dimensions.forEach(key => {
      const values = [...new Set(rows.map(row => row[key]))].sort(calendar.compare);
      selection[key] = new Set([...selection[key]].filter(value => values.includes(value)));
      facets[key].list.replaceChildren(...values.map(value => {
        const label = element('label');
        label.className = 'facet-option';
        const input = element('input');
        input.type = 'checkbox';
        input.checked = selection[key].has(value);
        input.addEventListener('change', () => {
          if (input.checked) selection[key].add(value);
          else selection[key].delete(value);
          updateFacetLabel(key);
          applyFilters();
        });
        label.append(input, element('span', value || 'Не указано'));
        return label;
      }));
      updateFacetLabel(key);
    });
  }

  function renderFilterChips() {
    byId('filterChips').replaceChildren(...dimensions.flatMap(key =>
      [...selection[key]].map(value => {
        const label = fields[key] + ' · ' + (value || 'Не указано');
        const chip = element('button', label + ' ×');
        chip.type = 'button';
        chip.className = 'filter-chip';
        chip.setAttribute('aria-label', 'Убрать фильтр ' + label);
        chip.addEventListener('click', () => {
          selection[key].delete(value);
          refreshOptions();
          applyFilters();
          const chips = byId('filterChips');
          (chips.firstElementChild || byId('reset')).focus();
        });
        return chip;
      })
    ));
  }

  function selectedDates() {
    const month = byId('month').value;
    if (!month) return [byId('dateFrom').value, byId('dateTo').value];
    const end = new Date(dateFromKey(month + '-01'));
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    return [month + '-01', dateKey(end.valueOf())];
  }

  function applyFilters() {
    const [from, to] = selectedDates();
    const query = byId('search').value.toLowerCase().trim();
    const invalid = Boolean(from && to && from > to);
    byId('filterError').hidden = !invalid;
    byId('dateTo').setAttribute('aria-invalid', String(invalid));
    byId('periods').querySelectorAll('button').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.days === activePeriod));
    });
    const inPeriod = key => !invalid && ((!from && !to) || (key && (!from || key >= from) && (!to || key <= to)));
    const now = moscowNow();
    matching = rows.filter(row =>
      dimensions.every(key => !selection[key].size || selection[key].has(row[key])) &&
      (!query || row.searchText.includes(query))
    );
    filtered = matching.filter(row => inPeriod(row.day));
    accepted = matching.filter(row => row.accept !== null && inPeriod(dateKey(row.times.accepted)));
    closed = matching.filter(row => row.times.closed !== null && row.status.startsWith('Выполнена') &&
      inPeriod(dateKey(row.times.closed)));
    queue = matching.filter(isQueue);
    queue.forEach(row => { row.age = duration(row.times.created, now); });
    flow = invalid ? [] : groupFlow(from, to);
    page = 1;
    renderFilterChips();
    renderCards(invalid);
    renderFlow(invalid);
    renderQueue();
    renderChart();
    renderRows();
  }

  function describeTime(minutes) {
    if (minutes === null) return '—';
    if (minutes === 0) return '0 мин';
    if (minutes < 1) return number.format(minutes * 60) + ' сек';
    if (minutes < 60) return number.format(minutes) + ' мин';
    if (minutes < 1440) return number.format(minutes / 60) + ' ч';
    return number.format(minutes / 1440) + ' дн.';
  }

  function stats(list, key) {
    if (key === 'count') return { average: list.length, median: list.length, p90: list.length, measured: list.length };
    const values = list.map(row => row[key]).filter(Number.isFinite).sort((a, b) => a - b);
    const measured = values.length;
    const mid = Math.floor(measured / 2);
    return {
      average: measured ? values.reduce((sum, value) => sum + value, 0) / measured : null,
      median: measured ? (values[mid] + values[Math.floor((measured - 1) / 2)]) / 2 : null,
      p90: measured ? values[Math.ceil(measured * 0.9) - 1] : null,
      measured
    };
  }

  function openDrill(key) {
    drill = key;
    page = 1;
    sortKey = (key === 'closed' || key === 'worked') ? 'closed' : key === 'accepted' ? 'accepted' :
      key === 'created' ? 'created' : 'age';
    sortDirection = -1;
    renderRows();
    byId('detailScroll').scrollTop = 0;
    byId('requestsTitle').focus();
  }

  function card(label, value, note, key, enabled) {
    const article = element('article');
    article.className = 'card';
    const detail = element('p', note);
    detail.className = 'muted';
    const button = element('button');
    button.type = 'button';
    button.disabled = !enabled;
    button.setAttribute('aria-label', label + ' · ' + value + '. Показать заявки');
    button.append(element('strong', value));
    button.addEventListener('click', () => openDrill(key));
    article.append(element('h3', label), button, detail);
    return article;
  }

  function timingCard(label, list, key, note) {
    const { median, p90, measured } = stats(list, key);
    const tail = measured ? ' · 90% уложились в ' + describeTime(p90) : '';
    return card(label, describeTime(median), note + ' · ' + number.format(measured) + ' замеров' + tail,
      key === 'accept' ? 'accepted' : key === 'work' ? 'worked' : 'closed', measured > 0);
  }

  function renderCards(invalid) {
    const count = list => invalid ? '—' : number.format(list.length);
    byId('cards').replaceChildren(
      card('Создано', count(filtered), 'По дате создания', 'created', filtered.length > 0),
      card('Закрыто', count(closed), 'По отметке закрытия', 'closed', closed.length > 0),
      card('В очереди', number.format(queue.length), 'Открыта или в работе · все даты', 'queue', queue.length > 0),
      timingCard('До принятия · медиана', accepted, 'accept', 'По отметке принятия'),
      timingCard('До закрытия · медиана', closed, 'close', 'По отметке закрытия'),
      timingCard('Время в работе · медиана', closed, 'work', 'От принятия до закрытия')
    );
  }

  function queueBandRows(index) {
    const { from, to } = queueBands[index];
    return queue.filter(row => row.age !== null && row.age >= from && row.age < to);
  }

  function renderQueue() {
    const started = queue.filter(row => row.status === 'В работе').length;
    byId('queueInfo').textContent = queue.length ?
      'Ожидают принятия: ' + number.format(queue.length - started) + ' · в работе: ' + number.format(started) :
      'По выбранным фильтрам открытых заявок нет.';
    const bands = queueBands.map(({ label }, index) => [label, queueBandRows(index).length, String(index)]);
    const unknown = queue.filter(row => row.age === null).length;
    if (unknown) bands.push(['Без корректной даты', unknown, 'unknown']);
    byId('queueList').replaceChildren(...bands.map(([label, total, key]) => {
      const button = element('button');
      button.type = 'button';
      button.disabled = !total;
      button.dataset.band = key;
      button.append(element('span', label), element('strong', number.format(total)));
      button.addEventListener('click', () => openDrill(key));
      return button;
    }));
  }

  function listView() {
    if (drill === 'closed') return ['Закрытые за период', closed];
    if (drill === 'worked') return ['Закрытые за период · время в работе', closed.filter(row => row.work !== null)];
    if (drill === 'accepted') return ['Принятые в работу за период', accepted];
    if (drill === 'queue') return ['Текущая очередь', queue];
    if (drill === 'unknown') return ['Текущая очередь · без корректной даты', queue.filter(row => row.age === null)];
    if (drill in queueBands) return ['Текущая очередь · ' + queueBands[drill].label.toLowerCase(), queueBandRows(drill)];
    return ['Созданные за период', filtered];
  }

  function groupFlow(from, to) {
    const events = [
      ...filtered.filter(row => row.day).map(row => [row.day, 'value']),
      ...closed.map(row => [dateKey(row.times.closed), 'closed'])
    ];
    if (!events.length) return [];
    const dates = events.map(([day]) => day).sort();
    const start = dateFromKey(from || dates[0]);
    const end = dateFromKey(to || dates.at(-1));
    const days = (end - start) / dayMs + 1;
    const step = days <= 31 ? 1 : 7;
    const byMonth = days > 120;
    const bucket = date => byMonth ? dateKey(date).slice(0, 7) :
      dateKey(start + Math.floor((date - start) / dayMs / step) * step * dayMs);
    const points = new Map();
    const first = byMonth ? dateFromKey(dateKey(start).slice(0, 7) + '-01') : start;
    for (let date = first; date <= end;) {
      const key = bucket(date);
      const short = day => groupLabel(dateKey(day), 'day');
      const last = Math.min(end, date + (step - 1) * dayMs);
      const label = byMonth ? monthLabel(key) : date === last ? short(date) : short(date) + ' – ' + short(last);
      points.set(key, { key, label, value: 0, closed: 0 });
      if (byMonth) {
        const next = new Date(date);
        next.setUTCMonth(next.getUTCMonth() + 1);
        date = next.valueOf();
      } else {
        date += step * dayMs;
      }
    }
    events.forEach(([day, event]) => { points.get(bucket(dateFromKey(day)))[event]++; });
    return [...points.values()];
  }

  function renderFlow(invalid) {
    const created = flow.reduce((sum, point) => sum + point.value, 0);
    const completed = flow.reduce((sum, point) => sum + point.closed, 0);
    const balance = created - completed;
    const undated = filtered.length - created;
    const excluded = undated ? ' · без даты создания ' + number.format(undated) : '';
    byId('flowBalance').textContent = invalid ? 'Укажите корректные границы периода.' : flow.length ?
      'Создано ' + number.format(created) + ' · закрыто ' + number.format(completed) +
      ' · разница ' + (balance > 0 ? '+' : '') + number.format(balance) + excluded :
      'За этот период нет заявок с отметками создания или закрытия' + excluded + '.';
    byId('flowWrap').hidden = byId('flowLegend').hidden = byId('flowDetails').hidden = !flow.length;
    byId('exportFlow').disabled = !flow.length;
    byId('flowBody').replaceChildren(...flow.map(point => tableRow([point.label, point.value, point.closed])));
    drawFlow();
  }

  function drawFlow() {
    if (flow.length) renderLine(flow, value => number.format(value), true, 'flowCanvas', ['value', 'closed']);
  }

  function monthLabel(key) {
    return monthFormat.format(new Date(key + '-01T00:00:00Z'));
  }

  function groupLabel(key, group) {
    if (!key) return 'Не указано';
    if (group === 'month') return monthLabel(key);
    if (group === 'day') return key.split('-').reverse().join('.');
    return key;
  }

  function metricLabel(metric, method) {
    if (metric === 'count') return 'Количество заявок';
    return durations[metric] + ' (' + methods[method] + ')';
  }

  function chartOptions() {
    const type = byId('chartType').value;
    const group = byId('group');
    const metric = byId('metric');
    for (const option of group.options) option.disabled = type === 'line' && !(option.value in timeGroups);
    for (const option of metric.options) option.disabled = type === 'donut' && option.value !== 'count';
    if (group.selectedOptions[0].disabled) group.value = 'month';
    if (metric.selectedOptions[0].disabled) metric.value = 'count';
    byId('method').disabled = metric.value === 'count';
    return { type, group: group.value, metric: metric.value, method: byId('method').value };
  }

  function groupRows({ group, metric, method, type }) {
    const buckets = new Map();
    for (const row of filtered) {
      const key = row[group];
      if (!key && type === 'line') continue;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(row);
    }
    if (type === 'line' && buckets.size) {
      const keys = [...buckets.keys()].sort();
      const last = keys.at(-1);
      const date = new Date(keys[0] + (group === 'month' ? '-01' : '') + 'T00:00:00Z');
      let key = keys[0];
      // Include days or months with no requests so the line shows gaps and zeros in the right place.
      while (key < last) {
        if (!buckets.has(key)) buckets.set(key, []);
        if (group === 'month') date.setUTCMonth(date.getUTCMonth() + 1);
        else date.setTime(date.valueOf() + dayMs);
        key = dateKey(date.valueOf()).slice(0, group === 'month' ? 7 : 10);
      }
    }
    const result = Array.from(buckets, ([key, list]) => {
      const summary = stats(list, metric);
      return { key, label: groupLabel(key, group), value: summary[method], measured: summary.measured, total: list.length };
    });
    if (group in timeGroups) return result.sort((a, b) => calendar.compare(a.key, b.key));
    return result.sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || calendar.compare(a.label, b.label));
  }

  function renderBars(points, format) {
    const max = points.reduce((top, item) => Math.max(top, item.value), 0);
    byId('bars').replaceChildren(...points.map(point => {
      const row = element('div');
      row.className = 'bar-row';
      const track = element('div');
      const fill = element('div');
      const value = element('span', format(point.value));
      track.className = 'bar-track';
      fill.className = 'bar-fill';
      fill.style.width = (max ? point.value / max * 100 : 0) + '%';
      value.className = 'bar-value';
      track.append(fill);
      row.append(element('span', point.label), track, value);
      return row;
    }));
  }

  function prepareCanvas(id = 'canvas') {
    const canvas = byId(id);
    const { width, height } = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    ctx.font = '12px Manrope, Arial, sans-serif';
    return { ctx, width, height };
  }

  function renderLine(points, format, integerAxis, canvasId = 'canvas', series = ['value']) {
    const { ctx, width, height } = prepareCanvas(canvasId);
    if (!width) return;
    const max = points.reduce((top, point) => Math.max(top, ...series.map(key => point[key] ?? 0)), 0);
    const top = 14;
    const bottom = height - 33;
    const left = Math.max(43, ctx.measureText(format(max)).width + 13);
    const right = width - 18;
    const x = index => points.length === 1 ? (left + right) / 2 : left + index / (points.length - 1) * (right - left);
    const y = value => bottom - value / (max || 1) * (bottom - top);
    ctx.fillStyle = '#6b6a61';
    ctx.strokeStyle = '#e4e2d9';
    ctx.textBaseline = 'middle';
    const ticks = new Set([0, 0.25, 0.5, 0.75, 1].map(fraction =>
      integerAxis ? Math.round(max * fraction) : max * fraction
    ));
    ticks.forEach(tick => {
      const at = y(tick);
      ctx.beginPath();
      ctx.moveTo(left, at);
      ctx.lineTo(right, at);
      ctx.stroke();
      ctx.fillText(format(tick), 0, at);
    });
    const labelStep = Math.max(1, Math.ceil(points.length / Math.max(1, Math.floor((right - left) / 108))));
    points.forEach((point, index) => {
      if (index % labelStep !== 0) return;
      const label = point.key.length === 7 ? point.key.slice(5) + '.' + point.key.slice(0, 4) :
        point.label.slice(0, 5);
      const labelWidth = ctx.measureText(label).width;
      ctx.fillText(label, Math.min(width - labelWidth, x(index) - labelWidth / 2), height - 12);
    });
    series.forEach((key, seriesIndex) => {
      ctx.strokeStyle = ctx.fillStyle = palette[seriesIndex];
      ctx.lineWidth = 2;
      ctx.setLineDash(seriesIndex ? [5, 4] : []);
      ctx.beginPath();
      points.forEach((point, index) => {
        if (point[key] === null) return;
        if (index && points[index - 1][key] !== null) ctx.lineTo(x(index), y(point[key]));
        else ctx.moveTo(x(index), y(point[key]));
      });
      ctx.stroke();
      ctx.setLineDash([]);
      if (points.length <= 120 || points.some(point => point[key] === null)) {
        points.forEach((point, index) => {
          if (point[key] === null) return;
          ctx.beginPath();
          ctx.arc(x(index), y(point[key]), points.length > 120 ? 1.5 : 3, 0, 2 * Math.PI);
          ctx.fill();
        });
      }
    });
  }

  function renderDonut(points) {
    const sorted = [...points].sort((a, b) => b.value - a.value);
    const parts = sorted.length > palette.length ? sorted.slice(0, palette.length - 1) : sorted;
    if (parts.length < sorted.length) {
      parts.push({ label: 'Прочие группы', value: sorted.slice(parts.length).reduce((sum, item) => sum + item.value, 0) });
    }
    const { ctx, width, height } = prepareCanvas();
    const total = parts.reduce((sum, item) => sum + item.value, 0);
    const radius = Math.min(width, height) * 0.36;
    let start = -Math.PI / 2;
    const legend = parts.map((part, index) => {
      const end = start + part.value / total * Math.PI * 2;
      ctx.strokeStyle = palette[index];
      ctx.lineWidth = radius * 0.4;
      ctx.beginPath();
      ctx.arc(width / 2, height / 2, radius, start, end);
      ctx.stroke();
      start = end;
      const item = element('li');
      const swatch = element('span');
      swatch.className = 'swatch';
      swatch.style.backgroundColor = palette[index];
      item.append(swatch, part.label + ' · ' + number.format(part.value) + ' (' + number.format(part.value / total * 100) + '%)');
      return item;
    });
    ctx.fillStyle = palette[0];
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 24px Manrope, Arial, sans-serif';
    ctx.fillText(number.format(total), width / 2, height / 2);
    byId('legend').replaceChildren(...legend);
  }

  function drawChart(options) {
    const { type, metric } = options;
    const points = groups.filter(group => group.value !== null);
    const format = metric === 'count' ? value => number.format(value) : describeTime;
    byId('chartEmpty').hidden = points.length > 0;
    byId('bars').hidden = !points.length || type !== 'bar';
    byId('canvasWrap').hidden = !points.length || type === 'bar';
    byId('legend').replaceChildren();
    if (!points.length) return;
    if (type === 'bar') renderBars(points, format);
    if (type === 'line') renderLine(groups, format, metric === 'count');
    if (type === 'donut') renderDonut(points);
  }

  function tableRow(values, tag = 'td') {
    const row = element('tr');
    row.append(...values.map(value => element(tag, value)));
    return row;
  }

  function summaryHeaders(options) {
    const { group, metric, method } = options;
    const columns = [fieldLabel(group), metricLabel(metric, method)];
    return metric === 'count' ? columns : [...columns, 'Заявок с отметками', 'Всего заявок'];
  }

  function renderChart() {
    const options = chartOptions();
    const { metric } = options;
    groups = groupRows(options);
    drawChart(options);
    byId('summaryHead').replaceChildren(tableRow(summaryHeaders(options), 'th'));
    byId('summaryBody').replaceChildren(...groups.map(({ label, value, measured, total }) =>
      tableRow(metric === 'count' ? [label, number.format(value)] :
        [label, describeTime(value), number.format(measured), number.format(total)])
    ));
    byId('summaryDetails').hidden = !groups.length;
    byId('exportSummary').disabled = !groups.length;
  }

  function sortedRows(list) {
    return [...list].sort((a, b) => {
      const left = (dateFields.includes(sortKey) ? a.times[sortKey] : a[sortKey]) ?? null;
      const right = (dateFields.includes(sortKey) ? b.times[sortKey] : b[sortKey]) ?? null;
      if (left === null || right === null) return Number(left === null) - Number(right === null);
      return sortDirection * (typeof left === 'number' ? left - right : calendar.compare(left, right));
    });
  }

  function renderRows() {
    const pageSize = Number(byId('pageSize').value);
    const [title, list] = listView();
    byId('requestsTitle').textContent = title;
    byId('clearDrill').hidden = drill === 'created';
    const pages = Math.ceil(list.length / pageSize) || 1;
    const start = (page - 1) * pageSize;
    byId('detailBody').replaceChildren(...sortedRows(list).slice(start, start + pageSize).map(row => {
      const cells = columns.map(key => key in durations || key === 'age' ? describeTime(row[key] ?? null) : row[key] || '—');
      const tr = tableRow(cells);
      const status = element('span', row.status || '—');
      const modifier = row.status === 'Открыта' ? ' status-open' :
        row.status === 'В работе' ? ' status-working' : row.status.startsWith('Выполнена') ? ' status-done' : '';
      status.className = 'status-badge' + modifier;
      tr.cells[columns.indexOf('status')].replaceChildren(status);
      return tr;
    }));
    byId('detailHead').querySelectorAll('th').forEach(th => {
      if (th.dataset.key === sortKey) th.setAttribute('aria-sort', sortDirection > 0 ? 'ascending' : 'descending');
      else th.removeAttribute('aria-sort');
    });
    byId('detailScroll').hidden = !list.length;
    byId('pagination').hidden = !list.length;
    byId('exportRows').disabled = !list.length;
    byId('prev').disabled = page <= 1;
    byId('next').disabled = page >= pages;
    byId('pageLabel').textContent = page + ' из ' + pages;
    byId('resultCount').textContent = list.length ? 'Заявок: ' + number.format(list.length) :
      rows.length ? 'По выбранным фильтрам заявок нет.' : 'В таблице заявок пока нет.';
  }

  function csvCell(value) {
    if (typeof value === 'number') return String(Math.round(value * 10000) / 10000).replace('.', ',');
    const text = String(value ?? '');
    const safeText = /^[\s\uFEFF]*[=+\-@]/.test(text) ? "'" + text : text;
    return '"' + safeText.replaceAll('"', '""') + '"';
  }

  function downloadCsv(filename, header, data) {
    const lines = [header, ...data].map(row => row.map(csvCell).join(';')).join('\r\n');
    const href = URL.createObjectURL(new Blob(['\uFEFF', lines], { type: 'text/csv;charset=utf-8' }));
    const anchor = element('a');
    anchor.href = href;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  async function load() {
    const state = byId('loadState');
    state.hidden = false;
    state.classList.remove('error');
    state.textContent = 'Загружаем заявки…';
    byId('refresh').disabled = true;
    try {
      rows = parseRows(await window.sgiData.loadValues('A:I'));
      refreshOptions();
      state.hidden = true;
      const firstLoad = byId('dashboard').hidden;
      byId('dashboard').hidden = false;
      const updated = new Intl.DateTimeFormat('ru-RU', {
        timeZone: 'Europe/Moscow', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit'
      });
      byId('updated').textContent = 'Обновлено ' + updated.format(new Date()) + ' МСК';
      if (firstLoad) choosePeriod(activePeriod);
      else applyFilters();
    } catch (error) {
      state.classList.add('error');
      state.textContent = 'Не удалось обновить заявки. ' +
        (error.message.startsWith('В таблице') ? error.message : 'Попробуйте обновить страницу.');
      if (!byId('dashboard').hidden) state.textContent += ' Ниже показаны ранее загруженные данные.';
    } finally {
      byId('refresh').disabled = false;
    }
  }

  byId('sheetLink').href = window.sgiData.sheetUrl;
  showSourceLink();
  document.addEventListener('gcheck:user', showSourceLink);
  dimensions.forEach(initFacet);
  byId('group').append(...[...dimensions, ...Object.keys(timeGroups)].map(key => new Option(fieldLabel(key), key)));
  byId('detailHead').append(tableRow(columns.map(() => ''), 'th'));
  byId('detailHead').querySelectorAll('th').forEach((th, index) => {
    const key = columns[index];
    th.dataset.key = key;
    th.scope = 'col';
    const button = element('button', fieldLabel(key));
    button.type = 'button';
    button.addEventListener('click', () => {
      sortDirection = sortKey === key ? -sortDirection : 1;
      sortKey = key;
      page = 1;
      renderRows();
    });
    th.append(button);
  });

  byId('periods').addEventListener('click', event => {
    const days = event.target.closest('button')?.dataset.days;
    if (days) choosePeriod(days);
  });
  byId('month').addEventListener('change', () => {
    activePeriod = byId('month').value ? '' : 'all';
    byId('dateFrom').value = byId('dateTo').value = '';
    applyFilters();
  });
  ['dateFrom', 'dateTo'].forEach(id => byId(id).addEventListener('change', () => {
    byId('month').value = '';
    activePeriod = byId('dateFrom').value || byId('dateTo').value ? '' : 'all';
    applyFilters();
  }));
  byId('search').addEventListener('input', applyFilters);
  byId('reset').addEventListener('click', () => {
    byId('search').value = '';
    drill = 'created';
    sortKey = 'created';
    sortDirection = -1;
    dimensions.forEach(key => {
      selection[key].clear();
      facets[key].details.open = false;
    });
    refreshOptions();
    choosePeriod('30');
  });
  ['chartType', 'group', 'metric', 'method'].forEach(id => byId(id).addEventListener('change', renderChart));
  new ResizeObserver(() => {
    if (!byId('canvasWrap').hidden) drawChart(chartOptions());
  }).observe(byId('canvasWrap'));
  new ResizeObserver(drawFlow).observe(byId('flowWrap'));
  byId('clearDrill').addEventListener('click', () => openDrill('created'));
  byId('pageSize').addEventListener('change', () => { page = 1; renderRows(); });
  byId('prev').addEventListener('click', () => { page--; renderRows(); byId('detailScroll').scrollTop = 0; });
  byId('next').addEventListener('click', () => { page++; renderRows(); byId('detailScroll').scrollTop = 0; });
  byId('refresh').addEventListener('click', load);
  byId('exportRows').addEventListener('click', () => {
    const [, list] = listView();
    downloadCsv('sgi-заявки.csv', columns.map(key => fieldLabel(key) + (key in durations || key === 'age' ? ', мин' : '')),
      sortedRows(list).map(row => columns.map(key => row[key])));
  });
  byId('exportFlow').addEventListener('click', () => {
    downloadCsv('sgi-динамика.csv', ['Дата или период', 'Создано', 'Закрыто'],
      flow.map(({ label, value, closed }) => [label, value, closed]));
  });
  byId('exportSummary').addEventListener('click', () => {
    const options = chartOptions();
    const headers = summaryHeaders(options);
    if (options.metric !== 'count') headers[1] += ', мин';
    downloadCsv('sgi-сводка.csv', headers, groups.map(({ label, value, measured, total }) =>
      options.metric === 'count' ? [label, value] : [label, value, measured, total]));
  });
  load();
})();
