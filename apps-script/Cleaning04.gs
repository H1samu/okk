const CLEANING04 = {
  journal: 'НАССР-К-04',
  spreadsheet: '1XInX8PlYyKo8Thn2tFy5pyPQmjOUDNhEUIrICZ7BVsw',
  sheetId: 0,
  responsible: ['Кривцова Ю.А.'],
  rows: 7,
  columns: 14
};

function cleaning04Sheet_() {
  const sheet = SpreadsheetApp.openById(CLEANING04.spreadsheet).getSheetById(CLEANING04.sheetId);
  if (!sheet) throw new Error('Не найден лист НАССР-К-04');
  return sheet;
}

function cleaning04Blocks_(sheet) {
  const rows = sheet.getRange(1, 1, Math.max(1, sheet.getLastRow()), 3).getDisplayValues();
  const blocks = new Map();
  rows.forEach(([room, type, title], index) => {
    const match = title.trim().match(/^График на (\d{4}) год$/);
    if (room !== 'Помещение' || type !== 'План/Факт' || !match) return;
    const year = Number(match[1]);
    if (blocks.has(year)) throw new Error('В журнале два графика на ' + year + ' год');
    blocks.set(year, index + 1);
  });
  return blocks;
}

function cleaning04ResponsibleCell_(sheet, row) {
  const label = sheet.getRange(row + 6, 1);
  const merged = label.getMergedRanges()[0];
  const firstFree = merged ? merged.getLastColumn() + 1 : 2;
  return firstFree > CLEANING04.columns
    ? { cell: label, inline: true }
    : { cell: sheet.getRange(row + 6, firstFree), inline: false };
}

function cleaning04Read_(sheet, blocks, year) {
  const years = [...blocks.keys()].sort((a, b) => b - a);
  const row = blocks.get(year);
  if (!row) return { ok: false, error: 'year_not_found' };
  const { cell, inline } = cleaning04ResponsibleCell_(sheet, row);
  const responsible = cell.getDisplayValue().trim();
  const timeZone = sheet.getParent().getSpreadsheetTimeZone();
  const days = sheet.getRange(row + 2, 3, 4, 12).getValues().map(values => values.map(value =>
    value instanceof Date ? Utilities.formatDate(value, timeZone, 'd') : String(value).trim()
  ));
  return {
    ok: true, year, years, days,
    responsible: inline ? responsible.replace(/^Ответственный:\s*/, '') : responsible,
    options: CLEANING04.responsible
  };
}

function cleaning04DefaultDays_(year) {
  return Array.from({ length: 12 }, (_, month) =>
    new Date(Date.UTC(year, month, 15)).getUTCDay() === 0 ? 16 : 15
  );
}

function cleaning04WriteResponsible_(sheet, row, name) {
  const { cell, inline } = cleaning04ResponsibleCell_(sheet, row);
  cell.setValue(inline ? 'Ответственный: ' + name : name);
}

function cleaning04WithLock_(callback) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    const result = callback();
    SpreadsheetApp.flush();
    return result;
  } finally {
    lock.releaseLock();
  }
}

function cleaning04EnsureYear_(sheet, year, initialize) {
  const blocks = cleaning04Blocks_(sheet);
  const existing = blocks.get(year);
  const plan = cleaning04DefaultDays_(year);
  if (existing) {
    if (initialize) {
      [2, 4].forEach(offset => {
        const range = sheet.getRange(existing + offset, 3, 1, 12);
        const values = range.getValues()[0];
        const formulas = range.getFormulas()[0];
        values.forEach((value, month) => {
          if (value === '' && !formulas[month]) range.getCell(1, month + 1).setNumberFormat('0').setValue(plan[month]);
        });
      });
      const { cell, inline } = cleaning04ResponsibleCell_(sheet, existing);
      const current = cell.getDisplayValue().trim();
      if (!current || (inline && current === 'Ответственный:')) {
        cleaning04WriteResponsible_(sheet, existing, CLEANING04.responsible[0]);
      }
    }
    return;
  }
  const templateRow = [...blocks.values()][0];
  if (!templateRow) throw new Error('Не найден шаблон графика НАССР-К-04');

  const row = Math.max(sheet.getLastRow(), ...[...blocks.values()].map(start => start + CLEANING04.rows - 1)) + 2;
  const missingRows = row + CLEANING04.rows - 1 - sheet.getMaxRows();
  if (missingRows > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missingRows);

  const template = sheet.getRange(templateRow, 1, CLEANING04.rows, CLEANING04.columns);
  const destination = sheet.getRange(row, 1, CLEANING04.rows, CLEANING04.columns);
  template.copyTo(destination, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  template.getMergedRanges().forEach(merged => {
    const copy = sheet.getRange(row + merged.getRow() - templateRow, merged.getColumn(),
      merged.getNumRows(), merged.getNumColumns());
    if (!copy.isPartOfMerge()) copy.merge();
  });
  const labels = template.getDisplayValues();
  sheet.getRange(row, 1).setValue(labels[0][0]);
  sheet.getRange(row, 2).setValue(labels[0][1]);
  sheet.getRange(row + 1, 3, 1, 12).setValues([labels[1].slice(2)]);
  [2, 4].forEach(offset => sheet.getRange(row + offset, 1).setValue(labels[offset][0]));
  sheet.getRange(row + 2, 2, 4, 1).setValues(labels.slice(2, 6).map(entry => [entry[1]]));
  const empty = Array(12).fill('');
  sheet.getRange(row + 2, 3, 4, 12).setNumberFormat('0').setValues([plan, empty, plan, empty]);
  sheet.getRange(row + 6, 1).setValue('Ответственный:');
  cleaning04WriteResponsible_(sheet, row, CLEANING04.responsible[0]);
  sheet.getRange(row, 3).setValue('График на ' + year + ' год');
}

function cleaning04CurrentYear_(sheet) {
  return Number(Utilities.formatDate(new Date(), sheet.getParent().getSpreadsheetTimeZone(), 'yyyy'));
}

function cleaning04RunYearly() {
  const result = cleaning04WithLock_(() => {
    const sheet = cleaning04Sheet_();
    cleaning04EnsureYear_(sheet, cleaning04CurrentYear_(sheet), false);
    return { ok: true };
  });
  if (!result.ok) throw new Error(result.error);
}

function cleaning04InstallSchedule() {
  const result = cleaning04WithLock_(() => {
    const sheet = cleaning04Sheet_();
    cleaning04EnsureYear_(sheet, cleaning04CurrentYear_(sheet), true);
    if (!ScriptApp.getProjectTriggers().some(trigger => trigger.getHandlerFunction() === 'cleaning04RunYearly')) {
      ScriptApp.newTrigger('cleaning04RunYearly').timeBased().everyDays(1).atHour(1)
        .inTimezone(sheet.getParent().getSpreadsheetTimeZone()).create();
    }
    return { ok: true };
  });
  if (!result.ok) throw new Error(result.error);
}

function cleaning04Request_(req) {
  const actor = checkToken_(req.token, true);
  if (!actor.ok) return actor;
  if (actor.allowed !== '*' && !(Array.isArray(actor.allowed) && actor.allowed.includes(CLEANING04.journal))) {
    return { ok: false, error: 'forbidden' };
  }
  if (req.operation !== 'read' && req.operation !== 'save') return { ok: false, error: 'bad_request' };
  const sheet = cleaning04Sheet_();
  return cleaning04WithLock_(() => {
    const blocks = cleaning04Blocks_(sheet);
    const currentYear = cleaning04CurrentYear_(sheet);
    const year = req.operation === 'read' && req.year == null
      ? (blocks.has(currentYear) ? currentYear : Math.max(...blocks.keys()))
      : req.year;
    const data = cleaning04Read_(sheet, blocks, year);
    if (!data.ok || req.operation === 'read') return data;
    return cleaning04Save_(sheet, blocks.get(year), data, req);
  });
}

function cleaning04Save_(sheet, row, data, req) {
  const changes = req.days;
  if (!Array.isArray(changes) || changes.length > 48) return { ok: false, error: 'bad_request' };
  const seen = new Set();
  for (const change of changes) {
    if (!change || !Number.isInteger(change.line) || change.line < 0 || change.line > 3 ||
        !Number.isInteger(change.month) || change.month < 0 || change.month > 11) {
      return { ok: false, error: 'bad_request' };
    }
    const key = change.line * 12 + change.month;
    const max = new Date(Date.UTC(data.year, change.month + 1, 0)).getUTCDate();
    const blankFact = change.day === '' && change.line % 2 === 1;
    const validDay = Number.isInteger(change.day) && change.day >= 1 && change.day <= max;
    if (seen.has(key) || (!blankFact && !validDay)) {
      return { ok: false, error: 'bad_day' };
    }
    seen.add(key);
    const current = data.days[change.line][change.month];
    if (current !== change.previous && current !== String(change.day)) {
      return { ok: false, error: 'conflict' };
    }
  }
  if (req.responsible !== undefined) {
    if (!CLEANING04.responsible.includes(req.responsible)) return { ok: false, error: 'bad_responsible' };
    if (data.responsible !== req.previousResponsible && data.responsible !== req.responsible) {
      return { ok: false, error: 'conflict' };
    }
  }
  changes.forEach(({ line, month, day }) => {
    sheet.getRange(row + 2 + line, month + 3).setNumberFormat('0').setValue(day);
    data.days[line][month] = String(day);
  });
  if (req.responsible !== undefined) {
    cleaning04WriteResponsible_(sheet, row, req.responsible);
    data.responsible = req.responsible;
  }
  return data;
}
