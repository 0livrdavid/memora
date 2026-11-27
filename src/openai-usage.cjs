const fs = require('node:fs');
const { dayDate, localDay } = require('./history-calendar.mjs');
const { privateJSON } = require('./recordings.cjs');

// Standard USD rates, checked 2026-11-26 against the OpenAI model pages.
const audioRates = {
  'gpt-transcribe': 0.0045,
  'gpt-live-transcribe': 0.017,
};
const textRates = {
  'gpt-6-luna': { input: 0.10, cached: 0.01, output: 0.50 },
  'gpt-6.1-terra': { input: 1, cached: 0.05, output: 5 },
  'gpt-6.2-sol': { input: 2, cached: 0.10, output: 10 },
  'gpt-6.2-astra': { input: 8, cached: 0.40, output: 40 },
};
const daysShown = 30;
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const amount = value => Number.isFinite(value) && value >= 0 ? value : null;
const emptyDay = () => ({
  requests: 0, inputTokens: 0, outputTokens: 0, tokenReports: 0,
  audioMs: 0, costUsd: 0, unpriced: 0,
});

function measure({ model, usage, audioMs }) {
  const input = count(usage?.input_tokens);
  const output = count(usage?.output_tokens);
  const tokenReport = input !== null && output !== null;

  if (Object.hasOwn(audioRates, model)) {
    const seconds = usage?.type === 'duration' ? amount(usage.seconds) : null;
    const billedMs = seconds === null ? null : seconds * 1000;
    const durationMs = amount(audioMs) ?? billedMs;
    const pricedMs = billedMs ?? durationMs;
    return {
      input, output, tokenReport, audioMs: durationMs ?? 0,
      costUsd: pricedMs === null ? null : pricedMs / 60000 * audioRates[model],
    };
  }

  const rates = Object.hasOwn(textRates, model) ? textRates[model] : null;
  let costUsd = null;
  if (rates && tokenReport) {
    const details = usage.input_tokens_details;
    const cached = Math.min(input, count(details?.cached_tokens) ?? 0);
    const lifetimes = details?.cache_write_tokens_details;
    const longWrites = count(lifetimes?.ttl_12h_tokens) ?? 0;
    const shortWrites = count(lifetimes?.ttl_30m_tokens) ?? 0;
    const writes = Math.min(input - cached, count(details?.cache_write_tokens) ?? shortWrites + longWrites);
    const extended = Math.min(writes, longWrites);
    const ordinary = input - cached - writes;
    const inputCost = (ordinary + (writes - extended) * 1.25 + extended * 2.5) * rates.input + cached * rates.cached;
    const long = input > 272000;
    costUsd = (inputCost * (long ? 2 : 1) + output * rates.output * (long ? 1.5 : 1)) / 1000000;
  }
  return { input, output, tokenReport, audioMs: 0, costUsd };
}

class OpenAIUsage {
  constructor(file, { now = () => new Date() } = {}) {
    this.file = file;
    this.now = now;
    this.days = new Map();
    this.unavailable = false;
    this.unsaved = false;
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.size > 1024 * 1024) throw Error('Invalid usage file');
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (data.version !== 1 || !data.days || Array.isArray(data.days) || typeof data.days !== 'object') throw Error('Invalid usage data');
      for (const [date, row] of Object.entries(data.days)) {
        if (!dayDate(date) || !row || Object.keys(emptyDay()).some(key => amount(row[key]) === null)) throw Error('Invalid usage day');
        this.days.set(date, Object.fromEntries(Object.keys(emptyDay()).map(key => [key, row[key]])));
      }
    } catch (error) {
      this.unavailable = error.code !== 'ENOENT';
      this.days.clear();
    }
  }

  add(entry) {
    if (this.unavailable) return;
    const day = localDay(this.now());
    const event = measure(entry);
    const row = this.days.get(day) ?? emptyDay();
    row.requests++;
    if (event.tokenReport) {
      row.inputTokens += event.input;
      row.outputTokens += event.output;
      row.tokenReports++;
    }
    row.audioMs += event.audioMs;
    row.costUsd += event.costUsd ?? 0;
    row.unpriced += Number(event.costUsd === null);
    this.days.set(day, row);
    try {
      privateJSON(this.file, { version: 1, days: Object.fromEntries(this.days) });
      this.unsaved = false;
    } catch {
      this.unsaved = true;
    }
  }

  snapshot() {
    const today = this.now();
    const days = Array.from({ length: daysShown }, (_, index) => {
      const date = new Date(today);
      date.setDate(date.getDate() - (daysShown - index - 1));
      const day = localDay(date);
      return { day, ...(this.days.get(day) ?? emptyDay()) };
    });
    return { days, unavailable: this.unavailable, unsaved: this.unsaved };
  }
}

module.exports = { OpenAIUsage };
