window.hismarFormQuestions = (() => {
  let nextControlId = 0;

  function question() {
    const card = document.createElement('div');
    card.className = 'entry-question';
    return card;
  }

  function title(tag, text, required) {
    const label = document.createElement(tag);
    label.className = 'entry-label';
    label.textContent = text;
    if (required) {
      const star = document.createElement('span');
      star.className = 'entry-required';
      star.setAttribute('aria-hidden', 'true');
      star.textContent = '*';
      label.append(star);
    }
    return label;
  }

  function control(label, required, input, ...details) {
    const card = question();
    const heading = title('label', label, required);
    input.id ||= 'entry-control-' + ++nextControlId;
    input.classList.add('entry-control');
    heading.htmlFor = input.id;
    card.append(heading, input, ...details);
    return card;
  }

  function radios({label, required, name, options, selected, onChange, searchable=false}) {
    if (searchable) return searchableRadios({label, required, name, options, selected, onChange});
    const card = question();
    const group = document.createElement('fieldset');
    group.className = 'entry-group';
    group.append(title('legend', label, required));
    for (const option of options) {
      const row = document.createElement('label');
      row.className = 'entry-option';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = name;
      input.required = required;
      input.value = option;
      input.checked = option === selected;
      if (onChange) input.addEventListener('change', () => onChange(input.value));
      row.append(input, option);
      group.append(row);
    }
    card.append(group);
    return card;
  }

  function searchableRadios({label, required, name, options, selected, onChange}) {
    const pageSize = 6;
    let limit = pageSize;
    const card = question();
    const group = document.createElement('fieldset');
    group.className = 'entry-group';
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'entry-control entry-choice-search';
    search.placeholder = 'Поиск по вариантам';
    search.setAttribute('aria-label', 'Поиск: ' + label);
    search.autocomplete = 'off';
    search.addEventListener('keydown', event => {
      if (event.key === 'Enter') event.preventDefault();
    });
    const list = document.createElement('div');
    list.className = 'entry-choice-list';
    const count = document.createElement('div');
    count.className = 'entry-choice-count';
    count.setAttribute('role', 'status');
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'entry-choice-more';
    more.textContent = 'Показать ещё';
    const normalize = value => String(value).toLocaleLowerCase('ru').replace(/ё/g, 'е').trim();
    const entries = options.map(option => {
      const row = document.createElement('label');
      row.className = 'entry-option';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = name;
      input.value = option;
      input.defaultChecked = input.checked = option === selected;
      row.append(input, option);
      list.append(row);
      input.addEventListener('change', () => {
        updateOther();
        render();
        if (onChange) onChange(input.value);
      });
      return {row, input, normalized:normalize(option)};
    });
    const other = document.createElement('div');
    other.className = 'entry-choice-other';
    const otherRow = document.createElement('label');
    otherRow.className = 'entry-option';
    const otherRadio = document.createElement('input');
    otherRadio.type = 'radio';
    otherRadio.name = name;
    otherRadio.value = '';
    otherRadio.required = required;
    otherRow.append(otherRadio, options.some(option => normalize(option) === 'другое') ?
      'Другое — ввести свой ответ' : 'Другое');
    const custom = document.createElement('input');
    custom.type = 'text';
    custom.className = 'entry-control entry-choice-custom';
    custom.name = name + ':other';
    custom.placeholder = 'Введите свой ответ';
    custom.setAttribute('aria-label', 'Свой ответ: ' + label);
    custom.maxLength = 2000;
    custom.addEventListener('input', validateCustom);
    otherRadio.addEventListener('change', () => {
      updateOther();
      render();
      if (otherRadio.checked) custom.focus();
      if (onChange) onChange(otherRadio.value);
    });
    other.append(otherRow, custom);

    function validateCustom() {
      custom.setCustomValidity(otherRadio.checked && !custom.value.trim() ? 'Введите свой ответ.' : '');
    }
    function updateOther() {
      custom.hidden = custom.disabled = !otherRadio.checked;
      custom.required = otherRadio.checked;
      validateCustom();
    }
    function render() {
      const terms = normalize(search.value).split(/\s+/).filter(Boolean);
      const matching = entries.filter(entry => terms.every(term => entry.normalized.includes(term)));
      const shown = new Set(matching.slice(0, limit));
      for (const entry of entries) entry.row.hidden = !shown.has(entry) && !entry.input.checked;
      list.hidden = !entries.some(entry => !entry.row.hidden);
      count.textContent = matching.length ?
        'Показано ' + Math.min(limit, matching.length) + ' из ' + matching.length +
          (terms.length ? ' найденных' : '') :
        'Ничего не найдено. Можно ввести свой ответ.';
      more.hidden = matching.length <= limit;
    }
    search.addEventListener('input', () => { limit = pageSize; render(); list.scrollTop = 0; });
    more.addEventListener('click', () => { limit += pageSize; render(); });
    if (options.length > 0) group.append(title('legend', label, required), search, list, count, more, other);
    else group.append(title('legend', label, required), other);
    card.append(group);
    card.resetChoice = () => {
      search.value = '';
      limit = pageSize;
      entries.forEach(entry => { entry.input.checked = entry.input.defaultChecked; });
      otherRadio.checked = false;
      custom.value = '';
      list.scrollTop = 0;
      updateOther();
      render();
    };
    updateOther();
    render();
    return card;
  }

  return {control, radios};
})();
