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

  function radios({label, required, name, options, selected, onChange}) {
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

  return {control, radios};
})();
