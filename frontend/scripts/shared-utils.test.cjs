const test = require('node:test');
const assert = require('node:assert/strict');
const { loadTypeScript } = require('./test-helpers.cjs');
const { isValidEmail, normalizeIdentifier, parseDecimal, requireDecimal } = loadTypeScript('../src/shared/utils/validation.ts');
const { formatDate, formatShortDate, formatDateTime, formatEUR, currentPeriod } = loadTypeScript('../src/shared/utils/format.ts');

test('email validation is consistent for login, recovery, documents and client contacts', () => {
  assert.equal(isValidEmail(' cliente@example.pt '), true);
  for (const value of ['', 'name@', 'name@host', 'name host@example.pt', null]) assert.equal(isValidEmail(value), false);
});
test('vehicle and barcode identifiers ignore separators and case', () => {
  assert.equal(normalizeIdentifier(' ab-12 cd '), 'AB12CD');
  assert.equal(normalizeIdentifier(null), '');
});
test('decimal input accepts Portuguese comma while strict input rejects non-finite values', () => {
  assert.equal(parseDecimal('12,50'), 12.5);
  assert.equal(requireDecimal('12.50'), 12.5);
  for (const value of ['Infinity', 'NaN', 'texto']) assert.throws(() => requireDecimal(value), /numéricos válidos/);
});
test('all date displays handle absent and invalid dates without crashing', () => {
  for (const format of [formatDate, formatShortDate, formatDateTime]) {
    assert.equal(format(null), '-');
    assert.equal(format('invalid'), '-');
    assert.match(format('2026-10-26T12:30:00Z'), /2026/);
  }
});
test('currency formatting preserves the Portuguese locale and missing-value fallback', () => {
  assert.match(formatEUR(1234.5), /1.*234,50/);
  assert.match(formatEUR(undefined), /0,00/);
});

test('monthly reports share the same Lisbon calendar at the UTC month boundary', () => {
  assert.equal(currentPeriod(new Date('2026-06-30T23:30:00Z')), '2026-07');
  assert.equal(currentPeriod(new Date('2026-12-31T23:30:00Z')), '2026-12');
});

test('appointments retain chronological and reverse history order without mutating the source', () => {
  const { groupAppointments } = loadTypeScript('../src/features/appointments/schedule.ts');
  const data = ['agendada', 'confirmada', 'agendada', 'cancelada', 'confirmada', 'concluida']
    .map((status, i) => ({ status, scheduled_at: new Date(i * 1000).toISOString(), id: i }));
  const { upcoming, past } = groupAppointments(data, 1000);
  assert.deepEqual(Array.from(upcoming, item => item.id), [2, 4]);
  assert.deepEqual(Array.from(past, item => item.id), [5, 3, 1, 0]);
  assert.deepEqual(data.map(item => item.id), [0, 1, 2, 3, 4, 5]);
});

test('typing cancels intermediate searches and clearing resets the filter immediately', () => {
  let state, cleanup;
  const timers = new Set();
  const react = {
    useState(initial) { state ??= initial; return [state, next => { state = next; }]; },
    useEffect(effect) { cleanup?.(); cleanup = effect(); },
  };
  const globals = {
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); },
  };
  const { useDebouncedSearch: renderSearch } = loadTypeScript('../src/shared/hooks/useDebouncedSearch.ts', { modules: { react }, globals });
  for (const text of ['', 'a', 'ab', 'abc']) assert.equal(renderSearch(text), '');
  assert.equal(timers.size, 1);
  for (const fire of timers) fire();
  assert.equal(renderSearch('abc'), 'abc');
  assert.equal(renderSearch(''), '');
  cleanup();
  assert.equal(timers.size, 0);
});
