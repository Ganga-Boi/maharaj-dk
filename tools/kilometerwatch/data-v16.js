import {FIRST,START_KM,KNOWN as OLD_REFERENCE,day,defaults,keyOf,order,analyze,COMMUTE_KM} from './model-v16.js?front=15';

export const STORE='kilometerwatch.v16.state';
export const PREVIOUS='kilometerwatch.v16.previous';
export const LAST_SAVED='kilometerwatch.v16.last-saved';
export const ORIGINAL='kilometerwatch.v16.before-migration';
export const DAMAGED='kilometerwatch.v16.before-repair';
const MANUAL='kilometerwatch-v7-manuel', ARCHIVE='kilometerwatch-v12-older-readings';
const OLD_SETTINGS='kilometerwatch-v9-settings', RESERVES='kilometerwatch-v13-safety-settings', OFF='kilometerwatch-v10-days-off';
const SNAP='kilometerwatch-v11-snapshot-before-edit', BACKUPS='kilometerwatch-v12-history-backups';
const UNDO='kilometerwatch.lastSave.v1', META='kilometerwatch.cloudMeta.v1';
export const LIVE=[MANUAL,'kilometerwatch.v1','kilometerwatch-readings-v1',ARCHIVE];
const LEGACY=[...LIVE,SNAP,BACKUPS,UNDO,META,OLD_SETTINGS,RESERVES,OFF];
const blank=()=>({schema:16,readings:[],excluded:[],confirmed:{},recovery:[],settings:defaults(),off:[],extra:[],issues:[]});
const object=v=>v!==null && typeof v==='object' && !Array.isArray(v);
const owns=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const num=(v,min,max)=>Number.isSafeInteger(v) && v>=min && v<=max;
const bounds={workKm:[0,500],tripKm:[1,2000],usualTrips:[0,28],shopping:[0,5000],margin:[0,5000]};
const testLabel='Batteritest · november 2026';
const restoredLabel='Bekræftet aflæsning · gendannet fra tidligere visning';
const references=[
  {date:FIRST,km:START_KM,phase:'start',opening:true,label:'Årets dokumenterede startstand'},
  {date:'2026-11-17',km:115758,phase:'end',label:testLabel},
  {date:'2026-11-18',km:115758,phase:'start',opening:true,label:testLabel},
  {date:'2026-11-19',km:115923,phase:'end',label:testLabel},
  {date:'2026-12-04',km:116643,phase:'unknown',label:restoredLabel},
  {date:'2026-12-08',km:116950,phase:'unknown',label:restoredLabel},
  {date:'2026-12-13',km:117235,phase:'unknown',label:'Bekræftet kilometerstand'}
];
const referenceKeys=new Set(references.map(keyOf));
export const isCorrectedReading=r=>r.date===OLD_REFERENCE.date && r.km===OLD_REFERENCE.km;
function check(condition,message) {if (!condition) throw Error(message);}
function checkList(value,max=50000) {check(Array.isArray(value) && value.length<=max,'Ugyldig eller for stor liste.');return value;}
function kmValue(value) {
  const n=typeof value==='string' && /^\d{1,7}$/.test(value)?Number(value):value;
  check(num(n,0,2000000),'Ugyldig kilometerstand.');
  return n;
}
function reading(v,legacy=false) {
  check(object(v),'Ugyldig aflæsning.');
  const date=legacy?(v.date??v.reading_date):v.date, km=kmValue(legacy?(v.km??v.odometer):v.km);
  day(date);
  const phase=legacy?'unknown':v.phase;
  check(['start','mid','end','unknown'].includes(phase),'Ukendt aflæsningstidspunkt.');
  const r={date,km,phase};
  if (phase==='start' || v.opening===true || (date===FIRST && km===START_KM)) r.opening=true;
  if (phase==='mid') {
    check(num(v.workLeft,0,1000) && num(v.booked,0,10000) && num(v.extraLeft,0,v.booked),'Ugyldig restkørsel.');
    Object.assign(r,{workLeft:v.workLeft,booked:v.booked,extraLeft:v.extraLeft});
    if (owns(v,'minuteOfDay')) {
      check(v.minuteOfDay===null || num(v.minuteOfDay,0,1439),'Ugyldigt tidspunkt for aflæsning.');
      r.minuteOfDay=v.minuteOfDay;
    }
  }
  const label=legacy?(v.type??v.label):v.label;
  if (typeof label==='string' && label.trim()) r.label=label.slice(0,120);
  return r;
}
const foldRows=(a,b)=>{
  const rows=new Map(a.map(r=>[keyOf(r),{...r}]));
  for (const incoming of b) {
    const key=keyOf(incoming), old=rows.get(key);
    if (!old) {rows.set(key,{...incoming});continue;}
    const best=old.phase==='unknown' && incoming.phase!=='unknown'?incoming:old;
    const merged={...best};
    if (old.opening || incoming.opening) merged.opening=true;
    if (!merged.label && (old.label||incoming.label)) merged.label=old.label||incoming.label;
    rows.set(key,merged);
  }
  return [...rows.values()].sort(order);
};
function issue(s,message,block=false) {
  if (!s.issues.some(i=>i.message===message)) s.issues.push({message,block,seen:false});
}
function activeRows(s) {
  const excluded=new Set(s.excluded);
  return s.readings.filter(r=>!excluded.has(keyOf(r)));
}
function excludeRows(s,rows,message) {
  if(!rows.length)return;
  s.excluded.push(...rows.map(keyOf));
  issue(s,rows.length+' '+message);
}
function confirmDate(s,date) {
  s.confirmed[date]=activeRows(s).filter(r=>r.date===date).map(r=>r.km).join(',');
}
function releaseOldIssues(s,today) {
  const a=analyze(s,today);
  if(!a.baseline || a.last?.date!==today || a.blockingConflicts.length)return;
  const confirmed=s.confirmed[today]===a.byDate.get(today).map(r=>r.km).join(',');
  if(confirmed || referenceKeys.has(keyOf(a.last))) {
    // A verified start and a fresh actual odometer value are sufficient for
    // the annual budget. Unreadable older files remain listed in history.
    for(const i of s.issues)i.block=false;
  }
}
function seed(s,today) {
  s.readings=foldRows(s.readings,references.filter(r=>r.date<=today));
  const incorrect=s.readings.find(isCorrectedReading);
  if (incorrect) {
    incorrect.label='Forkert dato · rettet efter batteritesten';
    const key=keyOf(incorrect);
    if(!s.excluded.includes(key))s.excluded.push(key);
  }
  const excluded=new Set(s.excluded);
  const anchors=references.filter(r=>r.date<=today && !excluded.has(keyOf(r)));
  // A later documented reading bounds all earlier mileage. Preserve impossible
  // older values in the history instead of letting them obstruct the new reading.
  const conflicting=activeRows(s).filter(r=>!referenceKeys.has(keyOf(r)) &&
    anchors.some(anchor=>r.date<anchor.date && r.km>anchor.km));
  excludeRows(s,conflicting,'ældre aflæsninger er udeladt, fordi de modsiger en senere bekræftet kilometerstand. Originalerne er bevaret.');
  const rows=activeRows(s);
  for(const anchor of anchors) {
    // Different values on a documented date can be successive measurements.
    // The odometer's increasing order preserves all of their actual values.
    const group=rows.filter(r=>r.date===anchor.date);
    const timed=group.filter(r=>r.minuteOfDay!==undefined && r.minuteOfDay!==null);
    if(group.length>1 && timed.every((r,i)=>i===0 || timed[i-1].minuteOfDay<=r.minuteOfDay))
      confirmDate(s,anchor.date);
  }
  releaseOldIssues(s,today);
}
export function checkSettings(v) {
  check(object(v),'Ugyldige kørselsindstillinger.');
  const week=checkList(v.workWeek,7);
  check(week.every(d=>num(d,0,6)) && new Set(week).size===week.length,'Ugyldige arbejdsdage.');
  const out={workWeek:[...week].sort((a,b)=>a-b)};
  for (const [k,[min,max]] of Object.entries(bounds)) {
    check(num(v[k],min,max),'Et tal i kørselsindstillingerne er uden for intervallet.');
    out[k]=v[k];
  }
  // Older copies can retain a configurable commute distance.
  out.workKm=COMMUTE_KM;
  return out;
}
export function checkState(v) {
  check(object(v) && v.schema===16,'Ukendt version af historikken.');
  const s=blank();
  s.settings=checkSettings(v.settings);
  s.readings=foldRows([],checkList(v.readings).map(r=>reading(r)));
  s.recovery=foldRows([],checkList(v.recovery).map(r=>reading(r)));
  const keys=new Set(s.readings.map(keyOf));
  s.recovery=s.recovery.filter(r=>!keys.has(keyOf(r)));
  s.excluded=[...new Set(checkList(v.excluded).map(k=>{
    check(typeof k==='string' && keys.has(k) && k!==FIRST+'/'+START_KM,'Ugyldig udeladt aflæsning.');return k;
  }))];
  check(object(v.confirmed),'Ugyldige datoafklaringer.');
  for (const [d,sig] of Object.entries(v.confirmed)) {
    day(d); check(typeof sig==='string' && /^\d+(,\d+)*$/.test(sig),'Ugyldig rækkefølge.');s.confirmed[d]=sig;
  }
  s.off=checkList(v.off,4000).map(o=>{check(object(o) && day(o.from)<=day(o.to),'Friperiodens slutdato ligger før start.');return {from:o.from,to:o.to};})
    .sort((a,b)=>a.from.localeCompare(b.from)||a.to.localeCompare(b.to));
  const dates=new Set();
  s.extra=checkList(v.extra,4000).map(t=>{
    check(object(t) && num(t.km,1,10000),'Ugyldig ekstrakørsel.');day(t.date);
    check(!dates.has(t.date),'Der må kun være ét samlet antal ekstra km pr. dato.');dates.add(t.date);
    return {date:t.date,km:t.km};
  }).sort(order);
  s.issues=checkList(v.issues,5000).map(i=>{
    check(object(i) && typeof i.message==='string' && i.message.length<=2000 && typeof i.block==='boolean' && typeof i.seen==='boolean','Ugyldig historikbesked.');
    return {message:i.message,block:i.block,seen:i.seen};
  });
  return s;
}
const settingNames={workRoundtrip:'workKm',cphRoundtrip:'tripKm',plannedTrips:'usualTrips',otherPrivate:'shopping',safetyMargin:'margin'};
function oldSettings(s,v) {
  check(object(v),'Ugyldige indstillinger.');
  for (const [old,k] of Object.entries(settingNames)) if (owns(v,old)) {
    const n=Number(v[old]);check(v[old]!==null && v[old]!=='' && num(n,...bounds[k]),'Ugyldig ældre indstilling.');s.settings[k]=n;
  }
  if (owns(v,'workDays')) {
    const n=Number(v.workDays);check(num(n,0,7),'Ugyldigt antal arbejdsdage.');s.settings.workWeek=Array.from({length:n},(_,i)=>i);
  }
}
function legacyRows(v) {
  if (Array.isArray(v)) return v;
  check(object(v),'Ukendt historikformat.');
  const list=v.readings??v.entries??v.data?.readings;
  checkList(list);
  return v.baseline?[v.baseline,...list]:list;
}
function importOldRows(s,value,today,recover,strict,source) {
  const good=[];
  let invalid=0;
  for (const row of checkList(legacyRows(value))) {
    try {
      const r=reading(row,true);check(r.date<=today,'En aflæsning ligger i fremtiden.');good.push(r);
    } catch(e) {if (strict) throw e;invalid++;}
  }
  if (invalid) issue(s,source+' indeholder '+invalid+' ugyldige registreringer. Originalen er bevaret.',!recover);
  const field=recover?'recovery':'readings';
  s[field]=foldRows(s[field],good);
}
function oldOff(s,v) {
  if (object(v) && Object.values(v).some(n=>Number(n)>0))
    issue(s,'v15 gemte fridage som antal uden dato. Angiv de rigtige datoer under Kørselsindstillinger.');
}
function readLegacy(keys,today) {
  const s=blank();
  for (const key of LEGACY) {
    if (typeof keys[key]!=='string') continue;
    try {
      const v=JSON.parse(keys[key]);
      if (LIVE.includes(key)) importOldRows(s,v,today,false,false,key);
      else if (key===SNAP) importOldRows(s,v,today,true,false,key);
      else if (key===BACKUPS) {
        for (const item of checkList(v)) {
          try {importOldRows(s,JSON.parse(item.raw),today,true,false,key);}
          catch {issue(s,'En ældre rullende sikkerhedskopi kunne ikke læses.');}
        }
      } else if (key===UNDO) {
        for (const k of ['before','after']) if (v?.[k]) importOldRows(s,v[k],today,true,false,key);
      } else if (key===META) {
        if (typeof v?.hash==='string') importOldRows(s,JSON.parse(v.hash),today,true,false,key);
      } else if (key===OFF) oldOff(s,v);
      else oldSettings(s,v);
    } catch {issue(s,'Kunne ikke læse '+key+'. Originalen er bevaret.',LIVE.includes(key));}
  }
  if (typeof keys[OLD_SETTINGS]==='string' && typeof keys[RESERVES]!=='string' && s.settings.shopping===0) {
    s.settings.shopping=40;
    issue(s,'v15 brugte 40 km til småture ved en ældre nulindstilling. Du kan ændre reserven under Kørselsindstillinger.');
  }
  return s;
}
function legacyValues(storage,keys=LEGACY) {
  const result={};
  for (const k of keys) {const v=storage.getItem(k);if (v!==null) result[k]=v;}
  return result;
}
function decodeCopy(raw) {
  try {return checkState(JSON.parse(raw));}
  catch {return null;}
}
function localCopies(getValue) {
  const copies=[];
  for (const key of [LAST_SAVED,PREVIOUS]) {
    const raw=getValue(key);
    if (typeof raw!=='string') continue;
    copies.push(decodeCopy(raw));
  }
  return copies;
}
function mergeCopies(state,copies) {
  for (const copy of copies) if (copy) mergeHistory(state,copy);
  return checkState(state);
}
function preserveRaw(storage,raw) {
  const saved=JSON.parse(storage.getItem(DAMAGED)??'[]');
  check(Array.isArray(saved),'Reparationskopien kan ikke opdateres.');
  if (!saved.includes(raw)) storage.setItem(DAMAGED,JSON.stringify([...saved,raw]));
}
function saveLatest(storage,encoded) {
  // The primary has already been saved. A full secondary copy helps when a
  // browser restores an older primary value or removes just that key.
  try {
    const old=storage.getItem(LAST_SAVED);
    if (old===encoded) return;
    if (old!==null && !decodeCopy(old)) preserveRaw(storage,old);
    storage.setItem(LAST_SAVED,encoded);
  } catch {
    // Retain the existing copy if the browser cannot allocate more space.
  }
}
export function loadBook(storage,today) {
  const raw=storage.getItem(STORE);
  const copies=localCopies(k=>storage.getItem(k));
  if (raw!==null) {
    const saved=JSON.parse(raw);
    let state=checkState(saved);
    const before=JSON.stringify(state);
    state=mergeCopies(state,copies);
    const recovered=JSON.stringify(state)!==before;
    // A v15 tab can remain open while the installed app upgrades. Pick up later odometer edits.
    const legacy=readLegacy(legacyValues(storage,LIVE),today);
    state.readings=foldRows(state.readings,legacy.readings);
    state.issues.push(...legacy.issues.filter(i=>!state.issues.some(x=>x.message===i.message)));
    seed(state,today);
    if(saved.settings.workKm!==COMMUTE_KM || JSON.stringify(state)!==before) return commit(storage,raw,state,recovered);
    saveLatest(storage,raw);
    return {state,raw};
  }
  const original=legacyValues(storage);
  const legacy=readLegacy(original,today);
  const latest=copies.find(Boolean);
  check(latest || !copies.length,'De lokale kopier er ulæselige. Gendan historikken fra en tidligere kopi.');
  const initial=latest?mergeCopies(structuredClone(latest),copies):legacy;
  if (latest) mergeHistory(initial,legacy);
  seed(initial,today);
  const state=checkState(initial);
  if (storage.getItem(ORIGINAL)===null) storage.setItem(ORIGINAL,JSON.stringify({app:'KilometerWatch',version:15,keys:original}));
  const encoded=JSON.stringify(state);
  storage.setItem(STORE,encoded);
  saveLatest(storage,encoded);
  return {state,raw:encoded};
}
export function commit(storage,expected,next,repair=false) {
  const state=checkState(next), encoded=JSON.stringify(state);
  const current=storage.getItem(STORE);
  check(current===expected,'Data er ændret i en anden fane. Åbn visningen igen og gentag ændringen.');
  if (encoded===current) {saveLatest(storage,encoded);return {state,raw:current};}
  if (current===null && storage.getItem(ORIGINAL)===null) {
    storage.setItem(ORIGINAL,JSON.stringify({app:'KilometerWatch',version:15,keys:legacyValues(storage)}));
  }
  if (current!==null) {
    if (repair) {
      // Leave the other local copies intact until the recovered primary is saved.
      preserveRaw(storage,current);
    } else {
      const previous=storage.getItem(PREVIOUS);
      if (previous!==null && !decodeCopy(previous)) preserveRaw(storage,previous);
      storage.setItem(PREVIOUS,current);
    }
  }
  storage.setItem(STORE,encoded);
  saveLatest(storage,encoded);
  return {state,raw:encoded};
}
export function portable(state) {return {app:'KilometerWatch',version:16,exportedAt:new Date().toISOString(),state};}
export function rawBackup(storage) {
  return {app:'KilometerWatch',version:16,source:'Rå kilometerdata',capturedAt:new Date().toISOString(),
    keys:legacyValues(storage,[...LEGACY,STORE,LAST_SAVED,PREVIOUS,ORIGINAL,DAMAGED])};
}
export function parseBackup(v,today) {
  let s, hasPlan=false, fullPlan=false;
  const presentSettings=new Set();
  function collectSettings(obj) {
    if(!object(obj))return;
    if(owns(obj,'workDays'))presentSettings.add('workWeek');
    for(const [old,k] of Object.entries(settingNames))if(owns(obj,old))presentSettings.add(k);
  }
  check(!v?.app || v.app==='KilometerWatch','Filen tilhører en anden app.');
  if (v?.schema===16 || v?.state || (v?.version===16 && !v.keys)) {
    s=checkState(v.state??v);hasPlan=fullPlan=true;
  } else if (object(v?.keys)) {
    const copies=localCopies(k=>v.keys[k]);
    const latest=copies.find(Boolean);
    if (typeof v.keys[STORE]==='string' || latest) {
      // Never silently substitute an older snapshot for an unreadable primary.
      if (typeof v.keys[STORE]==='string') {
        try {s=checkState(JSON.parse(v.keys[STORE]));}
        catch {check(latest,'Den rå kopis primære v16-historik er ulæselig.');
          s=structuredClone(latest);
          issue(s,'Den rå primærhistorik var ulæselig. Kontrollér seneste aflæsning i den lokale kopi.',true);}
      } else s=structuredClone(latest);
      s=mergeCopies(s,copies);
      mergeHistory(s,readLegacy(v.keys,today));
      hasPlan=fullPlan=true;
    } else {
      check(LEGACY.some(k=>typeof v.keys[k]==='string'),'Ingen kendte kilometerdata i filen.');
      s=readLegacy(v.keys,today);
      for(const key of [OLD_SETTINGS,RESERVES]) {
        if(typeof v.keys[key]==='string') {
          try {collectSettings(JSON.parse(v.keys[key]));}catch { /* readLegacy recorded the issue */ }
        }
      }
      hasPlan=presentSettings.size>0;
    }
  } else {
    s=blank();importOldRows(s,v,today,false,true,'Import');
    if (v?.settings) {oldSettings(s,v.settings);collectSettings(v.settings);hasPlan=presentSettings.size>0;}
    oldOff(s,v?.daysOff);
  }
  s=checkState(s);
  check(s.readings.length || s.recovery.length || s.issues.length || hasPlan,'Kopien indeholder ingen kilometerdata.');
  check(![...activeRows(s),...s.recovery].some(r=>r.date>today),'Kopien indeholder aflæsninger efter telefonens dato.');
  return {state:s,hasPlan,settingsFields:[...presentSettings],fullPlan};
}
function mergeHistory(res,s,restoringFresh=false) {
  const oldKeys=new Set(res.readings.map(keyOf));
  res.readings=foldRows(res.readings,s.readings);
  res.recovery=foldRows(res.recovery,s.recovery);
  for (const k of s.excluded) {
    if (!oldKeys.has(k) || (restoringFresh && referenceKeys.has(k))) res.excluded.push(k);
  }
  for (const [d,sig] of Object.entries(s.confirmed)) if (!res.confirmed[d]) res.confirmed[d]=sig;
  for (const i of s.issues) if (!res.issues.some(j=>j.message===i.message)) res.issues.push({...i});
}
export function mergeBook(local,imported,usePlan,today) {
  const res=structuredClone(local), s=imported.state;
  const restoringFresh=usePlan && imported.fullPlan && !Object.keys(local.confirmed).length &&
    local.readings.every(r=>referenceKeys.has(keyOf(r)) || isCorrectedReading(r));
  mergeHistory(res,s,restoringFresh);
  if (usePlan && imported.hasPlan) {
    if (imported.fullPlan) {
      res.settings=structuredClone(s.settings);res.off=structuredClone(s.off);res.extra=structuredClone(s.extra);
    } else {
      for(const k of imported.settingsFields) res.settings[k]=structuredClone(s.settings[k]);
    }
  }
  seed(res,today);
  return checkState(res);
}
export function repairBase(storage,today) {
  const legacy=readLegacy(legacyValues(storage),today),copies=localCopies(k=>storage.getItem(k));
  const latest=copies.find(Boolean);
  const s=latest?mergeCopies(structuredClone(latest),copies):legacy;
  if (latest) mergeHistory(s,legacy);
  seed(s,today);return checkState(s);
}
export function addReading(state,input,today) {
  const r=reading(input);
  check(r.date<=today,'En aflæsning kan ikke ligge i fremtiden.');
  check(!isCorrectedReading(r),'Batteritesten daterer 115.758 km til 17. eller 18. november 2026.');
  const active=analyze(state,today).rows;
  const earlier=active.filter(o=>o.date<r.date).at(-1), later=active.find(o=>o.date>r.date);
  const same=active.filter(o=>o.date===r.date), top=same.at(-1);
  check(!earlier || r.km>=earlier.km,'Kilometerstanden er lavere end en tidligere aflæsning.');
  check(!later || r.km<=later.km,'Kilometerstanden er højere end en senere aflæsning.');
  if (r.phase==='start') {
    const opening=same.find(o=>o.opening || o.phase==='start');
    check(!opening || opening.km===r.km,'Der er allerede en anden morgenstand. Afklar den i Historik.');
    check(!same.length || r.km<=same[0].km,'Morgenstanden skal være dagens tidligste kilometerstand.');
  } else {
    check(!top || r.km>=top.km,'En lavere stand samme dag kræver, at fejlindtastningen afklares i Historik.');
  }
  const k=keyOf(r);
  check(!state.excluded.includes(k),'Aflæsningen er udeladt. Medtag den igen under Historik.');
  const old=state.readings.find(o=>keyOf(o)===k);
  if (old?.opening) r.opening=true;
  if (old?.label) r.label=old.label;
  state.readings=foldRows([r],state.readings);
  // A driver-entered later value confirms a sequence, but cannot implicitly settle an existing conflict.
  if (same.length<=1 || state.confirmed[r.date]===same.map(o=>o.km).join(',')) {
    state.confirmed[r.date]=[...new Set([...same.map(o=>o.km),r.km])].sort((a,b)=>a-b).join(',');
  }
}
export function currentReadingConflicts(state,input,today) {
  const r=reading(input);
  check(r.date===today && today>=FIRST,'Kontrollér telefonens dato.');
  const active=activeRows(state);
  const confirmed=active.filter(x=>referenceKeys.has(keyOf(x)) && x.date<=today);
  const baseline=analyze(state,today).baseline;
  const minimum=Math.max(baseline?.km??0,...confirmed.map(x=>x.km));
  check(r.km>=minimum,'Kilometerstanden er lavere end en bekræftet aflæsning på '+minimum.toLocaleString('da-DK')+' km. Kontrollér tallet.');
  return active.filter(x=>x.date>today || x.km>r.km);
}
export function addCurrentReading(state,input,today,allowCorrection=false) {
  const r=reading(input), conflicts=currentReadingConflicts(state,r,today);
  check(!conflicts.length || allowCorrection,'Bekræft bilens aktuelle kilometerstand.');
  excludeRows(state,conflicts,'modstridende aflæsninger er udeladt efter en ny bekræftet kilometerstand. Originalerne er bevaret.');
  const key=keyOf(r),old=state.readings.find(x=>keyOf(x)===key);
  state.excluded=state.excluded.filter(k=>k!==key);
  if(old?.opening)r.opening=true;
  if(old?.label)r.label=old.label;
  state.readings=foldRows([r],state.readings);
  confirmDate(state,today);
  releaseOldIssues(state,today);
}
export function locked(fn) {
  if (navigator.locks?.request) return navigator.locks.request('kilometerwatch-writes',fn);
  // A read/write IndexedDB transaction serializes the synchronous localStorage work across tabs.
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('kilometerwatch-write-lock',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('lock');
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result, tx=db.transaction('lock','readwrite');
      let result, failure;
      tx.objectStore('lock').get(0).onsuccess=()=>{try {result=fn();} catch(e) {failure=e;tx.abort();}};
      tx.oncomplete=()=>{db.close();resolve(result);};
      tx.onabort=tx.onerror=()=>{db.close();reject(failure??tx.error??Error('Lageret kunne ikke åbnes.'));};
    };
  });
}
