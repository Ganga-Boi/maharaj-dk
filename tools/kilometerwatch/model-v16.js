// All calendar arithmetic uses civil days. Only the device's local date comes from its clock.
export const GOAL = 22000;
export const LIMIT = 25000;
export const COMMUTE_KM = 44;
const LEAVE_WEEKS = 5;
// The current leave forecast was agreed on 13 December 2026. In later years
// the same five-week allowance starts with the driving year.
const LEAVE_PLAN_FROM = '2026-12-13';
export const FIRST = '2026-11-02';
export const START_KM = 114695;
export const KNOWN = {date: '2026-11-19', km: 115758};
const DAY_MS = 86400000;
export const defaults = () => ({
  workWeek: [0, 1, 2, 3, 4], workKm: COMMUTE_KM, tripKm: 72, usualTrips: 2, shopping: 40, margin: 15
});
export function day(s) {
  if (typeof s !== 'string' || !/^(19|20|21)\d{2}-\d{2}-\d{2}$/.test(s)) throw Error('Ugyldig kalenderdato.');
  const n = Date.parse(s + 'T00:00:00Z') / DAY_MS;
  if (!Number.isInteger(n) || iso(n) !== s) throw Error('Ugyldig kalenderdato.');
  return n;
}
export const iso = n => new Date(n * DAY_MS).toISOString().slice(0, 10);
export const localDate = (d = new Date()) => [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-');
export const weekday = n => ((n + 3) % 7 + 7) % 7; // Monday = 0
export const keyOf = r => r.date + '/' + r.km;
export const order = (a,b) => a.date.localeCompare(b.date) || a.km-b.km;
export const fmt = n => new Intl.NumberFormat('da-DK',{maximumFractionDigits:0}).format(n);
export function dateText(s, year = false, weekdayStyle) {
  return new Intl.DateTimeFormat('da-DK', {timeZone:'UTC', day:'numeric', month:'short', weekday:weekdayStyle, ...(year && {year:'numeric'})}).format(day(s)*DAY_MS);
}
export function yearAt(date) {
  const y = Number(date.slice(0,4)) - (date.slice(5) < '11-02' ? 1 : 0);
  const start = day(y+'-11-02'), end = day((y+1)+'-11-02');
  return {start,end,days:end-start};
}
export function analyze(state, today) {
  const excluded = new Set(state.excluded);
  const rows = state.readings.filter(r=>!excluded.has(keyOf(r))).sort(order);
  const byDate = new Map();
  for (const row of rows) {
    if (!byDate.has(row.date)) byDate.set(row.date,[]);
    byDate.get(row.date).push(row);
  }
  const conflicts = [];
  let high;
  for (const [date, group] of byDate) {
    const signature = group.map(r=>r.km).join(',');
    const openings=group.filter(r=>r.opening || r.phase==='start');
    if (openings.length>1 || (openings.length && openings[0].km!==group[0].km))
      conflicts.push({kind:'opening',date,rows:group});
    else if (group.length>1 && state.confirmed[date]!==signature)
      conflicts.push({kind:'same',date,rows:group,signature});
    const low=group[0], top=group.at(-1);
    if (high && low.km<high.km) conflicts.push({kind:'fall',rows:[high,low]});
    if (!high || top.km>=high.km) high=top;
  }
  const year=yearAt(today), last=rows.at(-1);
  const openingDate=iso(year.start);
  const fixedOpening=openingDate===FIRST?byDate.get(openingDate)?.find(r=>r.km===START_KM && r.opening):null;
  const opening=fixedOpening??byDate.get(openingDate)?.find(r=>r.opening || r.phase==='start');
  const previousEnd=byDate.get(iso(year.start-1))?.at(-1);
  const baseline=opening ?? (previousEnd?.phase==='end' ? previousEnd : null);
  if (opening && previousEnd?.phase==='end' && previousEnd.km!==opening.km) {
    conflicts.push({kind:'boundary',rows:[previousEnd,opening]});
  }
  // Only uncertainty about the measured start or current reading obstructs
  // the annual calculation. In-between readings remain available for review.
  const blockingConflicts=conflicts.filter(c=>{
    if(c.kind==='boundary')return !fixedOpening;
    if(c.kind==='opening') {
      if(c.date===openingDate)return !fixedOpening;
      return c.date===last?.date && state.confirmed[c.date]!==c.rows.map(r=>r.km).join(',');
    }
    if(c.kind==='same')return c.date===last?.date;
    return c.rows[0].km>last?.km || (!fixedOpening && c.rows.some(r=>r===baseline));
  });
  const age=last?day(today)-day(last.date):null;
  const used=baseline && last && last.date>=baseline.date ? last.km-baseline.km : null;
  // Explicit closing readings include the completed day. A partial day or a
  // date-only sample gives a range without inventing its measurement time.
  const elapsed=last?day(last.date)-year.start+(last.phase==='end'?1:0):0;
  const elapsedHi=elapsed+(['mid','unknown'].includes(last?.phase)?1:0);
  const pace=elapsed>0 && used!==null && used>=0 ? used*365.2425/elapsed : null;
  const paceLow=pace!==null?used*365.2425/elapsedHi:null;
  let reason='', needsReading=false;
  if (blockingConflicts.length || state.issues.some(i=>i.block && !i.seen) || (age!==null && age<0))
    reason='Indtast bilens aktuelle kilometerstand for et nyt råd.';
  else if (today<FIRST) reason='Årsperioden begynder 2. november 2026.';
  else if (!baseline) reason='Tilføj en målt startstand for det nye kørselsår i Historik.';
  else {
    if (!last || used===null || (last.date < iso(year.start) && age!==1)) reason='Tilføj en aktuel kilometeraflæsning.';
    else if (age>1) reason='Aflæsningen er '+age+' dage gammel. Indtast kilometerstanden for et nyt råd.';
    else if (last.phase==='unknown' || (age===1 && last.phase!=='end'))
      reason=last.phase==='unknown'?'Sidste måling har kun en dato. Aflæs bilen for at se dit råderum.':'Kørsel efter gårsdagens måling er ukendt. Aflæs bilen for at se dit råderum.';
    needsReading=Boolean(reason);
  }
  return {rows,byDate,conflicts,blockingConflicts,baseline,last,age,used,pace,paceLow,elapsed,elapsedHi,year,reason,needsReading};
}
export function isWorkDate(state,date) {
  return state.settings.workWeek.includes(weekday(day(date))) && !state.off.some(r=>r.from<=date && date<=r.to);
}
function estimatedCommute(scheduled,minuteOfDay) {
  if (!scheduled) return 0;
  if (minuteOfDay===null || minuteOfDay<7*60) return COMMUTE_KM;
  return minuteOfDay<16*60 ? COMMUTE_KM/2 : 0;
}
export function readingForOdometer(state,date,km,now=new Date()) {
  const recorded=state.readings.find(r=>r.date===date && r.km===km);
  if (recorded && recorded.phase!=='unknown') return {...recorded};
  const minuteOfDay=date===localDate(now) ? now.getHours()*60+now.getMinutes() : null;
  const workLeft=estimatedCommute(isWorkDate(state,date),minuteOfDay);
  const booked=state.extra.find(t=>t.date===date)?.km??0;
  const previous=state.readings.findLast(r=>r.date===date && r.km<=km && !state.excluded.includes(keyOf(r)));
  const covered=previous?.phase==='mid' ? previous.booked-previous.extraLeft : 0;
  return {date,km,phase:'mid',workLeft,booked,extraLeft:Math.max(0,booked-covered),minuteOfDay};
}
function costs(state, start, end, partial) {
  const days=Math.max(0,end-start), workWeek=new Set(state.settings.workWeek);
  const off=state.off.map(r=>[day(r.from),day(r.to)]);
  const trips=new Map(state.extra.map(t=>[day(t.date),t.km]));
  let work=0, workDays=0, extra=0, leaveSavings=0;
  for (let d=start;d<end;d++) {
    const normalWorkday=workWeek.has(weekday(d));
    const scheduled=normalWorkday && !off.some(([a,b])=>d>=a && d<=b);
    let normalCommute=normalWorkday?COMMUTE_KM:0;
    let commute=scheduled?COMMUTE_KM:0, booked=trips.get(d)??0;
    if (partial && iso(d)===partial.date) {
      commute=partial.minuteOfDay===undefined ? partial.workLeft : estimatedCommute(scheduled,partial.minuteOfDay);
      normalCommute=partial.minuteOfDay===undefined?commute:estimatedCommute(normalWorkday,partial.minuteOfDay);
      // A plan is the total for the entire date, including the portion already on the odometer.
      booked=Math.max(0,booked-(partial.booked-partial.extraLeft));
    }
    if (normalWorkday && !scheduled) leaveSavings+=Math.max(0,normalCommute-commute);
    if (commute>0) workDays++;
    work+=commute; extra+=booked;
  }
  const shopping=Math.ceil(days*state.settings.shopping/7), margin=Math.ceil(days*state.settings.margin/7);
  return {days,work,workDays,shopping,margin,extra,leaveSavings,total:work+shopping+margin+extra};
}
function vacationPlan(state,year) {
  const end=day(iso(year.end).slice(0,4)+'-09-01');
  const start=Math.max(year.start,day(LEAVE_PLAN_FROM));
  const weekdays=new Set(state.settings.workWeek), eligible=[];
  let registered=0;
  for(let d=year.start;d<end;d++) {
    if(!weekdays.has(weekday(d)))continue;
    if(!isWorkDate(state,iso(d)))registered++;
    else if(d>=start)eligible.push(d);
  }
  const undated=Math.min(eligible.length,Math.max(0,LEAVE_WEEKS*weekdays.size-registered));
  // Undated leave belongs to a forecast, so distribute its allowance across
  // the remaining calendar of workdays from the agreed planning date. An
  // elapsed estimate expires; registered days replace it instead of adding to it.
  const through=d=>eligible.length?Math.floor(undated*eligible.filter(date=>date<d).length/eligible.length):0;
  return {end,undated,daysBetween:(from,to)=>Math.max(0,through(to)-through(from))};
}
function withForecastLeave(cost,daysOff) {
  const saving=daysOff*COMMUTE_KM;
  return {...cost,work:cost.work-saving,workDays:cost.workDays-daysOff,total:cost.total-saving,assumedOffDays:daysOff};
}
export function plan(state, today, period='this') {
  const analysis=analyze(state,today);
  const calendar=calendarPlan(state,analysis.year), now=day(today);
  const budget=rollingBudget(state,now,analysis,0,calendar);
  return periodPlan(state,now,period,analysis,budget,calendar);
}
function calendarPlan(state,year) {
  const vacation=vacationPlan(state,year), full=costs(state,year.start,year.end,null);
  // Work, errands and buffer are reserved for the whole driving year. Undated
  // leave is included in the regular leisure allowance. Dated leave and booked
  // extra driving adjust the allowance in their actual calendar weeks.
  const annualLeisure=Math.max(0,GOAL-full.work-full.leaveSavings-full.shopping-full.margin+vacation.undated*COMMUTE_KM);
  const shareAt=d=>Math.floor(annualLeisure*(d-year.start)/year.days);
  return {vacation,shareAt};
}
function rollingBudget(state,now,a,gap,calendar) {
  const year=a.year, {vacation,shareAt}=calendar;
  const first=now+(a.age===0 && a.last?.phase==='end'?1:0);
  if(a.reason)return {ready:false,first};
  const partial=a.age===0 && a.last.phase==='mid'?a.last:null;
  const reserved=withForecastLeave(costs(state,first,year.end,partial),vacation.daysBetween(Math.max(first,now+1),year.end));
  const spent=a.used+gap, committed=spent+reserved.total;
  const remaining=GOAL-committed, free=Math.max(0,remaining);
  const weeks=[];
  for(let start=first;start<year.end;) {
    const end=Math.min(start-weekday(start)+7,year.end,start<vacation.end?vacation.end:year.end);
    const fixed=costs(state,start,end,partial);
    const standard=Math.max(0,shareAt(end)-shareAt(start)+fixed.leaveSavings-fixed.extra);
    weeks.push({start,end,fun:standard});
    start=end;
  }
  const scheduled=weeks.reduce((sum,w)=>sum+w.fun,0);
  let adjustment=free-scheduled;
  // Apply the measured surplus or deficit once, starting with the earliest
  // available period. All resulting weekly allowances sum to the same pool.
  if(adjustment>=0 && weeks.length)weeks[0].fun+=adjustment;
  else for(const week of weeks) {
    const reduction=Math.min(week.fun,-adjustment);
    week.fun-=reduction;
    adjustment+=reduction;
  }
  return {ready:true,first,partial,committed,reserved,free,balance:remaining-scheduled,
    annualShortfall:Math.max(0,-remaining),weeks};
}
export function overview(state,today) {
  const analysis=analyze(state,today), now=day(today);
  const calendar=calendarPlan(state,analysis.year);
  const provisional=analysis.needsReading && analysis.used!==null && analysis.age>=0 && analysis.age<=3 &&
    analysis.last.date>=iso(analysis.year.start);
  let gap=0;
  if (provisional) {
    // An undated time of day leaves the whole reading day open. No estimate is ever written to history.
    const last=analysis.last, from=day(last.date)+(last.phase==='end'?1:0), days=now-from;
    const missed=costs(state,from,now,last.phase==='mid'?last:null);
    if(days>0) {
      // The missing driving might have used all the leisure allowance offered
      // for those weeks. Carry unused distance forward only after measuring it.
      const earlier=rollingBudget(state,day(last.date),{...analysis,age:0,reason:''},0,calendar);
      const leisure=earlier.weeks.filter(w=>w.start<now && w.end>from).reduce((sum,w)=>sum+w.fun,0);
      gap=missed.total+leisure;
    }
  }
  const basis=provisional?{...analysis,reason:''}:analysis;
  const budget=rollingBudget(state,now,basis,gap,calendar);
  const periods=['this','next','four'].map(period=>periodPlan(state,now,period,basis,budget,calendar));
  const forecast=periodPlan(state,now,'forecast',basis,budget,calendar);
  return {analysis,periods,forecast,budget,provisional,gap};
}
function periodPlan(state,now,period,a,budget,calendar) {
  const y=a.year, {vacation}=calendar;
  const first=budget.first;
  const nextMonday=now-weekday(now)+7;
  const current=period==='this',long=period==='forecast';
  const start=current || long?first:nextMonday;
  const end=long?(start<vacation.end?vacation.end:y.end):
    current?Math.min(nextMonday,y.end):start+(period==='four'?28:7);
  const base={...a,first,start,end,clipped:current && nextMonday>y.end,period};
  if (a.reason) return {...base,ready:false};
  // A full calendar-week budget cannot spend against a driving year without an opening reading.
  if (end>y.end) return {...base,ready:false,reason:'Afventer startstanden for det nye kørselsår '+dateText(iso(y.end))+'.'};
  if (end<=start) return {...base,ready:false,reason:start>=y.end?
    'Afventer startstanden for næste kørselsår.':'Ugens kørsel er afsluttet.'};
  const here=long?withForecastLeave(costs(state,start,end,budget.partial),vacation.daysBetween(Math.max(start,now+1),end)):
    costs(state,start,end,budget.partial);
  const fun=budget.weeks.filter(w=>w.start>=start && w.end<=end).reduce((sum,w)=>sum+w.fun,0);
  const possible=Math.floor(fun/state.settings.tripKm);
  const left=fun-possible*state.settings.tripKm;
  return {...base,ready:true,here,allowed:here.total+fun,fun,possible,left,
    annualShortfall:budget.annualShortfall,assumesMorning:a.age===1};
}
