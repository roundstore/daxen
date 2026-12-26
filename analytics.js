/* DAXEN Analytics V2: read-only, local calculations */
(function(root){
  'use strict';
  const dayStart = (now, offset) => { const d = new Date(now); d.setHours(0,0,0,0); d.setDate(d.getDate()+offset); return +d; };
  function dailyRanges(now=Date.now()){
    const prior=new Date(now);prior.setDate(prior.getDate()-1);
    return {start:dayStart(now,0),end:now+1,previousStart:dayStart(now,-1),previousEnd:Math.min(dayStart(now,0),+prior+1)};
  }
  const validNumber = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
  function returnTotals(sale, now=Date.now()) {
    let quantity=0,refund=0,restock=0;
    const entries=sale.returns===undefined?[]:sale.returns;
    if(!Array.isArray(entries))throw Error('반품 기록 형식 오류');
    const ids=new Set(), sold=Number(sale.quantity),price=Number(sale.salePrice);
    if(entries.length&&(!Number.isSafeInteger(sold)||sold<1||!validNumber(sale.salePrice)||price<0||!validNumber(sale.createdAt)))throw Error('원본 판매 기록 오류');
    for(const r of entries){
      if(!r||typeof r.id!=='string'||!r.id||ids.has(r.id)||!Number.isSafeInteger(r.quantity)||r.quantity<1||!validNumber(r.refund)||typeof r.refund!=='number'||r.refund<0||r.refund>r.quantity*price+1e-7||typeof r.restock!=='boolean'||!Number.isFinite(r.createdAt)||r.createdAt<Number(sale.createdAt)||r.createdAt>now)throw Error('반품 기록 오류');
      ids.add(r.id);quantity+=r.quantity;refund+=r.refund;if(r.restock)restock+=r.quantity;
      if(quantity>sold||refund>sold*price+1e-7)throw Error('반품 가능 수량 또는 환불 금액 초과');
    }
    return {quantity,refund,restock,entries};
  }
  function saleEvents(sales,now=Date.now()) {
    const events=[];
    for(const s of sales){
      if(!s)continue;
      const totals=returnTotals(s,now);
      const cost=validNumber(s.costSnapshot)&&Number(s.costSnapshot)>=0?Number(s.costSnapshot):null;
      events.push({...s,kind:'sale',quantity:Number(s.quantity),revenue:Number(s.quantity)*Number(s.salePrice),profit:cost===null?null:Number(s.quantity)*(Number(s.salePrice)-cost),stockDelta:-Number(s.quantity)});
      for(const r of totals.entries)events.push({id:r.id,saleId:s.id,productId:s.productId,productName:s.productName,kind:'return',createdAt:r.createdAt,quantity:-r.quantity,revenue:-r.refund,profit:r.restock?(cost===null?null:-r.refund+r.quantity*cost):-r.refund,stockDelta:r.restock?r.quantity:0,refund:r.refund});
    }
    return events;
  }
  function analyze(products, salesHistory, options = {}) {
    const now = options.now ?? Date.now();
    const targetDays = options.targetDays ?? 30;
    const leadTimeDays = options.leadTimeDays ?? 0;
    const safetyDays = options.safetyDays ?? 0;
    if (![leadTimeDays,safetyDays].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=365)) throw new Error('Invalid replenishment options');
    if (!Array.isArray(products) || !Array.isArray(salesHistory) || !Number.isFinite(now) || !Number.isSafeInteger(targetDays) || targetDays < 1 || targetDays > 365) throw new Error('Invalid analytics input');
    // Completed local calendar days only; today is excluded from trend and forecast.
    const end = dayStart(now,0), start7 = dayStart(now,-7), start14 = dayStart(now,-14), start30 = dayStart(now,-30);
    const groups = new Map(); let invalidRecords = 0;
    const productIds = new Set(products.map(p=>p.id));
    for (const s of salesHistory) {
      if (!s || !validNumber(s.createdAt) || Number(s.createdAt)<=0 || Number(s.createdAt)>now || !Number.isSafeInteger(Number(s.quantity)) || Number(s.quantity)<=0 || !validNumber(s.salePrice) || Number(s.salePrice)<0 || !Number.isFinite(Number(s.quantity)*Number(s.salePrice))) { invalidRecords++; continue; }
      const key = s.productId; if (!productIds.has(key)) { invalidRecords++; continue; } if (!groups.has(key)) groups.set(key,[]); groups.get(key).push(s);
    }
    const rows = products.map(p => {
      const records = groups.get(p.id) || [];
      let quantity=0,revenue=0,knownGrossProfit=0,missingCostRecords=0,recent7=0,previous7=0,recent30=0,first=Infinity;
      const sellingDays = new Set();
      for(const s of records){
        const q=Number(s.quantity), t=Number(s.createdAt);
        const events=saleEvents([s],now);
        for(const e of events){quantity+=e.quantity;revenue+=e.revenue;if(e.profit!==null)knownGrossProfit+=e.profit;else missingCostRecords++;}
        first=Math.min(first,t);
        if(t>=start7 && t<end) recent7+=q;
        if(t>=start14 && t<start7) previous7+=q;
        if(t>=start30 && t<end){ recent30+=q; sellingDays.add(dayStart(t,0)); }
      }
      const archived=p.archived===true, stock=validNumber(p.stock)&&Number(p.stock)>=0?Number(p.stock):null;
      // Conservative heuristic: at least 30 days since first recorded sale and 3 distinct selling days.
      const enough=dayStart(first,0)<=start30 && sellingDays.size>=3;
      const dailyAverage=enough?recent30/30:null;
      const daysUntilStockout=!archived && stock!==null ? (stock===0?0:dailyAverage>0?stock/dailyAverage:null):null;
      const suggestedRestock=!archived && stock!==null && dailyAverage!==null ? Math.max(0,Math.ceil(dailyAverage*(targetDays+leadTimeDays+safetyDays)-stock)):null;
      const trendPercent=dayStart(first,0)<=start14 && previous7>0?(recent7-previous7)/previous7*100:null;
      const dailyAverage7=dayStart(first,0)<=start7?recent7/7:null;
      const demandDirection=trendPercent===null?'unknown':trendPercent>=20?'increasing':trendPercent<=-20?'decreasing':'stable';
      const stockoutDate=daysUntilStockout===null?null:new Date(now+daysUntilStockout*86400000).toISOString();
      const reorderPoint=dailyAverage===null||archived?null:Math.ceil(dailyAverage*(leadTimeDays+safetyDays));
      const reorderPriority=archived?'archived':stock===null?'unknown':stock===0?'critical':daysUntilStockout!==null&&daysUntilStockout<=leadTimeDays?'critical':reorderPoint!==null&&stock<=reorderPoint?'high':stock<=(options.limit??5)?'high':!enough?'insufficient_data':daysUntilStockout<=7?'high':suggestedRestock>0?'medium':'low';
      const risk=archived?'archived':stock===null?'unknown':stock===0?'out_of_stock':stock<=(options.limit??5)||(daysUntilStockout!==null&&daysUntilStockout<=7)?'low_stock':!enough?'insufficient_data':'normal';
      return {productId:p.id,name:p.name,archived,stock,quantity,revenue,knownGrossProfit,grossProfit:missingCostRecords?null:knownGrossProfit,missingCostRecords,recent7,previous7,recent30,trendPercent,demandDirection,dailyAverage,dailyAverage7,daysUntilStockout,stockoutDate,suggestedRestock,reorderPoint,reorderPriority,risk,forecastStatus:archived?'archived':enough?'estimated':'insufficient_data'};
    });
    return {version:'2.0.0',asOf:new Date(now).toISOString(),targetDays,leadTimeDays,safetyDays,invalidRecords,products:rows};
  }
  // Workspace analytics: complete calendar periods, actual historical cost snapshots.
  function workspace(products, sales, inventory=[], options={}) {
    const now=options.now??Date.now(), end=dayStart(now,0), start7=dayStart(now,-7), start14=dayStart(now,-14), start30=dayStart(now,-30);
    const base=analyze(products,sales,options), ids=new Set(products.map(p=>p.id));
    const validSale=s=>s&&ids.has(s.productId)&&validNumber(s.createdAt)&&Number(s.createdAt)>0&&Number(s.createdAt)<=now&&Number.isSafeInteger(Number(s.quantity))&&Number(s.quantity)>0&&validNumber(s.salePrice)&&Number(s.salePrice)>=0&&Number.isFinite(Number(s.quantity)*Number(s.salePrice));
    const validSales=sales.filter(validSale), records=saleEvents(validSales,now), badProductIds=new Set(sales.filter(s=>s&&!validSale(s)).map(s=>s.productId)), groups=new Map(), movements=new Map();
    for(const s of records){if(!groups.has(s.productId))groups.set(s.productId,[]);groups.get(s.productId).push(s);}
    for(const h of inventory){if(!h||!ids.has(h.productId))continue;if(!movements.has(h.productId))movements.set(h.productId,[]);movements.get(h.productId).push(h);}
    const aggregate=(arr,from=-Infinity,to=Infinity)=>{
      let quantity=0,revenue=0,profit=0,missing=0,count=0,soldQuantity=0,returnedQuantity=0,refund=0;
      for(const s of arr){const t=Number(s.createdAt);if(t<from||t>=to)continue;quantity+=s.quantity;revenue+=s.revenue;count++;if(s.profit!==null)profit+=s.profit;else missing++;
        if(s.kind==='return'){returnedQuantity-=s.quantity;refund+=s.refund;}else soldQuantity+=Number(s.quantity);
      }
      return {quantity,revenue,profit:missing?null:profit,missing,count,soldQuantity,returnedQuantity,refund,margin:missing||revenue<=0?null:profit/revenue*100};
    };
    const change=(cur,prev,covered)=>covered&&cur!==null&&prev!==null&&prev>0?(cur-prev)/prev*100:null;
    const first=records.reduce((min,s)=>Math.min(min,Number(s.createdAt)),Infinity);
    const covered14=first<start7&&first<=start14, covered30=first<=start30;
    const daily=dailyRanges(now), today=aggregate(records,daily.start,daily.end), yesterday=aggregate(records,daily.previousStart,end), yesterdaySameTime=aggregate(records,daily.previousStart,daily.previousEnd), week=aggregate(records,start7,end), prevWeek=aggregate(records,start14,start7), month=aggregate(records,start30,end), all=aggregate(records);
    // Turnover is a unit-based approximation, not accounting inventory turnover.
    // Require at least one dated event by the start and reconcile the reconstructed balance.
    function averageStock(p,arr,inv){
      if(!validNumber(p.baseStock)||!validNumber(p.stock)||Number(p.baseStock)<0||Number(p.stock)<0)return null;
      if(badProductIds.has(p.id))return null;
      if(inv.some(h=>!validNumber(h.createdAt)||Number(h.createdAt)<=0||Number(h.createdAt)>now||!['in','out'].includes(h.type)||!Number.isSafeInteger(Number(h.quantity))||Number(h.quantity)<=0))return null;
      const events=[...inv.map(h=>({t:Number(h.createdAt),d:Number(h.quantity)*(h.type==='in'?1:-1)})),...arr.map(s=>({t:Number(s.createdAt),d:s.stockDelta}))].sort((a,b)=>a.t-b.t);
      if(!events.length||events[0].t>start30)return null;
      let balance=Number(p.baseStock), weighted=0,last=start30;
      for(const ev of events){if(ev.t>=start30&&last<end){const until=Math.min(ev.t,end);weighted+=balance*(until-last);last=until;}balance+=ev.d;if(balance<0)return null;}
      if(last<end)weighted+=balance*(end-last);
      return balance===Number(p.stock)?weighted/(end-start30):null;
    }
    const preliminary=base.products.map((row,i)=>{
      const p=products[i],arr=groups.get(row.productId)||[], inv=movements.get(row.productId)||[], monthly=aggregate(arr,start30,end), today=aggregate(arr,end,now+1);
      const firstSale=arr.reduce((m,s)=>Math.min(m,Number(s.createdAt)),Infinity);
      const firstEvent=inv.reduce((m,h)=>validNumber(h.createdAt)&&Number(h.createdAt)>0?Math.min(m,Number(h.createdAt)):m,firstSale);
      const average=averageStock(p,arr,inv);
      return {...row,monthly,today,margin:row.grossProfit===null||row.revenue<=0?null:row.grossProfit/row.revenue*100,coverage30:firstEvent<=start30,averageStock:average,turnover:average>0?monthly.soldQuantity/average:null};
    });
    const active=preliminary.filter(p=>!p.archived), eligible=active.filter(p=>p.coverage30&&p.monthly.count>0&&p.monthly.margin!==null);
    // Explicit editable-in-code heuristics: above/equal median sales and 20% gross margin.
    const sorted=eligible.map(p=>p.monthly.quantity).sort((a,b)=>a-b),n=sorted.length;
    const median=n?(sorted[Math.floor((n-1)/2)]+sorted[Math.floor(n/2)])/2:null;
    const qualified=new Set(eligible);
    const rows=preliminary.map(p=>{
      let grade='unknown',advice='30일 기록과 실제 판매 원가가 쌓이면 평가할 수 있어요.';
      if(p.archived){grade='archived';advice='판매 종료 상품입니다. 과거 실적만 참고하세요.';}
      else if(p.coverage30&&p.monthly.soldQuantity===0&&p.stock>0){grade='stagnant';advice='최근 30일간 판매 기록이 없습니다. 노출, 가격, 수요를 점검하세요.';}
      else if(qualified.has(p)){
        const highVolume=p.monthly.quantity>=median,highMargin=p.monthly.margin>=20;
        grade=highVolume?(highMargin?'excellent':'risk'):(highMargin?'potential':'weak');
        advice={excellent:'판매량과 마진이 좋습니다. 재고 소진 여부를 확인하세요.',potential:'마진은 양호합니다. 노출과 판매 전환을 점검하세요.',risk:'판매량은 양호하지만 마진이 낮습니다. 원가와 비용을 검토하세요.',weak:'판매량과 마진이 낮습니다. 가격, 원가와 판매 전략을 점검하세요.'}[grade];
      }
      return {...p,grade,advice};
    });
    const chart=Array.from({length:30},(_,i)=>{const from=dayStart(now,i-29),to=dayStart(now,i-28);return {date:from,...aggregate(records,from,to)};});
    const low=rows.filter(p=>!p.archived&&p.stock!==null&&p.stock<=(options.limit??5));
    const avgTotal=active.reduce((s,p)=>s+(p.averageStock??0),0);
    return {...base,products:rows,today,yesterday,yesterdaySameTime,week,prevWeek,month,all,covered14,covered30,median,low,chart,weekRevenueChange:change(week.revenue,prevWeek.revenue,covered14),weekProfitChange:change(week.profit,prevWeek.profit,covered14),weekMarginChange:covered14&&week.margin!==null&&prevWeek.margin!==null?week.margin-prevWeek.margin:null,turnover:active.length&&active.every(p=>p.averageStock!==null)&&avgTotal>0?active.reduce((s,p)=>s+p.monthly.soldQuantity,0)/avgTotal:null};
  }
  function shopData(feed,now=Date.now()){
    const check=x=>{if(!x)throw Error('주문과 재고 기록이 일치하지 않습니다. 서버 시각과 반품 내역을 확인하세요.')};
    const valid=(n,min=0)=>Number.isSafeInteger(n)&&n>=min;
    const id=(shop,key)=>'online:'+shop+':'+key;
    const items=new Map(),orders=new Map(),changes=new Map(),seen=new Set(),sales=[];
    check(feed.shops>0);
    for(const p of feed.items){
      const key=id(p.shop,p.sku);
      check(p.sku&&p.shop&&!items.has(key)&&valid(p.stock)&&valid(p.cost));
      items.set(key,{id:key,name:p.sku+' · 온라인',sku:p.sku,auto:true,cost:p.cost,stock:p.stock,baseStock:null,archived:false});
    }
    for(const o of feed.orders){
      const key=id(o.shop,o.oid);
      check(!orders.has(key)&&valid(o.qty,1)&&valid(o.price,1)&&valid(o.at_ms,1)&&o.at_ms<=now&&valid(o.qty*o.price));
      orders.set(key,o);
    }
    for(const e of feed.changes){
      const key=id(e.shop,e.oid),eid=id(e.shop,e.eid);
      check(!seen.has(eid)&&orders.has(key)&&['cancel','return'].includes(e.kind)&&valid(e.at_ms,1)&&e.at_ms>=orders.get(key).at_ms&&e.at_ms<=now);
      seen.add(eid);
      if(!changes.has(key))changes.set(key,[]);
      changes.get(key).push(e);
    }
    for(const [key,o] of orders){
      const p=items.get(id(o.shop,o.sku)),adj=changes.get(key)||[],cancel=o.status==='cancelled';
      check(cancel?adj.length===1&&adj[0].kind==='cancel':adj.every(e=>e.kind==='return'));
      if(cancel||['shortage','unknown_sku'].includes(o.status)){
        check(!o.returned&&!o.restored&&(cancel||!adj.length));continue;
      }
      check(p&&valid(o.cost)&&o.status===(o.returned===o.qty?'returned':o.returned?'partial':'applied'));
      const sale={id:key,productId:p.id,productName:p.name,auto:true,memo:o.oid,quantity:o.qty,salePrice:o.price,costSnapshot:o.cost,createdAt:o.at_ms,
        returns:adj.map(e=>({id:id(e.shop,e.eid),quantity:e.qty,createdAt:e.at_ms,refund:e.qty*o.price,restock:e.restock}))};
      const t=returnTotals(sale,now);check(t.quantity===o.returned&&t.restock===o.restored);
      sales.push(sale);
    }
    return {products:[...items.values()],sales};
  }
  function dateKey(time=Date.now()){
    const d=new Date(time);return [String(d.getFullYear()).padStart(4,'0'),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  }
  function dateScope(key,now=Date.now()){
    const today=dateKey(now);
    if(!key||key===today)return {key:today,now,historical:false};
    if(!/^\d{4}-\d{2}-\d{2}$/.test(key)||key<'1900-01-01'||key>today)throw Error('조회 날짜 오류');
    const d=new Date(key+'T00:00:00');
    if(!Number.isFinite(+d)||dateKey(d)!==key)throw Error('조회 날짜 오류');
    d.setDate(d.getDate()+1);return {key,now:+d-1,historical:true};
  }
  function salesAsOf(sales,now){
    return sales.filter(s=>s&&+s.createdAt<=now).map(s=>({...s,returns:Array.isArray(s.returns)?s.returns.filter(r=>r&&+r.createdAt<=now):s.returns}));
  }
  const api=Object.freeze({dateKey,dateScope,salesAsOf,shopData,analyze,workspace,returnTotals,saleEvents,dailyRanges});
  if(typeof module==='object' && module.exports) module.exports=api; else root.DaxenAnalytics=api;
})(typeof globalThis!=='undefined'?globalThis:this);
