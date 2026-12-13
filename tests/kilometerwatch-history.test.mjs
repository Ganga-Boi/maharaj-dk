import test from 'node:test';
import assert from 'node:assert/strict';
import {analyze, defaults, overview, readingForOdometer} from '../tools/kilometerwatch/model-v16.js';
import {STORE, PREVIOUS, LAST_SAVED, ORIGINAL, DAMAGED, addReading, addCurrentReading, currentReadingConflicts, commit, loadBook, mergeBook, parseBackup, portable, rawBackup, repairBase} from '../tools/kilometerwatch/data-v16.js';

const today='2026-11-22';
const baseline={date:'2026-11-02',km:114695,phase:'start',opening:true,label:'Årets dokumenterede startstand'};
const misplaced={date:'2026-11-19',km:115758,phase:'unknown',label:'Dokumenteret historisk aflæsning'};
const documented=[
  {date:'2026-11-17',km:115758,phase:'end'},
  {date:'2026-11-18',km:115758,phase:'start'},
  {date:'2026-11-19',km:115923,phase:'end'}
];
const compact=rows=>rows.map(({date,km,phase})=>({date,km,phase}));
const storageFor=(values={})=>{
  const valuesByKey=new Map(Object.entries(values));
  return {getItem:key=>valuesByKey.get(key)??null,setItem:(key,value)=>valuesByKey.set(key,value)};
};
const oldState=(readings=[baseline,misplaced])=>({
  schema:16,readings,excluded:[],confirmed:{},recovery:[],settings:defaults(),off:[],extra:[],issues:[]
});

test('the battery test is dated history on a clean install',()=>{
  const {state}=loadBook(storageFor(),today);
  const result=overview(state,today);
  assert.deepEqual(compact(result.analysis.rows).slice(1),documented);
  assert.equal(result.analysis.age,3);
  assert.equal(result.analysis.used,1228);
  assert.equal(result.provisional,true);
  assert.equal(state.excluded.length,0);
});

test('a returning user keeps manual readings, plans and a backup of the original state',()=>{
  const latest={date:today,km:116010,phase:'start',opening:true};
  const earlier={date:'2026-06-26',km:106675,phase:'unknown'};
  const state=oldState([earlier,baseline,misplaced,latest]);
  state.off=[{from:'2026-11-23',to:'2026-11-24'}];
  state.settings.margin=25;
  const raw=JSON.stringify(state);
  const storage=storageFor({[STORE]:raw,[ORIGINAL]:'original'});
  const migrated=loadBook(storage,today);
  assert.deepEqual(analyze(migrated.state,today).last,latest);
  assert.deepEqual(compact(analyze(migrated.state,today).rows).slice(2,-1),documented);
  assert.deepEqual(migrated.state.readings[0],earlier);
  assert.deepEqual(migrated.state.off,state.off);
  assert.deepEqual(migrated.state.settings,state.settings);
  assert.deepEqual(migrated.state.excluded,['2026-11-19/115758']);
  assert.match(migrated.state.readings.find(r=>r.date===misplaced.date&&r.km===misplaced.km).label,/Forkert dato/);
  assert.equal(storage.getItem(PREVIOUS),raw);
  assert.equal(storage.getItem(ORIGINAL),'original');
  assert.deepEqual(loadBook(storage,today),migrated);
  assert.equal(storage.getItem(PREVIOUS),raw);
});

test('an old copy with the incorrect date cannot bring it back into calculations',()=>{
  const state=loadBook(storageFor(),today).state;
  const backup=parseBackup(portable(oldState()),today);
  const restored=mergeBook(state,backup,true,today);
  assert.deepEqual(compact(analyze(restored,today).rows).slice(1),documented);
  assert.deepEqual(mergeBook(restored,backup,true,today),restored);
  assert.throws(()=>addReading(state,{...misplaced,phase:'start'},today),/Batteritesten daterer/);
});

test('the live v15 keys retain their original bytes during migration',()=>{
  const key='kilometerwatch-v7-manuel';
  const value=JSON.stringify([{date:misplaced.date,km:misplaced.km},{date:today,km:116010}]);
  const storage=storageFor({[key]:value});
  const first=loadBook(storage,today);
  assert.equal(analyze(first.state,today).last.km,116010);
  assert.ok(first.state.excluded.includes('2026-11-19/115758'));
  assert.equal(storage.getItem(key),value);
  assert.equal(JSON.parse(storage.getItem(ORIGINAL)).keys[key],value);
  assert.deepEqual(loadBook(storage,today),first);
});

test('legacy settings keep other preferences and raw data while fixing the commute at 44 km',()=>{
  const key='kilometerwatch-v9-settings';
  const source=JSON.stringify({workRoundtrip:50,cphRoundtrip:80,otherPrivate:63,safetyMargin:21,workDays:4});
  const storage=storageFor({[key]:source});
  const {state}=loadBook(storage,today);
  assert.deepEqual(state.settings,{...defaults(),workWeek:[0,1,2,3],tripKm:80,shopping:63,margin:21});
  assert.equal(storage.getItem(key),source);
  assert.equal(JSON.parse(storage.getItem(ORIGINAL)).keys[key],source);
});

test('an installed copy repairs an obsolete commute setting and backs up the saved readings',()=>{
  const latest={date:today,km:116400,phase:'end'};
  const existing=oldState([baseline,...documented,latest]);
  existing.settings.workKm=50;
  const raw=JSON.stringify(existing);
  const storage=storageFor({[STORE]:raw});
  const repaired=loadBook(storage,today);
  assert.equal(repaired.state.settings.workKm,44);
  assert.equal(JSON.parse(storage.getItem(STORE)).settings.workKm,44);
  assert.equal(storage.getItem(PREVIOUS),raw);
  assert.deepEqual(analyze(repaired.state,today).last,latest);
  assert.deepEqual(loadBook(storage,today),repaired);
  assert.equal(storage.getItem(PREVIOUS),raw);
});

test('importing older or v16 plans keeps the 44 km commute and restores other settings',()=>{
  const local=loadBook(storageFor(),today).state;
  const oldBackup={readings:[{date:today,km:116400}],settings:{workRoundtrip:50,cphRoundtrip:81}};
  const v16=oldState([baseline,{date:today,km:116500,phase:'end'}]);
  v16.settings={...defaults(),workKm:70,tripKm:82};
  v16.off=[{from:'2026-11-24',to:'2026-11-24'}];
  const currentBackup=portable(v16);
  for (const [source,tripKm,km,off] of [[oldBackup,81,116400,[]],[currentBackup,82,116500,v16.off]]) {
    const raw=JSON.stringify(source);
    const merged=mergeBook(local,parseBackup(source,today),true,today);
    assert.equal(merged.settings.workKm,44);
    assert.equal(merged.settings.tripKm,tripKm);
    assert.equal(analyze(merged,today).last.km,km);
    assert.deepEqual(merged.off,off);
    assert.equal(JSON.stringify(source),raw);
  }
});

test('an automatic reading keeps its date and estimate when restored from a backup',()=>{
  const date='2026-12-09';
  const state=loadBook(storageFor(),date).state;
  addReading(state,readingForOdometer(state,date,117000,new Date(2026,11,9,7,25)),date);
  const {state:restored}=parseBackup(portable(state),date);
  assert.deepEqual(analyze(restored,date).last,analyze(state,date).last);
  assert.equal(analyze(restored,date).last.minuteOfDay,445);
  assert.equal(overview(restored,date).analysis.pace,overview(state,date).analysis.pace);
});

test('an unrelated conflicting reading is kept and continues to require review',()=>{
  const recorded={date:today,km:115800,phase:'start',opening:true};
  const storage=storageFor({[STORE]:JSON.stringify(oldState([baseline,misplaced,recorded]))});
  const view=overview(loadBook(storage,today).state,today);
  assert.deepEqual(view.analysis.last,recorded);
  assert.ok(view.analysis.conflicts.some(conflict=>conflict.kind==='fall'));
  assert.ok(view.periods.every(p=>!p.ready));
});

test('an older clock never imports a recorded date that is still in the future',()=>{
  const storage=storageFor();
  assert.deepEqual(compact(loadBook(storage,'2026-11-17').state.readings).slice(1),documented.slice(0,1));
  assert.deepEqual(compact(loadBook(storage,'2026-11-18').state.readings).slice(1),documented.slice(0,2));
  assert.deepEqual(compact(loadBook(storage,'2026-11-19').state.readings).slice(1),documented);
});

const decToday='2026-12-12';
const decemberReferences=[
  {date:'2026-12-04',km:116643,phase:'unknown'},
  {date:'2026-12-08',km:116950,phase:'unknown'}
];
const laterReading={date:'2026-12-12',km:117170,phase:'end'};

test('the reported November fallback restores the verified December readings with their actual dates',()=>{
  const older=JSON.stringify(oldState([baseline,...documented]));
  for (const storage of [storageFor(),storageFor({[STORE]:older})]) {
    const book=loadBook(storage,decToday);
    const view=overview(book.state,decToday);
    assert.deepEqual(compact(view.analysis.rows).slice(-2),decemberReferences);
    assert.equal(view.analysis.age,4);
    assert.deepEqual([Math.floor(view.analysis.paceLow),Math.ceil(view.analysis.pace)],[22260,22879]);
    assert.ok(view.periods.every(p=>!p.ready));
    assert.equal(storage.getItem(LAST_SAVED),book.raw);
    assert.deepEqual(loadBook(storage,decToday),book);
  }
});

test('a restored reference never replaces a newer reading or its measured details',()=>{
  const december={date:'2026-12-08',km:116950,phase:'mid',workLeft:22,booked:0,extraLeft:0,minuteOfDay:445};
  const existing=oldState([baseline,...documented,december,laterReading]);
  existing.settings.margin=23;
  const storage=storageFor({[STORE]:JSON.stringify(existing)});
  const {state}=loadBook(storage,decToday);
  assert.deepEqual(analyze(state,decToday).last,laterReading);
  const restored=state.readings.find(r=>r.date===december.date&&r.km===december.km);
  const {label,...details}=restored;
  assert.deepEqual(details,december);
  assert.equal(state.settings.margin,23);
});

test('a stale primary restores newer readings from either local copy and retains its current plan',()=>{
  const current=oldState([baseline,...documented]);
  current.settings.margin=24;
  const newer=oldState([baseline,...documented,laterReading]);
  newer.settings.margin=17;
  for (const key of [PREVIOUS,LAST_SAVED]) {
    const raw=JSON.stringify(current),copy=JSON.stringify(newer);
    const storage=storageFor({[STORE]:raw,[key]:copy});
    const book=loadBook(storage,decToday);
    assert.deepEqual(analyze(book.state,decToday).last,laterReading);
    assert.equal(book.state.settings.margin,24);
    assert.ok(JSON.parse(storage.getItem(DAMAGED)).includes(raw));
    if (key===PREVIOUS) assert.equal(storage.getItem(PREVIOUS),copy);
    assert.equal(storage.getItem(LAST_SAVED),book.raw);
    assert.deepEqual(loadBook(storage,decToday),book);
  }
});

test('when the primary is missing, restore the most recent local plan, exclusions and readings',()=>{
  const older=oldState([baseline,...documented,{date:'2026-11-25',km:116100,phase:'unknown'}]);
  const latest=oldState([baseline,...documented,...decemberReferences,laterReading]);
  latest.settings.margin=26;
  latest.off=[{from:'2026-12-23',to:'2026-12-31'}];
  latest.excluded=['2026-12-08/116950'];
  const storage=storageFor({[LAST_SAVED]:JSON.stringify(latest),[PREVIOUS]:JSON.stringify(older)});
  const book=loadBook(storage,decToday);
  assert.deepEqual(analyze(book.state,decToday).last,laterReading);
  assert.equal(book.state.settings.margin,26);
  assert.deepEqual(book.state.off,latest.off);
  assert.ok(book.state.readings.some(r=>r.km===116100));
  assert.ok(book.state.excluded.includes('2026-12-08/116950'));
  assert.deepEqual(loadBook(storage,decToday),book);
});

test('a backup merge retains explicit exclusions and flags conflicting recovered readings',()=>{
  const local=oldState([baseline,...documented,...decemberReferences]);
  local.excluded=['2026-12-08/116950'];
  const copy=oldState([baseline,...documented,...decemberReferences,{date:'2026-12-09',km:116600,phase:'end'}]);
  const storage=storageFor({[STORE]:JSON.stringify(local),[LAST_SAVED]:JSON.stringify(copy)});
  const {state}=loadBook(storage,decToday);
  assert.ok(state.excluded.includes('2026-12-08/116950'));
  assert.ok(state.readings.some(r=>r.km===116600));
  const analysis=analyze(state,decToday);
  assert.ok(analysis.conflicts.some(c=>c.kind==='fall'));
});

test('a normal save refreshes the latest local backup and raw export can recover it with an older primary',()=>{
  const storage=storageFor();
  const initial=loadBook(storage,decToday);
  const next=structuredClone(initial.state);
  addReading(next,laterReading,decToday);
  const saved=commit(storage,initial.raw,next);
  assert.equal(storage.getItem(PREVIOUS),initial.raw);
  assert.equal(storage.getItem(LAST_SAVED),saved.raw);
  storage.setItem(STORE,initial.raw);
  const restored=parseBackup(rawBackup(storage),decToday);
  assert.equal(restored.fullPlan,true);
  assert.deepEqual(analyze(restored.state,decToday).last,laterReading);
  assert.deepEqual(analyze(repairBase(storage,decToday),decToday).last,laterReading);
});

test('a failed primary recovery preserves the only newer local copy for retry',()=>{
  const raw=JSON.stringify(oldState([baseline,...documented]));
  const newer=JSON.stringify(oldState([baseline,...documented,laterReading]));
  const storage=storageFor({[STORE]:raw,[PREVIOUS]:newer});
  const set=storage.setItem;
  let fail=true;
  storage.setItem=(key,value)=>{
    if (key===STORE && fail) throw Error('Full');
    set(key,value);
  };
  assert.throws(()=>loadBook(storage,decToday),/Full/);
  assert.equal(storage.getItem(STORE),raw);
  assert.equal(storage.getItem(PREVIOUS),newer);
  fail=false;
  assert.deepEqual(analyze(loadBook(storage,decToday).state,decToday).last,laterReading);
});

test('an unreadable secondary copy is retained before it is replaced',()=>{
  const invalid='{unfinished';
  const storage=storageFor({[LAST_SAVED]:invalid});
  assert.throws(()=>loadBook(storage,decToday),/ulæselige/);
  assert.equal(storage.getItem(LAST_SAVED),invalid);
  assert.equal(storage.getItem(STORE),null);
  storage.setItem(STORE,JSON.stringify(oldState([baseline,...documented,laterReading])));
  const book=loadBook(storage,decToday);
  assert.ok(JSON.parse(storage.getItem(DAMAGED)).includes(invalid));
  assert.equal(storage.getItem(LAST_SAVED),book.raw);
});

test('the new confirmed December 13 reading is dated history and never overwrites a newer local measurement',()=>{
  const date='2026-12-13',storage=storageFor();
  const previous=loadBook(storage,'2026-12-12');
  assert.equal(analyze(previous.state,'2026-12-12').last.km,116950);
  const current=loadBook(storage,date);
  assert.deepEqual(compact(analyze(current.state,date).rows).at(-1),{date,km:117235,phase:'unknown'});
  assert.equal(storage.getItem(PREVIOUS),previous.raw);
  assert.equal(overview(current.state,date).forecast.fun,6363);
  const next=structuredClone(current.state),later={date:'2026-12-14',km:117280,phase:'end'};
  addReading(next,later,later.date);
  commit(storage,current.raw,next);
  assert.deepEqual(analyze(loadBook(storage,later.date).state,later.date).last,later);
});

test('merging the confirmed December reading with an earlier same-day reading no longer blocks the budget',()=>{
  const date='2026-12-13';
  const local=oldState([baseline,...documented,...decemberReferences,
    {date,km:117150,phase:'mid',workLeft:0,booked:0,extraLeft:0,minuteOfDay:600}]);
  local.confirmed[date]='117150';
  const raw=JSON.stringify(local),storage=storageFor({[STORE]:raw});
  const book=loadBook(storage,date),view=overview(book.state,date);
  assert.equal(view.analysis.last.km,117235);
  assert.equal(book.state.confirmed[date],'117150,117235');
  assert.ok(book.state.readings.some(r=>r.km===117150));
  assert.equal(view.analysis.blockingConflicts.length,0);
  assert.equal(view.forecast.fun,6363);
  assert.equal(storage.getItem(PREVIOUS),raw);
  assert.deepEqual(loadBook(storage,date),book);
});

test('a later documented reading excludes impossible older values but preserves originals and valid newer readings',()=>{
  const date='2026-12-13';
  const impossible={date:'2026-12-10',km:118900,phase:'unknown'};
  const state=oldState([baseline,...documented,...decemberReferences,impossible]);
  const raw=JSON.stringify(state),storage=storageFor({[STORE]:raw});
  const book=loadBook(storage,date),view=overview(book.state,date);
  assert.ok(book.state.excluded.includes('2026-12-10/118900'));
  assert.deepEqual(book.state.readings.find(r=>r.km===118900),impossible);
  assert.equal(view.analysis.last.km,117235);
  assert.equal(view.forecast.ready,true);
  assert.equal(storage.getItem(PREVIOUS),raw);
  assert.deepEqual(loadBook(storage,date),book);
  const next=structuredClone(book.state),later='2026-12-14';
  addCurrentReading(next,readingForOdometer(next,later,117300,new Date(2026,11,14,17)),later);
  commit(storage,book.raw,next);
  assert.equal(analyze(loadBook(storage,later).state,later).last.km,117300);
});

test('historical disagreements between the measured start and latest actual remain visible without blocking advice',()=>{
  const date='2026-12-13';
  const ambiguous=[{date:'2026-12-09',km:117100,phase:'unknown'},{date:'2026-12-10',km:117000,phase:'unknown'}];
  const storage=storageFor({[STORE]:JSON.stringify(oldState([baseline,...documented,...decemberReferences,...ambiguous]))});
  const {state}=loadBook(storage,date),view=overview(state,date);
  assert.ok(view.analysis.conflicts.some(c=>c.kind==='fall'));
  assert.equal(view.analysis.blockingConflicts.length,0);
  assert.equal(view.analysis.last.km,117235);
  assert.equal(view.forecast.fun,6363);
  assert.ok(ambiguous.every(a=>state.readings.some(r=>r.date===a.date&&r.km===a.km)));
});

test('an unreadable v15 history does not obstruct a current documented measurement and its original is retained',()=>{
  const key='kilometerwatch-v7-manuel',value='{unreadable';
  const storage=storageFor({[key]:value});
  const book=loadBook(storage,'2026-12-13');
  assert.ok(book.state.issues.some(i=>i.message.includes(key)));
  assert.ok(book.state.issues.every(i=>!i.block));
  assert.equal(storage.getItem(key),value);
  assert.equal(JSON.parse(storage.getItem(ORIGINAL)).keys[key],value);
  assert.equal(overview(book.state,'2026-12-13').forecast.ready,true);
});

test('direct entry of a current actual can correct incompatible stored values after confirmation',()=>{
  const date='2026-12-14',storage=storageFor(),book=loadBook(storage,'2026-12-13');
  const state=structuredClone(book.state);
  const high={date,km:118000,phase:'unknown'},future={date:'2026-12-15',km:118100,phase:'unknown'};
  state.readings.push(high,future);
  state.issues.push({message:'Ødelagt ældre kopi',block:true,seen:false});
  const raw=JSON.stringify(state);
  const r=readingForOdometer(state,date,117300,new Date(2026,11,14,17));
  assert.equal(currentReadingConflicts(state,r,date).length,2);
  assert.throws(()=>addCurrentReading(state,r,date),/Bekræft/);
  assert.equal(JSON.stringify(state),raw);
  assert.throws(()=>addCurrentReading(state,{...r,km:117200},date,true),/lavere end en bekræftet/);
  addCurrentReading(state,r,date,true);
  assert.ok(state.excluded.includes('2026-12-14/118000') && state.excluded.includes('2026-12-15/118100'));
  assert.ok(state.readings.some(row=>row.km===118000) && state.readings.some(row=>row.km===118100));
  assert.equal(analyze(state,date).last.km,117300);
  assert.equal(overview(state,date).forecast.ready,true);
  assert.ok(state.issues.every(i=>!i.block));
  const imported=parseBackup(portable(state),date).state;
  assert.ok(imported.excluded.includes('2026-12-15/118100'));
  assert.equal(analyze(imported,date).last.km,117300);
});
