(() => {
  if (!window.gcheckUser) return;

  const byId = id => document.getElementById(id);
  const number = new Intl.NumberFormat('ru-RU');
  const decimal = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
  const calendar = new Intl.Collator('ru');
  const moscowDate = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow'
  });
  const dateRange = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'
  });
  const shortDate = new Intl.DateTimeFormat('ru-RU', {
    day: '2-digit', month: '2-digit', timeZone: 'UTC'
  });
  const day = 86_400_000;
  const minute = 60_000;
  const headers = {
    created: 'Дата создания', accepted: 'Взято в работу', closed: 'Дата закрытия',
    area: 'Участок', status: 'Статус'
  };
  let requests = [];
  let loadedAt;

  function element(tag, value) {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    return node;
  }

  function sheetStamp(value) {
    // The sheet uses Moscow wall-clock time. Represent it in UTC for date grouping and subtraction.
    const match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value);
    if (!match) return null;
    const [d, m, y, h, min, s = 0] = match.slice(1).map(part => Number(part ?? 0));
    const stamp = Date.UTC(y, m - 1, d, h, min, s);
    const date = new Date(stamp);
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 &&
      date.getUTCDate() === d && date.getUTCHours() === h &&
      date.getUTCMinutes() === min && date.getUTCSeconds() === s ? stamp : null;
  }

  function parseRows(values) {
    if (!values.length) return [];
    const names = values[0].map(value => String(value).trim());
    const indexes = Object.fromEntries(Object.entries(headers).map(([key, name]) => [key, names.indexOf(name)]));
    if (Object.values(indexes).includes(-1)) throw new Error('В таблице не найдены столбцы для сводки.');
    return values.slice(1).map(row => {
      const field = key => String(row[indexes[key]] ?? '').trim();
      const status = field('status');
      return {
        created: sheetStamp(field('created')),
        accepted: sheetStamp(field('accepted')),
        closed: status.startsWith('Выполнена') ? sheetStamp(field('closed')) : null,
        status,
        area: field('area') || 'Участок не указан'
      };
    }).filter(row => row.status || row.created !== null || row.accepted !== null);
  }

  function rangeForPeriod(days) {
    // Moscow is UTC+3 for the dates covered by this report.
    const now = loadedAt.valueOf() + 180 * minute;
    const end = (Math.floor(now / day) + 1) * day;
    const start = end - days * day;
    return { now, start, end, days };
  }

  function inRange(stamp, start, end) {
    return stamp !== null && stamp >= start && stamp < end;
  }

  function differenceLabel(current, previous, historyCoversPrevious) {
    if (!historyCoversPrevious) return 'Недостаточно данных для сравнения';
    const diff = current - previous;
    if (!diff) return 'Столько же, сколько в прошлом периоде';
    return (diff > 0 ? '+' : '−') + number.format(Math.abs(diff)) + ' к прошлому периоду';
  }

  function describeTime(minutes) {
    if (minutes === 0) return '0 мин';
    if (minutes < 1) return number.format(Math.round(minutes * 60)) + ' сек';
    if (minutes < 60) return decimal.format(minutes) + ' мин';
    if (minutes < 1440) return decimal.format(minutes / 60) + ' ч';
    return decimal.format(minutes / 1440) + ' дн.';
  }

  function renderMedian(rows, field, prefix) {
    const durations = rows.filter(row => row.created !== null && row[field] >= row.created)
      .map(row => (row[field] - row.created) / minute).sort((a, b) => a - b);
    const count = durations.length;
    const median = count ? (durations[Math.floor(count / 2)] + durations[Math.floor((count - 1) / 2)]) / 2 : null;
    byId(prefix + 'Time').textContent = median === null ? '—' : describeTime(median);
    byId(prefix + 'Sample').textContent = count ? 'Заявок в расчёте: ' + number.format(count) : 'Нет данных за период';
  }

  function flowBuckets(created, closed, { start, days }, step) {
    const buckets = Array.from({ length: Math.ceil(days / step) }, (_, index) => {
      const first = start + index * step * day;
      const last = start + (Math.min((index + 1) * step, days) - 1) * day;
      return { label: dateRange.formatRange(first, last), tick: shortDate.format(first), created: 0, closed: 0 };
    });
    for (const [field, rows] of [['created', created], ['closed', closed]]) {
      for (const row of rows) buckets[Math.floor((row[field] - start) / (step * day))][field]++;
    }
    return buckets;
  }

  function renderFlow(created, closed, period) {
    const total = created.length + closed.length;
    const balance = closed.length - created.length;
    byId('flowNote').textContent = total ?
      balance ? 'Закрыто на ' + number.format(Math.abs(balance)) + (balance > 0 ? ' больше' : ' меньше') + ', чем поступило.' :
        'Поступило и закрыто одинаковое число заявок.' :
      'В выбранном периоде не было поступлений или закрытий.';
    byId('flowPlot').hidden = !total;
    if (!total) return;

    const step = period.days <= 7 ? 1 : Math.ceil(period.days / 6);
    byId('stepLabel').textContent = step === 1 ? 'По дням' : 'По ' + step + ' дней';
    const buckets = flowBuckets(created, closed, period, step);
    const size = Math.max(...buckets.map(({ created, closed }) => Math.max(created, closed)));
    const ceiling = Math.ceil(size / 4) * 4;
    byId('axis').replaceChildren(...[4, 3, 2, 1, 0].map(part => element('span', number.format(ceiling * part / 4))));
    byId('buckets').replaceChildren(...buckets.map(bucket => {
      const group = element('div');
      group.className = 'bucket';
      group.title = bucket.label + ' · поступило ' + bucket.created + ' · закрыто ' + bucket.closed;
      const pair = element('div');
      pair.className = 'pair';
      for (const key of ['created', 'closed']) {
        const bar = element('span');
        bar.className = 'bar ' + key;
        bar.style.setProperty('--height', bucket[key] / ceiling * 100 + '%');
        pair.append(bar);
      }
      const tick = element('span', bucket.tick);
      tick.className = 'tick';
      group.append(pair, tick);
      return group;
    }));
    byId('flowRows').replaceChildren(...buckets.map(bucket => {
      const row = element('tr');
      row.append(...[bucket.label, number.format(bucket.created), number.format(bucket.closed)].map(value => element('td', value)));
      return row;
    }));
  }

  function renderAreas(queue, now) {
    const old = queue.filter(row => row.created !== null && now - row.created >= 7 * day).length;
    byId('aging').textContent = queue.length ? 'Открыты 7 дней и дольше: ' + number.format(old) : '';
    const counts = new Map();
    queue.forEach(row => counts.set(row.area, (counts.get(row.area) ?? 0) + 1));
    const ranked = [...counts].sort((a, b) => b[1] - a[1] || calendar.compare(a[0], b[0]));
    const top = ranked.slice(0, 5);
    if (ranked.length > top.length) {
      top.push(['Остальные участки', ranked.slice(5).reduce((sum, [, count]) => sum + count, 0)]);
    }
    byId('areasNote').textContent = queue.length ? 'Заявки в статусах «Открыта» и «В работе» на момент загрузки.' :
      'Сейчас открытых заявок нет.';
    const max = Math.max(...top.map(([, count]) => count));
    byId('areas').replaceChildren(...top.map(([area, count]) => {
      const item = element('li');
      const name = element('span', area);
      name.className = 'area-name';
      const track = element('span');
      track.className = 'area-track';
      track.setAttribute('aria-hidden', 'true');
      const fill = element('i');
      fill.style.setProperty('--width', count / max * 100 + '%');
      track.append(fill);
      const total = element('span', number.format(count));
      total.className = 'area-count';
      item.append(name, track, total);
      return item;
    }));
  }

  function render() {
    const period = rangeForPeriod(Number(byId('period').value));
    const { now, start, end, days } = period;
    const preceding = start - days * day;
    const created = requests.filter(row => inRange(row.created, start, end));
    const closed = requests.filter(row => inRange(row.closed, start, end));
    const accepted = requests.filter(row => inRange(row.accepted, start, end));
    const queue = requests.filter(row => row.status === 'Открыта' || row.status === 'В работе');
    const inProgress = queue.filter(row => row.status === 'В работе').length;
    const hasHistory = requests.some(row => row.created !== null && row.created <= preceding);

    byId('periodLabel').textContent = 'СГИ · ' + dateRange.formatRange(start, end - day);
    byId('createdCount').textContent = number.format(created.length);
    byId('closedCount').textContent = number.format(closed.length);
    for (const [field, current] of [['created', created], ['closed', closed]]) {
      const previous = requests.filter(row => inRange(row[field], preceding, start)).length;
      byId(field + 'Change').textContent = differenceLabel(current.length, previous, hasHistory);
    }
    byId('openCount').textContent = number.format(queue.length);
    byId('openSplit').textContent = number.format(queue.length - inProgress) + ' ожидают · ' +
      number.format(inProgress) + ' в работе';

    renderFlow(created, closed, period);
    renderMedian(accepted, 'accepted', 'accept');
    renderMedian(closed, 'closed', 'close');
    renderAreas(queue, now);
    byId('stamp').textContent = 'Данные на ' + moscowDate.format(loadedAt) + ' МСК';
  }

  async function load() {
    const status = byId('statusText');
    status.classList.remove('error');
    status.textContent = 'Загружаем сводку…';
    byId('retry').hidden = true;
    try {
      requests = parseRows(await window.sgiData.loadValues('A:I'));
      loadedAt = new Date();
      render();
      byId('status').hidden = true;
      byId('report').hidden = false;
      byId('period').disabled = false;
      byId('print').disabled = false;
    } catch (error) {
      status.classList.add('error');
      status.textContent = error.message === 'В таблице не найдены столбцы для сводки.' ?
        error.message : 'Не удалось загрузить данные. Попробуйте ещё раз.';
      byId('retry').hidden = false;
    }
  }

  byId('period').addEventListener('change', render);
  byId('print').addEventListener('click', () => window.print());
  byId('retry').addEventListener('click', load);
  load();
})();
