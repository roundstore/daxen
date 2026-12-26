/* DAXEN workspace conveniences. Account-scoped, existing storage/validation only. */
(function(root){
 'use strict';
 const $=id=>document.getElementById(id);
 const scope=()=>storageMode+':'+String(currentUser?.id||'')+':'+(DAXEN_TEST?'test':'live');
 const writable=()=>['guest','cloud'].includes(storageMode)&&!(DAXEN_READONLY&&storageMode==='cloud');
 const snapshot=()=>JSON.stringify({products,inventoryHistory,salesHistory});
 const restore=json=>{const d=JSON.parse(json);products=d.products;inventoryHistory=d.inventoryHistory;salesHistory=d.salesHistory};
 const redraw=()=>{renderProducts();renderInventoryHistory();renderSalesHistory()};
 let selecting=false,owner='',selected=new Set(),undo=null,timer=0,busy=false;
 const visible=()=>Array.from(document.querySelectorAll('#product-list input.dx-batch-check'));
 function ensureScope(){
  const next=scope();
  if(next!==owner){owner=next;selecting=false;selected.clear();dismissUndo()}
  return writable();
 }
 function sync(){
  if(!$('dx-batch-toggle'))return;
  const permitted=ensureScope(),on=selecting&&permitted;
  const checks=visible(),ids=new Set(checks.map(el=>el.dataset.id));
  for(const id of selected)if(!ids.has(id))selected.delete(id);
  for(const el of checks){el.hidden=!on;el.checked=selected.has(el.dataset.id);el.disabled=busy}
  $('dx-batch-toggle').hidden=!permitted;
  $('dx-batch-toggle').setAttribute('aria-pressed',String(on));$('dx-batch-bar').hidden=!on;
  $('dx-batch-count').textContent=selected.size+'개 선택';
  const all=$('dx-batch-all');all.checked=checks.length>0&&selected.size===checks.length;all.indeterminate=selected.size>0&&!all.checked;all.disabled=busy||!checks.length;
  const chosen=products.filter(p=>selected.has(p.id));
  for(const [id,disabled] of [['dx-batch-stop',!chosen.some(isActiveProduct)],['dx-batch-resume',!chosen.some(p=>!isActiveProduct(p))],['dx-batch-export',!chosen.length],['dx-batch-delete',!chosen.length]])$(id).disabled=busy||disabled;
 }
 function decorateRow(row,p){
  if(!ensureScope()||!p?.id)return;
  const input=document.createElement('input');input.type='checkbox';input.className='dx-batch-check';input.dataset.id=p.id;
  input.setAttribute('aria-label',p.name+' 선택');input.hidden=!selecting;input.checked=selected.has(p.id);
  input.addEventListener('change',()=>{if(input.checked)selected.add(p.id);else selected.delete(p.id);sync()});
  row.cells[0].append(input);
 }
 function dismissUndo(){clearTimeout(timer);undo=null;$('dx-undo')?.remove()}
 function offerUndo(before,label){
  if(!writable())return;
  dismissUndo();undo={before,after:snapshot(),owner:scope(),expires:Date.now()+10000};
  const box=document.createElement('div');box.id='dx-undo';box.className='dx-undo';box.setAttribute('role','status');
  const message=document.createElement('span');message.textContent=label+' 반영됨 · 10초 동안 취소 가능';
  const button=document.createElement('button');button.type='button';button.textContent='실행 취소';
  const close=document.createElement('button');close.type='button';close.setAttribute('aria-label','닫기');close.textContent='×';
  box.append(message,button,close);document.body.append(box);
  close.onclick=dismissUndo;button.onclick=()=>{
   const u=undo;dismissUndo();
   if(!u||!writable()||u.owner!==scope()||Date.now()>u.expires||snapshot()!==u.after){showToast('이후 변경 사항이 있어 실행 취소할 수 없습니다.','error');return}
   restore(u.before);
   if(!recalculateProductStocks()||!saveAllData()){
    restore(u.after);if(storageMode==='guest')writeGuestData();redraw();showToast('실행 취소 저장 실패 · 기존 상태를 유지했습니다.','error');return;
   }
   redraw();showToast('이전 상태로 되돌렸습니다.');
  };
  timer=setTimeout(dismissUndo,10000);
 }
 async function batch(type){
  if(busy||!ensureScope())return;
  const ids=new Set(selected),identity=scope(),before=snapshot();
  const chosen=products.filter(p=>ids.has(p.id)&&(type==='delete'||(type==='stop'?isActiveProduct(p):!isActiveProduct(p))));
  if(!chosen.length)return;
  const keys=new Set(chosen.map(p=>p.id));
  if(keys.size!==chosen.length||products.filter(p=>keys.has(p.id)).length!==keys.size){showToast('중복 상품 식별자가 있어 작업할 수 없습니다.','error');return}
  const label=type==='delete'?'상품 삭제':type==='stop'?'판매 종료':'판매 재개';
  busy=true;sync();
  try{
   const records=inventoryHistory.filter(h=>keys.has(h.productId)).length+salesHistory.filter(h=>keys.has(h.productId)).length;
   if(!await daxenConfirm(chosen.length+'개 상품을 '+label+' 처리할까요? '+(type==='delete'?'관련 기록 '+records+'건도 삭제됩니다.':'기존 기록은 유지됩니다.')))return;
   if(type==='delete'&&records&&!await daxenConfirm('최종 확인: 판매 및 재고 기록도 삭제되며 통계가 변경됩니다. 계속할까요?'))return;
   if(identity!==scope()||!writable()||snapshot()!==before){showToast('목록이 변경되었습니다. 다시 선택해 주세요.','error');return}
   if(type==='delete'){
    products=products.filter(p=>!keys.has(p.id));inventoryHistory=inventoryHistory.filter(h=>!keys.has(h.productId));salesHistory=salesHistory.filter(h=>!keys.has(h.productId));
   }else products=products.map(p=>keys.has(p.id)?{...p,archived:type==='stop',archivedAt:type==='stop'?new Date().toISOString():null}:p);
   if(!recalculateProductStocks()||!saveAllData()){restore(before);if(storageMode==='guest')writeGuestData();redraw();showToast('저장 실패 · 이전 상태를 유지했습니다.','error');return}
   selected.clear();redraw();offerUndo(before,chosen.length+'개 '+label);
  }finally{busy=false;sync()}
 }
 function exportSelection(){
  if(!ensureScope())return;
  const chosen=products.filter(p=>selected.has(p.id));if(!chosen.length)return;
  const rows=[['상품명','SKU','판매가','원가','현재 재고','판매 상태'],...chosen.map(p=>[p.name,p.sku||'',p.price,p.cost,p.stock,isActiveProduct(p)?'판매 중':'판매 종료'])];
  downloadBlob('DAXEN_선택상품_'+new Date().toISOString().slice(0,10)+'.csv',new Blob(['\uFEFF',rows.map(row=>row.map(csvEscape).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  showToast(chosen.length+'개 상품을 내보냈습니다.');
 }
 const fields=['catalog-name','catalog-price','catalog-cost','catalog-stock'];
 const draftKey=()=> 'daxen.draft.v1.'+scope();
 const hasDraft=v=>v.some((x,i)=>i===3?x!==''&&x!=='0':x!=='');
 function paintDraft(active=false,restored=false){
  if(!$('dx-draft-status'))return;
  $('dx-draft-status').textContent=active?(restored?'✓ 작성 중이던 내용 복구':'✓ 이 탭에 임시 저장됨'):'';
  $('dx-draft-discard').hidden=!active;
 }
 function saveDraft(){
  if(!writable())return;
  try{const values=fields.map(id=>$(id).value);if(hasDraft(values))sessionStorage.setItem(draftKey(),JSON.stringify(values));else sessionStorage.removeItem(draftKey());paintDraft(hasDraft(values))}catch{paintDraft()}
 }
 function restoreDraft(){
  if(!writable())return;
  try{const values=JSON.parse(sessionStorage.getItem(draftKey())||'null');if(Array.isArray(values)&&values.length===fields.length&&values.every(v=>typeof v==='string')&&hasDraft(values)){fields.forEach((id,i)=>$(id).value=values[i]);$('catalog-single-form').oninput?.();paintDraft(true,true)}else paintDraft()}catch{paintDraft()}
 }
 function clearDraft(){try{sessionStorage.removeItem(draftKey())}catch{}paintDraft()}
 function clearGuestDraft(){
  try{for(const key of ['test','live'])sessionStorage.removeItem('daxen.draft.v1.guest::'+key)}catch{}
  if(owner.startsWith('guest:')){selected.clear();selecting=false;dismissUndo()}
 }
 let loads=0;
 function loading(active){
  loads=Math.max(0,loads+(active?1:-1));const screen=$('auth-screen');if(!screen)return;
  screen.setAttribute('aria-busy',String(loads>0));
  let layer=$('dx-auth-loading');
  if(loads>0&&!layer){layer=document.createElement('div');layer.id='dx-auth-loading';layer.setAttribute('role','status');layer.innerHTML='<div>계정 데이터 불러오는 중…</div><div class="dx-skeleton-cards" aria-hidden="true"><i></i><i></i><i></i></div>';($('auth-message')?.parentElement||screen).append(layer)}
  if(!loads)layer?.remove();
 }
 function sampleChart(){
  if(storageMode!=='guest')return;
  const dlg=$('dx-sample-chart');if(!dlg||dlg.open)return;
  const graph=$('dx-sample-plot');graph.replaceChildren();
  const values=[0,42000,0,129000,68000,0,95000];
  dlg.showModal();suite.plot(graph,values,i=>i+1+'일',v=>formatMoney(v),$('dx-sample-hint'),'revenue',{mode:'cumulative'});
 }
 document.addEventListener('DOMContentLoaded',()=>{
  $('dx-batch-toggle')?.addEventListener('click',()=>{if(!ensureScope())return;selecting=!selecting;selected.clear();sync()});
  $('dx-batch-all')?.addEventListener('change',e=>{selected.clear();if(e.target.checked)visible().forEach(el=>selected.add(el.dataset.id));sync()});
  for(const [id,type] of [['dx-batch-stop','stop'],['dx-batch-resume','resume'],['dx-batch-delete','delete']])$(id)?.addEventListener('click',()=>batch(type));
  $('dx-batch-export')?.addEventListener('click',exportSelection);
  $('dx-draft-discard')?.addEventListener('click',()=>{clearDraft();$('catalog-single-form').reset();$('catalog-single-form').oninput?.()});
  $('dx-sample-close')?.addEventListener('click',()=>$('dx-sample-chart').close());
  document.addEventListener('keydown',e=>{
   if(e.isComposing||e.repeat)return;
   if((e.ctrlKey||e.metaKey)&&!e.altKey&&e.key.toLowerCase()==='k'&&$('main-app')?.classList.contains('is-active')&&!document.querySelector('dialog[open],.modal.is-open')){e.preventDefault();$('finder')?.focus()}
   if(e.key==='Escape'&&!document.querySelector('dialog[open],.modal.is-open'))closeFloats();
  });
 });
 root.DaxenBatch={decorateRow,sync,offerUndo,restoreDraft,saveDraft,clearDraft,clearGuestDraft,loading,sampleChart};
})(window);
