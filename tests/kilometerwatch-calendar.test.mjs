import test from 'node:test';
import assert from 'node:assert/strict';
import {GOAL, analyze, day, defaults, iso, overview, plan, readingForOdometer, weekday} from '../tools/kilometerwatch/model-v16.js';
import {addReading} from '../tools/kilometerwatch/data-v16.js';

const openingKm = 50000;
const sunday = '2026-11-22';
const monday = '2026-11-23';
const sundayKm = openingKm + 1228;

function withSundayReading() {
  const state = {
    readings: [{date:'2026-11-02', km:openingKm, phase:'start'}],
    excluded: [], confirmed: {}, issues: [], settings: defaults(), off: [], extra: []
  };
  addReading(state, {date:sunday, km:sundayKm, phase:'start'}, sunday);
  return state;
}

const decemberFriday = '2026-12-04';

function withDecemberReading(workLeft = 22) {
  const state = withSundayReading();
  addReading(state, {
    date: decemberFriday, km: openingKm + 1948, phase: 'mid', workLeft, booked: 0, extraLeft: 0
  }, decemberFriday);
  return state;
}

test('Sunday, next week and the four full weeks use their respective calendar dates', () => {
  const {periods} = overview(withSundayReading(), sunday);
  assert.deepEqual(periods.map(p => [iso(p.start), iso(p.end-1)]), [
    [sunday, sunday], [monday, '2026-11-29'], [monday, '2026-12-20']
  ]);
  assert.deepEqual(periods.map(p => [p.fun,p.possible,p.left]), [[28,0,28],[147,2,3],[588,8,12]]);
  assert.equal(periods[1].here.work, 220);
  assert.equal(periods[1].here.shopping+periods[1].here.margin, 55);
});

test('annual pace uses the measured 1,228 km and 20 elapsed days', () => {
  const result = analyze(withSundayReading(), sunday);
  assert.equal(result.used, 1228);
  assert.equal(result.elapsed, 20);
  assert.equal(Math.round(result.pace), 22426);
});

test('a Friday reading during the workday gives the three reviewed budgets and pace range', () => {
  const {analysis, periods} = overview(withDecemberReading(), decemberFriday);
  assert.deepEqual(periods.map(p => [iso(p.start), iso(p.end - 1), p.fun, p.possible, p.left]), [
    [decemberFriday, '2026-12-06', 114, 1, 42],
    ['2026-12-07', '2026-12-13', 147, 2, 3],
    ['2026-12-07', '2027-01-03', 588, 8, 12]
  ]);
  assert.deepEqual([Math.floor(analysis.paceLow), Math.ceil(analysis.pace)], [21560, 22235]);
  assert.equal(plan(withDecemberReading(44), decemberFriday).fun, 92);
  assert.equal(plan(withDecemberReading(0), decemberFriday).fun, 136);
});

test('one odometer value calculates the same forecasts with the normal commute estimated from time', () => {
  for (const [hours, minutes, workLeft, currentBudget] of [[6,46,44,92],[7,25,22,114],[16,5,0,136]]) {
    const state=withSundayReading();
    const now=new Date(2026,11,4,hours,minutes);
    const reading=readingForOdometer(state,decemberFriday,openingKm+1948,now);
    assert.equal(reading.workLeft,workLeft);
    assert.equal(reading.phase,'mid');
    addReading(state,reading,decemberFriday);
    const {analysis,periods}=overview(state,decemberFriday);
    assert.deepEqual(periods.map(p=>p.fun),[currentBudget,147,588]);
    assert.deepEqual([Math.floor(analysis.paceLow),Math.ceil(analysis.pace)],[21560,22235]);
  }
});

test('auto readings respect days off and use the recorded date for historical entries', () => {
  const state=withSundayReading(), thursday='2026-12-03';
  const now=new Date(2026,11,4,7,25);
  assert.equal(readingForOdometer(state,thursday,openingKm+1900,now).minuteOfDay,null);
  assert.equal(readingForOdometer(state,thursday,openingKm+1900,now).workLeft,44);
  assert.equal(readingForOdometer(state,'2026-12-05',openingKm+1948,new Date(2026,11,5,6)).workLeft,0);
  addReading(state,readingForOdometer(state,decemberFriday,openingKm+1948,now),decemberFriday);
  state.off=[{from:decemberFriday,to:decemberFriday}];
  assert.equal(plan(state,decemberFriday).fun,136);
});

test('a first-trip answer can open the new driving year on a day off', () => {
  const state = withSundayReading(), date = '2027-11-02', km = openingKm + 22000;
  state.off = [{from: date, to: date}];
  addReading(state,{date,km,phase:'start'},date);
  assert.equal(analyze(state,date).baseline.km,km);
  assert.equal(plan(state,date).ready,true);
  assert.deepEqual(readingForOdometer(state,date,km,new Date(2027,10,2,12)),analyze(state,date).last);
});

test('remaining private driving keeps today open after the commute', () => {
  const state = withSundayReading(), date = decemberFriday;
  state.extra = [{date, km: 72}];
  addReading(state,{date,km:openingKm+1947,phase:'mid',workLeft:0,booked:72,extraLeft:30},date);
  addReading(state,readingForOdometer(state,date,openingKm+1948,new Date(2026,11,4,16,5)),date);
  const result = plan(state,date);
  assert.equal(iso(result.start),date);
  assert.equal(result.here.work,0);
  assert.equal(result.here.extra,30);
  assert.equal(result.fun,106);
});

test('Christmas leave frees commuting kilometres only on scheduled workdays', () => {
  const state = withDecemberReading();
  state.off = [{from: '2026-12-23', to: '2026-12-31'}];
  const four = plan(state, decemberFriday, 'four');
  assert.equal(four.here.workDays, 13);
  assert.equal(four.fun, 896);
});

test('a planned trip counts once in each budget covering its date', () => {
  const state = withDecemberReading();
  state.extra = [{date: '2026-12-12', km: 72}];
  const {periods} = overview(state, decemberFriday);
  assert.deepEqual(periods.map(p => p.here.extra), [0, 72, 72]);
  assert.deepEqual(periods.map(p => p.fun), [114, 75, 516]);
});

test('actual Sunday spending transfers exactly once, whether read at closing or on Monday morning', () => {
  // The opening Sunday budget is 37 km in all, including 9 km of reserves.
  for (const [driven, expected] of [[0,184], [9,175], [37,147], [50,134]]) {
    const state = withSundayReading();
    const before = plan(state, sunday, 'next');
    addReading(state, {date:sunday, km:sundayKm+driven, phase:'end'}, sunday);
    assert.equal(plan(state, sunday, 'this').ready, false);
    assert.equal(plan(state, sunday, 'next').fun, expected);
    assert.equal(plan(state, sunday, 'next').fun-before.fun, 37-driven);
    assert.equal(plan(state, monday, 'this').fun, expected);
    addReading(state, {date:monday, km:sundayKm+driven, phase:'start'}, monday);
    assert.equal(plan(state, monday, 'this').fun, expected);
    const firstReadingMonday = withSundayReading();
    addReading(firstReadingMonday, {date:monday, km:sundayKm+driven, phase:'start'}, monday);
    assert.equal(plan(firstReadingMonday, monday, 'this').fun, expected);
  }
});

test('an open Sunday never lends the same kilometres to next week before an actual reading', () => {
  const state = withSundayReading();
  assert.equal(plan(state, sunday, 'next').fun, 147);
  const saved = JSON.stringify(state);
  const missing = overview(state, monday);
  assert.equal(missing.provisional, true);
  assert.ok(missing.periods[0].fun < 184);
  assert.equal(JSON.stringify(state), saved);
});

test('the four-week window always covers four Monday–Sunday weeks across weekdays, leap day and clock changes', () => {
  for(const start of ['2026-11-19','2026-12-28','2027-03-24','2027-10-25','2028-02-26']) {
    for(let offset=0;offset<7;offset++){
      const date=iso(day(start)+offset);
      const next=plan(withSundayReading(),date,'next');
      const four=plan(withSundayReading(),date,'four');
      assert.ok(four.start>day(date) && four.start<=day(date)+7);
      assert.equal(four.start,next.start);
      assert.equal(weekday(four.start),0);
      assert.equal(weekday(four.end-1),6);
      assert.equal(four.end-four.start,28);
    }
  }
});

test('crossing the driving year never labels a partial allowance as four complete weeks', () => {
  const state=withSundayReading(), date='2027-10-10';
  addReading(state,{date,km:openingKm+20000,phase:'start'},date);
  assert.equal(plan(state,date,'next').ready,true);
  const four=plan(state,date,'four');
  assert.equal(iso(four.start),'2027-10-11');
  assert.equal(iso(four.end-1),'2027-11-07');
  assert.equal(four.ready,false);
  assert.match(four.reason,/2\. nov\./);
});

const forecastDate='2026-12-13';
function withLatestReading() {
  const state=withSundayReading();
  addReading(state,{date:forecastDate,km:openingKm+2540,phase:'unknown'},forecastDate);
  return state;
}

test('the August forecast reserves all essential costs, with five vacation weeks and no leisure trip commitment',()=>{
  const {analysis,periods,forecast}=overview(withLatestReading(),forecastDate);
  assert.equal(analysis.used,2540);
  assert.equal(iso(forecast.end-1),'2027-08-31');
  assert.deepEqual([forecast.here.days,forecast.here.workDays,forecast.here.assumedOffDays],[262,162,25]);
  assert.deepEqual([forecast.here.work,forecast.here.shopping,forecast.here.margin,forecast.here.extra],[7128,1498,562,0]);
  assert.equal(forecast.allowed,18263-2540);
  assert.equal(forecast.fun,6535);
  assert.deepEqual(periods.map(p=>p.fun),[0,129,570]);
  assert.equal(periods[1].here.work,220);
  assert.equal(periods[2].here.work,880);
});

test('dated or overlapping days off replace the undated leave allowance and free their actual weeks',()=>{
  const state=withLatestReading();
  const initial=overview(state,forecastDate);
  state.off=[{from:'2026-12-14',to:'2026-12-18'},{from:'2026-12-16',to:'2026-12-20'}];
  const partial=overview(state,forecastDate);
  assert.equal(partial.forecast.here.assumedOffDays,20);
  assert.equal(partial.forecast.fun,initial.forecast.fun);
  assert.equal(partial.periods[1].fun-initial.periods[1].fun,220);
  state.off=[{from:'2026-12-14',to:'2027-01-17'}];
  const fullyDated=overview(state,forecastDate);
  assert.equal(fullyDated.forecast.here.assumedOffDays,0);
  assert.equal(fullyDated.forecast.here.work,initial.forecast.here.work);
  assert.equal(fullyDated.forecast.fun,initial.forecast.fun);
  state.off.push({from:'2027-01-18',to:'2027-01-18'});
  assert.equal(overview(state,forecastDate).forecast.fun,initial.forecast.fun+44);
});

test('vacation still reserves small trips, buffer and independently planned extra driving',()=>{
  const state=withLatestReading();
  state.off=[{from:'2026-12-14',to:'2027-01-17'}];
  const before=overview(state,forecastDate);
  state.extra=[{date:'2026-12-16',km:300}];
  const after=overview(state,forecastDate);
  assert.equal(after.forecast.here.shopping,before.forecast.here.shopping);
  assert.equal(after.forecast.here.margin,before.forecast.here.margin);
  assert.equal(after.forecast.fun,before.forecast.fun-300);
  assert.equal(after.periods[1].fun,before.periods[1].fun-300);
});

test('optional Copenhagen trip amounts never reserve entertainment or change an estimated gap',()=>{
  const state=withLatestReading(),date='2026-12-15';
  const before=overview(state,date);
  for (const count of [0,2,28]) {
    state.settings.usualTrips=count;state.settings.tripKm=100;
    const actual=overview(state,date);
    assert.equal(actual.gap,before.gap);
    assert.equal(actual.forecast.fun,before.forecast.fun);
    assert.deepEqual(actual.periods.map(p=>p.fun),before.periods.map(p=>p.fun));
    for(const p of actual.periods) {
      assert.equal(p.possible,Math.floor(p.fun/100));
      assert.equal(p.left,p.fun%100);
    }
  }
});

test('unassigned vacation expires over the forecast calendar and completed leave is never deducted twice',()=>{
  const state=withLatestReading(),date='2027-07-01';
  addReading(state,{date,km:openingKm+14000,phase:'start'},date);
  const later=overview(state,date).forecast;
  assert.ok(later.here.assumedOffDays>0 && later.here.assumedOffDays<25);
  state.off=[{from:'2027-01-04',to:'2027-02-07'}];
  const taken=overview(state,date).forecast;
  assert.equal(taken.here.assumedOffDays,0);
  assert.equal(later.fun-taken.fun,44*later.here.assumedOffDays);
});

test('the forecast remains within the annual goal and holds back advice for stale or conflicting history',()=>{
  const state=withLatestReading();
  assert.equal(overview(state,'2026-12-17').forecast.ready,false);
  const date='2026-12-14';
  addReading(state,{date,km:openingKm+GOAL,phase:'start'},date);
  const exhausted=overview(state,date);
  assert.equal(exhausted.forecast.fun,0);
  assert.ok(exhausted.forecast.annualShortfall>0);
  assert.ok(exhausted.periods.every(p=>p.fun===0));
  state.readings.push({date:'2026-12-12',km:openingKm-1,phase:'unknown'});
  assert.equal(overview(state,date).forecast.ready,false);
});

test('the August horizon rolls to the driving-year end and handles a leap-year driving period',()=>{
  const state=withLatestReading(),date='2027-09-01';
  addReading(state,{date,km:openingKm+17000,phase:'start'},date);
  const afterAugust=overview(state,date).forecast;
  assert.equal(iso(afterAugust.end-1),'2027-11-01');
  assert.equal(afterAugust.here.assumedOffDays,0);
  const newYear='2027-11-02';
  addReading(state,{date:newYear,km:openingKm+21500,phase:'start'},newYear);
  const newForecast=overview(state,newYear).forecast;
  assert.equal(iso(newForecast.end-1),'2028-08-31');
  assert.equal(newForecast.year.days,366);
  assert.equal(newForecast.here.assumedOffDays,25);
});
