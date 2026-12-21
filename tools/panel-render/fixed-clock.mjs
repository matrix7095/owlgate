// Preloaded into the scenario run: every "now" is the same instant, so relative times and
// "today" totals in the fixtures render the same on every machine and every day.
const FIXED = Date.parse(process.env.OWLGATE_PANEL_NOW ?? "2026-03-10T06:30:00Z");
const RealDate = Date;
class FixedDate extends RealDate {
  constructor(...args) { if (args.length === 0) super(FIXED); else super(...args); }
  static now() { return FIXED; }
}
globalThis.Date = FixedDate;
export {};
