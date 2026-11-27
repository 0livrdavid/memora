import { dayDate } from './history-calendar.mjs';

const integer = new Intl.NumberFormat('pt-BR');
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'USD' });
const shortDate = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short' });
const number = value => integer.format(value);
const dayLabel = value => shortDate.format(dayDate(value)).replace(' de ', ' ').replace('.', '');
const currency = value => value > 0 && value < 0.01 ? '< US$ 0,01' : money.format(value);

function audioTime(ms) {
  const seconds = Math.floor(ms / 1000);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  if (hours) return hours+' h '+minutes+' min';
  if (minutes) return minutes+' min '+seconds%60+' s';
  return ms > 0 && seconds === 0 ? '< 1 s' : seconds+' s';
}

function svgNode(name, attributes) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  return node;
}

function renderChart($, days, showTokens) {
  const chart = $('openai-usage-chart');
  chart.dataset.days = days.length;
  const title = showTokens ? 'Tokens por dia' : 'Áudio por dia';
  $('openai-usage-title').textContent = title;
  $('openai-usage-caption').textContent = title;
  $('openai-usage-column').textContent = showTokens ? 'Entrada' : 'Duração';
  $('openai-usage-output-column').hidden = !showTokens;
  $('openai-usage-legend').hidden = !showTokens;
  const width = 600, height = 144, slot = width / days.length;
  const peak = Math.max(4, ...days.map(day => showTokens ? day.inputTokens + day.outputTokens : day.audioMs / 1000));
  const magnitude = 10**Math.floor(Math.log10(peak / 4));
  const step = Math.ceil(peak / (4 * magnitude)) * magnitude;
  const max = step * 4;
  const scale = [], grid = [], bars = [], labels = [], rows = [];
  for (let index = 0; index <= 4; index++) {
    const label = document.createElement('span');
    const value = max - index * step;
    label.textContent = showTokens || !value ? number(value) : audioTime(value * 1000);
    scale.push(label);
    const y = Math.min(height - 0.5, Math.max(0.5, index * height / 4));
    grid.push(svgNode('line', { x1: 0, x2: width, y1: y, y2: y, class: 'usage-grid-line' }));
  }
  for (const [index, day] of days.entries()) {
    const label = document.createElement('span');
    label.textContent = dayLabel(day.day);
    if (days.length > 7 && index % 7 !== 0 && index !== days.length - 1) label.className = 'usage-date-spacer';
    labels.push(label);

    const row = document.createElement('tr');
    const heading = document.createElement('th');
    heading.scope = 'row';
    heading.textContent = label.textContent;
    row.append(heading);
    const values = showTokens ? [day.inputTokens, day.outputTokens].map(value =>
      day.requests && !day.tokenReports ? '—' : number(value)) : [audioTime(day.audioMs)];
    for (const value of values) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    rows.push(row);

    const group = svgNode('g', {});
    const tooltip = svgNode('title', {});
    tooltip.textContent = label.textContent+' · '+(showTokens ? values[0]+' entrada · '+values[1]+' saída' : values[0]);
    group.append(tooltip);
    const rect = { x: slot * (index + 0.19), width: slot * 0.62 };
    const inputHeight = (showTokens ? day.inputTokens : day.audioMs / 1000) / max * height;
    group.append(svgNode('rect', { ...rect, y: height - inputHeight, height: inputHeight, class: 'usage-entry' }));
    if (showTokens) {
      const outputHeight = day.outputTokens / max * height;
      group.append(svgNode('rect', { ...rect, y: height - inputHeight - outputHeight, height: outputHeight, class: 'usage-exit' }));
    }
    bars.push(group);
  }
  $('openai-usage-scale').replaceChildren(...scale);
  $('openai-usage-bars').replaceChildren(...grid, ...bars);
  $('openai-usage-dates').replaceChildren(...labels);
  $('openai-usage-values').replaceChildren(...rows);
}

export function mountOpenAIUsage($) {
  const card = $('openai-usage'), period = $('openai-usage-period');
  let data;
  function render() {
    const count = Number(period.value);
    const days = data?.days.slice(-count) ?? [];
    const totals = { requests: 0, tokenReports: 0, inputTokens: 0, outputTokens: 0, audioMs: 0, costUsd: 0, unpriced: 0 };
    for (const day of days) for (const key of Object.keys(totals)) totals[key] += day[key];
    const hasData = totals.requests > 0;
    const hasCost = totals.requests > totals.unpriced;
    const summary = $('openai-usage-summary');
    summary.textContent = data?.unavailable ? 'Uso indisponível' : !hasData
      ? 'Sem uso registrado nos últimos '+count+' dias'
      : hasCost ? currency(totals.costUsd)+' nos últimos '+count+' dias' : 'Custo indisponível no período';
    if (!card.open) return;
    const tokens = key => data?.unavailable || hasData && !totals.tokenReports ? '—' : number(totals[key]);
    $('openai-usage-input').textContent = tokens('inputTokens');
    $('openai-usage-output').textContent = tokens('outputTokens');
    $('openai-usage-audio').textContent = data?.unavailable ? '—' : audioTime(totals.audioMs);
    $('openai-usage-cost').textContent = data?.unavailable || hasData && !hasCost ? '—' : currency(totals.costUsd);
    const showTokens = totals.tokenReports > 0;
    $('openai-usage-chart').hidden = !showTokens && !totals.audioMs;
    if (showTokens || totals.audioMs) renderChart($, days, showTokens);

    $('openai-usage-state').textContent = data?.unavailable ? 'Não foi possível ler o histórico de uso.'
      : !hasData ? 'O Memora registra o uso a partir desta atualização.'
      : !totals.tokenReports ? 'A API não informou tokens nesse período.' : '';
    const details = ['Uso registrado pelo Memora. O áudio é somado por canal.'];
    if (totals.tokenReports && totals.tokenReports < totals.requests) details.push('Algumas respostas não informaram tokens.');
    if (totals.unpriced && hasCost) details.push('Estimativa parcial.');
    if (data?.unsaved) details.push('Parte do uso ainda não foi gravada em disco.');
    $('openai-usage-note').textContent = details.join(' ');
  }
  card.addEventListener('toggle', render);
  period.addEventListener('change', render);
  return value => {data = value;render();};
}
