const dateLabel = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
const colors = ['#345981', '#8e6341'];

function dayKey(date) {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function groupDays(measurements, days) {
  const dates = Array.from({ length: days }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - days + 1 + index);
    return { date, totals: [0, 0], n: [0, 0] };
  });
  const byDay = new Map(dates.map(item => [dayKey(item.date), item]));
  for (const reading of measurements) {
    const item = byDay.get(dayKey(new Date(reading.measuredAt)));
    if (!item) continue;
    for (const [index, value] of [reading.value, reading.secondary].entries()) {
      if (typeof value !== 'number') continue;
      item.totals[index] += value;
      item.n[index]++;
    }
  }
  return dates.map(item => ({
    date: item.date,
    values: item.totals.map((total, index) => item.n[index] ? total / item.n[index] : null)
  }));
}

function drawLine(ctx, points) {
  ctx.moveTo(points[0].x, points[0].y);
  for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
}

function chartScale(values) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max((max - min) * 1.3, Math.abs(max) * 0.06, 0.4) / 4;
  const power = 10 ** Math.floor(Math.log10(span));
  const step = ([1, 2, 2.5, 5, 10].find(candidate => candidate * power >= span) ?? 10) * power;
  const bottom = Math.floor((min - span / 2) / step) * step;
  const top = Math.ceil((max + span / 2) / step) * step;
  const digits = step < 1 ? 2 : 1;
  return { bottom, top, step, digits };
}

export function drawChart(canvas, tooltip, readings, days, unit) {
  const data = groupDays(readings, days);
  const values = data.flatMap(item => item.values).filter(value => value !== null);
  const scale = chartScale(values);
  const ctx = canvas.getContext('2d');
  let geometry;
  let activeIndex = null;

  function paint() {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const density = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = width * density;
    canvas.height = height * density;
    ctx.setTransform(density, 0, 0, density, 0, 0);
    ctx.font = '12px system-ui, sans-serif';

    const labels = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: scale.digits });
    const left = Math.max(34, 12 + ctx.measureText(labels.format(scale.top)).width);
    const right = width - 18;
    const top = 12;
    const bottom = height - 31;
    const x = index => left + index / (data.length - 1) * (right - left);
    const y = value => bottom - (value - scale.bottom) / (scale.top - scale.bottom) * (bottom - top);
    geometry = { x, left, right, width };

    ctx.fillStyle = '#5c6773';
    ctx.strokeStyle = '#e7eaed';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    for (let tick = scale.bottom; tick <= scale.top + scale.step * 0.001; tick += scale.step) {
      ctx.fillText(labels.format(tick), left - 11, y(tick));
      ctx.beginPath();
      ctx.moveTo(left, y(tick));
      ctx.lineTo(right, y(tick));
      ctx.stroke();
    }

    ctx.fillStyle = '#5c6773';
    const labelCount = Math.min(data.length, width < 480 ? 4 : 7);
    for (let label = 0; label < labelCount; label++) {
      const index = Math.round(label * (data.length - 1) / (labelCount - 1));
      ctx.textAlign = label === 0 ? 'left' : label === labelCount - 1 ? 'right' : 'center';
      ctx.fillText(dateLabel.format(data[index].date).replace('.', ''), x(index), height - 12);
    }

    colors.forEach((color, series) => {
      const points = data.flatMap((item, index) => item.values[series] === null ? [] :
        [{ x: x(index), y: y(item.values[series]), index }]);
      if (!points.length) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      drawLine(ctx, points);
      ctx.stroke();
      for (const point of points) {
        ctx.beginPath();
        ctx.arc(point.x, point.y, point.index === activeIndex ? 5 : 3.3, 0, 2 * Math.PI);
        ctx.fillStyle = '#fff';
        ctx.fill();
        ctx.stroke();
      }
    });
  }

  function pointer(event) {
    if (!geometry) return;
    const mouse = event.clientX - canvas.getBoundingClientRect().left;
    const available = data.map((item, index) => item.values[0] === null ? null : index).filter(index => index !== null);
    activeIndex = available.reduce((nearest, index) =>
      Math.abs(mouse - geometry.x(index)) < Math.abs(mouse - geometry.x(nearest)) ? index : nearest);
    const { date, values: point } = data[activeIndex];
    const formatted = point.filter(value => value !== null).map(value => number.format(value)).join(' / ');
    tooltip.textContent = `${dateLabel.format(date)} · ${formatted} ${unit}`;
    tooltip.hidden = false;
    const width = tooltip.offsetWidth;
    const position = Math.max(0, Math.min(geometry.width - width, geometry.x(activeIndex) - width / 2));
    tooltip.style.transform = `translateX(${position}px)`;
    paint();
  }

  function clearPointer() {
    activeIndex = null;
    tooltip.hidden = true;
    paint();
  }

  const observer = new ResizeObserver(paint);
  observer.observe(canvas);
  canvas.addEventListener('pointermove', pointer);
  canvas.addEventListener('pointerleave', clearPointer);
  return () => {
    observer.disconnect();
    canvas.removeEventListener('pointermove', pointer);
    canvas.removeEventListener('pointerleave', clearPointer);
  };
}
