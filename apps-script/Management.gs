const MANAGEMENT_STATUSES = ['Активен', 'Не активен'];

function manageUsers_(req) {
  if (req.operation === 'list') {
    const actor = checkToken_(req.token, true);
    if (!actor.ok) return actor;
    if (actor.type !== CFG.ADMIN_POSITION) return { ok: false, error: 'forbidden' };

    const data = managementReadUsers_(getSheet_());
    const journalMatrix = managementReadMatrix_('journals');
    const blockMatrix = managementReadMatrix_('blocks');
    return {
      ok: true,
      users: data.users,
      positions: journalMatrix.positions,
      statuses: MANAGEMENT_STATUSES,
      journals: journalMatrix.items,
      blocks: blockMatrix.items
    };
  }

  if (!['create', 'setStatus', 'generatePin', 'setPermission', 'addJournal', 'addBlock', 'addPosition'].includes(req.operation)) {
    return { ok: false, error: 'bad_request' };
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { ok: false, error: 'busy' };
  try {
    const actor = checkToken_(req.token, true);
    if (!actor.ok) return actor;
    if (actor.type !== CFG.ADMIN_POSITION) return { ok: false, error: 'forbidden' };

    const sheet = getSheet_();
    let result;
    if (req.operation === 'create') {
      result = managementCreateUser_(sheet, managementReadUsers_(sheet), req);
    } else if (req.operation === 'setStatus' || req.operation === 'generatePin') {
      result = managementChangeUser_(sheet, managementReadUsers_(sheet), req);
    } else if (req.operation === 'setPermission') {
      result = managementUpdatePermission_(req);
    } else if (req.operation === 'addJournal') {
      result = managementAddMatrixItem_('journals', req.name);
    } else if (req.operation === 'addBlock') {
      result = managementAddMatrixItem_('blocks', req.name);
    } else {
      result = managementAddPosition_(req.name);
    }
    if (result.ok) {
      SpreadsheetApp.flush();
      if (req.operation !== 'setPermission') managementFlushUsers_();
    }
    return result;
  } finally {
    lock.releaseLock();
  }
}

const MANAGEMENT_BLOCK_SHEET_ID = 222016322;
const MANAGEMENT_MAX_POSITION_COLUMN = 26; // До Z включительно: этот диапазон используется выпадающими списками и проверкой ролей.

function managementMatrixSheet_(kind) {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (kind === 'journals') return spreadsheet.getSheetByName(CFG.ACCESS_SHEET);
  if (kind === 'blocks') return spreadsheet.getSheetById(MANAGEMENT_BLOCK_SHEET_ID);
  throw new Error('Неизвестная матрица доступов');
}

function managementReadMatrix_(kind) {
  const sheet = managementMatrixSheet_(kind);
  if (!sheet) throw new Error('Лист матрицы доступов не найден');
  const values = sheet.getDataRange().getValues();
  const headers = (values.shift() || []).map(value => String(value || '').trim());
  const positions = headers.slice(1).map(value => value.trim()).filter(Boolean);
  const items = values.flatMap(row => {
    const name = String(row[0] || '').trim();
    return name ? [{ name, access: positions.map((_, index) => row[index + 1] === true) }] : [];
  });
  return { positions, items };
}

function managementAddMatrixItem_(kind, rawName) {
  const name = String(rawName || '').trim().replace(/\\s+/g, ' ');
  if (!name || name.length > 150) return { ok: false, error: 'invalid_item' };

  const sheet = managementMatrixSheet_(kind);
  if (!sheet) return { ok: false, error: 'matrix_not_found' };
  const values = sheet.getDataRange().getValues();
  const headers = (values[0] || []).map(value => String(value || '').trim());
  const duplicate = values.slice(1).some(row =>
    normalize_(String(row[0] || '').trim()) === normalize_(name)
  );
  if (duplicate) return { ok: false, error: 'duplicate_item' };

  const width = headers.length;
  if (width < 2) return { ok: false, error: 'positions_not_configured' };
  let lastDataRow = 1;
  for (let index = values.length - 1; index >= 1; index--) {
    if (String(values[index][0] || '').trim()) {
      lastDataRow = index + 1;
      break;
    }
  }
  const targetRow = lastDataRow + 1;
  if (targetRow > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), targetRow - sheet.getMaxRows());

  const templateRow = Math.max(2, lastDataRow);
  if (templateRow <= sheet.getMaxRows()) {
    const template = sheet.getRange(templateRow, 1, 1, width);
    const target = sheet.getRange(targetRow, 1, 1, width);
    template.copyTo(target, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
    template.copyTo(target, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
  }
  sheet.getRange(targetRow, 1, 1, width).setValues([[name, ...Array(width - 1).fill(false)]]);
  return { ok: true, name };
}

function managementUpdatePermission_(req) {
  if (!['journals', 'blocks'].includes(req.matrix) || typeof req.allowed !== 'boolean') {
    return { ok: false, error: 'bad_request' };
  }
  const itemName = String(req.item || '').trim();
  const position = String(req.position || '').trim();
  if (!itemName || !position) return { ok: false, error: 'bad_request' };

  const sheet = managementMatrixSheet_(req.matrix);
  if (!sheet) return { ok: false, error: 'matrix_not_found' };
  const values = sheet.getDataRange().getValues();
  const headers = (values[0] || []).map(value => String(value || '').trim());
  const columns = headers.map((value, index) => value === position ? index : -1).filter(index => index > 0);
  const rows = values.map((row, index) =>
    String(row[0] || '').trim() === itemName ? index + 1 : -1
  ).filter(index => index > 1);
  if (columns.length !== 1) return { ok: false, error: 'position_not_found' };
  if (rows.length !== 1) return { ok: false, error: rows.length ? 'duplicate_item' : 'item_not_found' };

  sheet.getRange(rows[0], columns[0] + 1).setValue(req.allowed);
  return { ok: true };
}

function managementLastHeaderColumn_(sheet) {
  const headers = sheet.getRange(1, 1, 1, sheet.getMaxColumns()).getDisplayValues()[0];
  for (let index = headers.length - 1; index >= 0; index--) {
    if (String(headers[index] || '').trim()) return index + 1;
  }
  return 1;
}

function managementAddPosition_(rawName) {
  const name = String(rawName || '').trim().replace(/\\s+/g, ' ');
  if (!name || name.length > 100) return { ok: false, error: 'invalid_position_name' };

  const journalSheet = managementMatrixSheet_('journals');
  const blockSheet = managementMatrixSheet_('blocks');
  if (!journalSheet || !blockSheet) return { ok: false, error: 'matrix_not_found' };

  const journalLastColumn = managementLastHeaderColumn_(journalSheet);
  const blockLastColumn = managementLastHeaderColumn_(blockSheet);
  const journalHeaders = journalSheet.getRange(1, 1, 1, journalLastColumn).getDisplayValues()[0].map(value => String(value).trim());
  const blockHeaders = blockSheet.getRange(1, 1, 1, blockLastColumn).getDisplayValues()[0].map(value => String(value).trim());
  if (journalLastColumn !== blockLastColumn ||
      JSON.stringify(journalHeaders) !== JSON.stringify(blockHeaders)) {
    return { ok: false, error: 'position_schema_mismatch' };
  }
  if (journalHeaders.slice(1).some(value => normalize_(value) === normalize_(name))) {
    return { ok: false, error: 'duplicate_position' };
  }

  const newColumn = journalLastColumn + 1;
  if (newColumn > MANAGEMENT_MAX_POSITION_COLUMN) {
    return { ok: false, error: 'too_many_positions' };
  }

  managementAppendPositionColumn_(journalSheet, newColumn, name);
  managementAppendPositionColumn_(blockSheet, newColumn, name);
  managementUpdatePositionValidation_(journalSheet, newColumn);
  return { ok: true, name };
}

function managementAppendPositionColumn_(sheet, column, name) {
  if (column > sheet.getMaxColumns()) sheet.insertColumnsAfter(sheet.getMaxColumns(), column - sheet.getMaxColumns());
  const sourceColumn = column - 1;
  const source = sheet.getRange(1, sourceColumn, sheet.getMaxRows(), 1);
  const target = sheet.getRange(1, column, sheet.getMaxRows(), 1);
  source.copyTo(target, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  source.copyTo(target, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
  target.getCell(1, 1).setValue(name);

  const lastRow = Math.max(1, sheet.getLastRow());
  if (lastRow > 1) {
    sheet.getRange(2, column, lastRow - 1, 1)
      .setValues(Array.from({ length: lastRow - 1 }, () => [false]));
  }
}

function managementUpdatePositionValidation_(roleSheet, lastRoleColumn) {
  const userSheet = getSheet_();
  const userHeaders = userSheet.getRange(1, 1, 1, userSheet.getLastColumn()).getDisplayValues()[0]
    .map(value => String(value || '').trim());
  const positionColumn = userHeaders.indexOf(CFG.COL.position) + 1;
  if (!positionColumn) throw new Error('Не найден столбец должности в листе пользователей');

  const positionRange = roleSheet.getRange(1, 2, 1, lastRoleColumn - 1);
  const validation = SpreadsheetApp.newDataValidation()
    .requireValueInRange(positionRange, true)
    .setAllowInvalid(false)
    .build();
  if (userSheet.getMaxRows() > 1) {
    userSheet.getRange(2, positionColumn, userSheet.getMaxRows() - 1, 1).setDataValidation(validation);
  }
}

function managementReadUsers_(sheet) {
  const values = sheet.getDataRange().getValues();
  const headers = values.shift().map(value => String(value).trim());
  const columns = {};
  Object.entries({ id: '№', ...CFG.COL }).forEach(([key, title]) => {
    columns[key] = headers.indexOf(title);
    if (columns[key] < 0) throw new Error('Нет столбца «' + title + '»');
  });

  const users = [];
  values.forEach((row, index) => {
    const name = String(row[columns.name]).trim();
    if (name) {
      users.push({
        row: index + 2,
        id: String(row[columns.id]).trim(),
        name,
        pin: String(row[columns.pin]).trim(),
        position: String(row[columns.position]).trim(),
        status: String(row[columns.status]).trim()
      });
    }
  });
  return { users, values, columns, width: headers.length };
}

function managementPositions_() {
  const sheet = managementMatrixSheet_('journals');
  const lastColumn = managementLastHeaderColumn_(sheet);
  if (lastColumn < 2) return [];
  return [...new Set(sheet.getRange(1, 2, 1, lastColumn - 1).getDisplayValues()[0]
    .map(value => String(value || '').trim()).filter(Boolean))];
}

function managementCreateUser_(sheet, data, req) {
  const { users, values, columns, width } = data;
  const name = String(req.name || '').trim().replace(/\s+/g, ' ');
  if (name.length > 150 || !/^[\p{L}]/u.test(name)) {
    return { ok: false, error: 'invalid_name' };
  }
  if (users.some(user => normalize_(user.name) === normalize_(name))) {
    return { ok: false, error: 'duplicate_name' };
  }
  if (!managementPositions_().includes(req.position)) {
    return { ok: false, error: 'invalid_position' };
  }
  if (!MANAGEMENT_STATUSES.includes(req.status)) return { ok: false, error: 'invalid_status' };

  const pin = managementNewPin_(values, columns.pin);
  if (!pin) return { ok: false, error: 'pin_exhausted' };
  const id = 1 + values.reduce((max, row) => {
    const number = Number(row[columns.id]);
    return Number.isSafeInteger(number) ? Math.max(max, number) : max;
  }, 0);
  const row = values.length + 2;
  if (row > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), 1);

  const range = sheet.getRange(row, 1, 1, width);
  const template = sheet.getRange(2, 1, 1, width);
  template.copyTo(range, SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
  // Копирование правила сохраняет вид и цвета выпадающего списка из шаблона.
  template.copyTo(range, SpreadsheetApp.CopyPasteType.PASTE_DATA_VALIDATION, false);
  const entry = Array(width).fill('');
  entry[columns.id] = id;
  entry[columns.name] = name;
  entry[columns.pin] = Number(pin);
  entry[columns.position] = req.position;
  entry[columns.status] = req.status;
  entry[columns.gen] = false;
  range.setValues([entry]);
  return { ok: true, user: { row, id: String(id), name, pin, position: req.position, status: req.status } };
}

function managementChangeUser_(sheet, data, req) {
  const { users, values, columns } = data;
  const matches = users.filter(user => user.id === req.id && user.name === req.name);
  if (matches.length !== 1) return { ok: false, error: 'user_changed' };
  const user = matches[0];

  if (req.operation === 'setStatus') {
    if (!MANAGEMENT_STATUSES.includes(req.status)) return { ok: false, error: 'invalid_status' };
    if (req.status !== user.status) {
      sheet.getRange(user.row, columns.status + 1).setValue(req.status);
      user.status = req.status;
    }
  } else {
    if (req.currentPin !== user.pin) return { ok: false, error: 'user_changed' };
    const pin = managementNewPin_(values, columns.pin);
    if (!pin) return { ok: false, error: 'pin_exhausted' };
    sheet.getRange(user.row, columns.pin + 1).setValue(Number(pin));
    user.pin = pin;
  }

  return { ok: true, user };
}

function managementNewPin_(values, pinColumn) {
  const used = new Set(values.map(row => Number(row[pinColumn])));
  const available = [];
  for (let pin = 1000; pin <= 9999; pin++) {
    if (!used.has(pin)) available.push(pin);
  }
  if (!available.length) return '';
  const random = parseInt(Utilities.getUuid().slice(0, 8), 16);
  return String(available[random % available.length]);
}

function managementFlushUsers_() {
  SpreadsheetApp.flush();
  CacheService.getScriptCache().removeAll(['users_all', 'active_names']);
}

function managementSheetPin_(event) {
  if (!event || !event.range || event.value !== 'TRUE') return;
  const cell = event.range;
  const sheet = cell.getSheet();
  if (cell.getRow() < 2 || sheet.getName() !== CFG.SHEET_NAME) return;
  const header = sheet.getRange(1, cell.getColumn()).getDisplayValue();
  if (header.trim() !== CFG.COL.gen) return;

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    cell.setValue(false);
    event.source.toast('Таблица сейчас обновляется. Повторите генерацию.');
    return;
  }

  try {
    const { values, columns } = managementReadUsers_(sheet);
    const pin = managementNewPin_(values, columns.pin);
    if (pin) {
      sheet.getRange(cell.getRow(), columns.pin + 1).setValue(Number(pin));
    } else {
      event.source.toast('Свободные четырёхзначные PIN-коды закончились.');
    }
    cell.setValue(false);
    managementFlushUsers_();
  } finally {
    lock.releaseLock();
  }
}

function managementTestResults_(token) {
  const actor = checkToken_(token, true);
  if (!actor.ok) return actor;
  const positions = String(actor.position || actor.type || '').split(',').map(normalize_);
  if (!positions.includes(normalize_(CFG.ADMIN_POSITION)) && !positions.includes('сотрудник окк')) {
    return { ok: false, error: 'forbidden' };
  }

  const sheet = managementTestSheet_();
  const timezone = sheet.getParent().getSpreadsheetTimeZone();
  const records = managementTestRows_(sheet).reverse();
  const canReset = actor.type === CFG.ADMIN_POSITION;
  const groups = new Map();
  const timestamps = [];

  const rows = records.map(record => {
    const { date, name, score, grade, attempt } = record;
    const key = normalize_(name);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
    timestamps.push(managementTestTimestamp_(date, timezone));

    const displayDate = date instanceof Date
      ? Utilities.formatDate(date, timezone, 'dd.MM.yyyy HH:mm:ss')
      : String(date);
    return [displayDate, name, score, grade, attempt];
  });

  const employees = [...groups].map(([key, matches]) => ({
    key,
    name: matches[0].name,
    attempts: matches.length,
    ...(canReset ? { revision: managementTestRevision_(matches) } : {})
  }));

  return {
    ok: true,
    headers: ['Дата и время', 'ФИО сотрудника', 'Баллы', 'Оценка', 'Количество попыток'],
    rows,
    timestamps,
    employees,
    canReset,
    total: rows.length
  };
}

function managementResetTestResults_(req) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { ok: false, error: 'busy' };
  try {
    const actor = checkToken_(req.token, true);
    if (!actor.ok) return actor;
    if (actor.type !== CFG.ADMIN_POSITION) return { ok: false, error: 'forbidden' };

    const key = normalize_(req.name);
    if (!key || typeof req.revision !== 'string' || !req.revision) {
      return { ok: false, error: 'bad_request' };
    }
    const sheet = managementTestSheet_();
    const records = managementTestRows_(sheet)
      .filter(record => normalize_(record.name) === key).reverse();
    if (!records.length || managementTestRevision_(records) !== req.revision) {
      return { ok: false, error: 'results_changed' };
    }

    // Сначала убираем сохранённые сессии, чтобы после удаления строк не вернуть устаревший результат.
    const props = PropertiesService.getScriptProperties();
    const active = testReadUserState_(props, key);
    if (active.activeSessionId) props.deleteProperty(testSessionKey_(active.activeSessionId, key));
    props.deleteProperty(testUserStateKey_(key));
    for (const [property, raw] of Object.entries(props.getProperties())) {
      if (!property.startsWith('TEST_SESSION_')) continue;
      let session;
      try { session = JSON.parse(raw); }
      catch (error) { continue; }
      if (session && normalize_(session.user) === key) props.deleteProperty(property);
    }

    for (const record of records) sheet.deleteRow(record.sheetRow);
    SpreadsheetApp.flush();
    return { ok: true, removed: records.length };
  } finally {
    lock.releaseLock();
  }
}

function managementTestSheet_() {
  const sheet = SpreadsheetApp.openById(TEST_CFG.SPREADSHEET_ID).getSheetById(377642348);
  if (!sheet) throw new Error('Лист результатов тестирования не найден');
  return sheet;
}

function managementTestRows_(sheet) {
  const count = sheet.getLastRow() - 1;
  if (count < 1) return [];

  return sheet.getRange(2, 1, count, 8).getValues().flatMap((row, index) => {
    const [date, name, score, grade, , , , attempt] = row;
    const employee = String(name).trim();
    return employee ? [{ date, name: employee, score, grade, attempt, sheetRow: index + 2 }] : [];
  });
}

function managementTestTimestamp_(date, timezone) {
  if (date instanceof Date) return date.getTime();
  const text = String(date).trim();
  if (/^\d{1,2}\.\d{1,2}\.\d{4}(?: \d{1,2}:\d{2}(?::\d{2})?)?$/.test(text)) {
    const format = text.includes(':') ? (text.split(':').length === 3 ? 'd.M.yyyy H:mm:ss' : 'd.M.yyyy H:mm') : 'd.M.yyyy';
    try { return Utilities.parseDate(text, timezone, format).getTime(); }
    catch (error) { return null; }
  }
  const timestamp = /^\d{4}-\d{2}-\d{2}/.test(text) ? Date.parse(text) : NaN;
  return Number.isFinite(timestamp) ? timestamp : null;
}

function managementTestRevision_(records) {
  return hashKey_(JSON.stringify(records.map(({ date, name, score, grade, attempt }) =>
    [date, name, score, grade, attempt]
  )));
}
