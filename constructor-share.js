(() => {
  const dialog = document.getElementById('constructor-share-dialog');
  const link = document.getElementById('constructor-share-link');
  const image = document.getElementById('constructor-share-image');
  const caption = document.getElementById('constructor-share-caption');
  const status = document.getElementById('constructor-share-status');
  const downloads = dialog.querySelectorAll('[data-qr-width]');
  let current;

  function wrapCaption(ctx, text, maxWidth) {
    const lines = [];
    let line = '';
    for (const word of text.split(/\s+/u)) {
      const combined = line ? line + ' ' + word : word;
      if (ctx.measureText(combined).width <= maxWidth) {
        line = combined;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const char of word) {
        if (line && ctx.measureText(line + char).width > maxWidth) {
          lines.push(line);
          line = '';
        }
        line += char;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  function drawQr(matrix, label, width) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const count = matrix.length;
    const border = Math.max(1, Math.round(width / 500));
    // Four white modules between the QR pattern and the border keep the code scannable.
    const pitch = (width - 2 * border) / (count + 8);
    const offset = border + 4 * pitch;
    const fontSize = Math.round(width * 0.045);
    const font = '700 ' + fontSize + 'px Arial, sans-serif';
    ctx.font = font;
    const lines = wrapCaption(ctx, label, width - 2 * Math.ceil(offset));
    const lineHeight = Math.ceil(fontSize * 1.22);
    const topText = width - border;
    canvas.width = width;
    canvas.height = topText + lines.length * lineHeight + Math.ceil(offset * 0.7);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#151515';
    ctx.lineWidth = border;
    ctx.strokeRect(border / 2, border / 2, canvas.width - border, canvas.height - border);
    const edge = index => Math.round(offset + index * pitch);
    ctx.fillStyle = '#000';
    matrix.forEach((row, y) => row.forEach((dark, x) => {
      if (dark) ctx.fillRect(edge(x), edge(y), edge(x+1) - edge(x), edge(y+1) - edge(y));
    }));
    ctx.fillStyle = '#202520';
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    lines.forEach((line, index) => ctx.fillText(line, width / 2, topText + (index + 0.5) * lineHeight));
    return canvas.toDataURL('image/png');
  }

  document.getElementById('constructor-share-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(link.value);
      status.textContent = 'Ссылка скопирована.';
    } catch {
      link.focus();
      link.select();
      status.textContent = 'Скопируй выделенную ссылку.';
    }
  });

  for (const button of downloads) {
    button.addEventListener('click', () => {
      const width = Number(button.dataset.qrWidth);
      if (!current) return;
      try {
        const file = document.createElement('a');
        file.href = drawQr(current.matrix, current.label, width);
        file.download = current.code + '_QR_' + width + '.png';
        document.body.append(file);
        file.click();
        file.remove();
      } catch {
        status.textContent = 'Не удалось подготовить PNG. Попробуй скачать ещё раз.';
      }
    });
  }

  window.hismarShareForm = ({url, code, title}) => {
    const name = title.trim();
    const label = name.startsWith(code) ? name : [code, name].filter(Boolean).join(' — ');
    link.value = url;
    caption.textContent = label;
    status.textContent = '';
    image.alt = 'QR-код формы ' + code;
    current = null;
    try {
      const matrix = window.hismarQrMatrix(url);
      image.src = drawQr(matrix, label, 500);
      current = {matrix, label, code};
    } catch {
      image.removeAttribute('src');
      status.textContent = 'Не удалось создать QR-код. Ссылку можно скопировать.';
    }
    image.hidden = !current;
    for (const button of downloads) button.disabled = !current;
    dialog.showModal();
  };
})();
