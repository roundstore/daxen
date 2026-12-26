/* Account-scoped shop snapshots. Never writes to user_data or the shop database. */
(function(root){
 'use strict';
 const empty=()=>({products:[],sales:[]});
 const A=()=>root.DaxenAnalytics;
 const $=id=>document.getElementById(id);
 let api,feed=null,mode='none',owner=null,epoch=0,busy=false,auto=true,timer=null,controller=null,lastSuccess=null,failures=0,notice='';
 const holds=o=>['shortage','unknown_sku'].includes(o.status);
 const labels={applied:'판매 완료',partial:'부분 반품',returned:'전량 반품',cancelled:'취소 완료',shortage:'재고 부족',unknown_sku:'SKU 미등록'};
 const node=(tag,value='',cls='')=>{const el=document.createElement(tag);el.textContent=value;if(cls)el.className=cls;return el;};
 const stop=()=>{if(timer!==null)clearTimeout(timer);timer=null;};
 function state(){
   if(!api)return;
   const account=api.getAccount(),guest=api.isGuest(),live=mode==='live',demo=mode==='demo';
   const text=busy?'조회 중':failures?'조회 실패 · 마지막 성공값 유지':live?(auto?'자동 조회 · 30초':'자동 조회 중지'):demo?'예시 모드 · 서버 미연결':'연결되지 않음';
   $('shopHealth').textContent=text;$('shopHealth').dataset.state=failures?'warning':live&&auto&&!busy?'ok':'muted';
   $('shopSource').textContent=live?'내 계정 · 자동 주문':demo?'무료체험 · 예시 데이터':'쇼핑몰 연동';
   $('shopConnectionName').textContent=live?'나의 연결 쇼핑몰':demo?'예시 쇼핑몰':'연결되지 않음';
   $('shopBanner').textContent='쇼핑몰 · '+text;
   $('shopTime').textContent=live?'읽기 전용 · 마지막 성공 '+new Date(lastSuccess).toLocaleTimeString('ko-KR'):demo?'예시 주문은 계정에 저장되지 않아요.':'쇼핑몰 연동 준비 후 조회할 수 있어요.';
   $('shopToggle').hidden=live||!account;$('shopToggle').disabled=busy;
   $('shopDemo').hidden=!guest;
   for(const id of ['shopUpdate','shopAuto'])$(id).hidden=!live;
   $('shopDisconnect').hidden=!(live||demo||busy);
   $('shopUpdate').disabled=busy;$('shopAuto').disabled=busy;
   $('shopAuto').textContent=auto?'자동 조회 중지':'자동 조회 시작';$('shopAuto').setAttribute('aria-pressed',String(auto));
   $('shopReset').textContent=demo?'예시 처음으로':'예시 주문 시작';
   for(const id of ['shopCancel','shopReturn','shopBroken','shopHold'])$(id).disabled=!demo;
   if(demo){
      const o=feed.orders;
      $('shopCancel').disabled=o.find(x=>x.oid==='WEB-A2').status==='cancelled';
      $('shopReturn').disabled=$('shopBroken').disabled=o.find(x=>x.oid==='ORDER-A1').status==='returned';
      $('shopHold').disabled=o.some(holds);
   }
   $('shopMsg').textContent=notice||(!account&&!guest?'로그인 후 조회하세요.':'');
 }
 function orders(){
   const list=$('shopOrders'),filter=$('shopFilter').value,search=$('shopSearch').value.trim().toLowerCase();
   const all=feed?.orders||[],matches=all.filter(o=>(!filter||(filter==='hold'?holds(o):filter==='applied'?o.status==='applied':['partial','returned','cancelled'].includes(o.status)))&&(!search||[o.oid,o.sku].some(v=>String(v).toLowerCase().includes(search))));
   $('shopOrderCount').textContent=matches.length+'건 / 전체 '+all.length+'건';list.replaceChildren();
   for(const o of matches){
      const row=node('div','','shopLine'),name=node('div'),money=node('div');
      name.append(node('strong',o.oid),node('small',o.sku+' · '+o.qty+'개 · '+new Date(o.at_ms).toLocaleDateString('ko-KR')));
      money.append(node('strong',holds(o)?'집계 보류':api.money(o.status==='cancelled'?0:(o.qty-o.returned)*o.price)),node('small',o.returned?'재입고 '+o.restored+' · 제외 '+(o.returned-o.restored):'순매출'));
      row.append(name,node('span',labels[o.status],holds(o)?'dxWait':o.status==='applied'?'dxAuto':'dxManual'),money);list.append(row);
   }
   if(!list.children.length)list.append(node('p',search?'검색 결과가 없어요.':'표시할 주문이 없어요.'));
 }
 function draw(data,redraw=true){
   api.onData(data);
   const all=feed?.orders||[],items=feed?.items||[],hold=all.filter(holds).length;
   const recent=all.reduce((last,o)=>!last||o.at_ms>last.at_ms?o:last,null);
   $('shopSkuCount').textContent=items.length+'개';
   $('shopLastOrder').textContent=recent?new Date(recent.at_ms).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
   $('shopAttention').hidden=!hold;
   $('shopAttentionTitle').textContent='확인 필요한 주문 '+hold+'건';
   $('shopAttentionText').textContent='재고 부족 또는 SKU 미등록 주문 · 매출에 미반영';
   const totals=A().workspace(data.products,data.sales,[]).all;
   $('shopNumbers').replaceChildren();
   for(const [k,v] of [['누적 순매출',api.money(totals.revenue)],['매출총이익',api.money(totals.profit)],['순판매량',totals.quantity+'개'],['확인 필요',hold+'건']]){
      const card=node('article');card.append(node('small',k),node('strong',v));$('shopNumbers').append(card);
   }
   $('shopItems').replaceChildren();
   const rows=$('linkedCatalogRows');rows.replaceChildren();
   for(const p of data.products){
      const row=node('div','','shopLine');row.append(node('strong',p.sku),node('strong',p.stock+'개'));$('shopItems').append(row);
      const tr=node('tr');for(const v of [p.sku,p.stock.toLocaleString('ko-KR')+'개',api.money(p.cost)])tr.append(node('td',v));rows.append(tr);
   }
   if(!data.products.length)$('shopItems').append(node('p','연결된 상품이 없어요.'));
   $('linkedCatalog').hidden=mode==='none';
   $('linkedCatalogSource').textContent=(mode==='demo'?'예시 데이터':'서버 조회 전용')+' · '+data.products.length+'개 SKU';
   orders();state();if(redraw)api.redraw();
 }
 function reset(){
   if(!api)return;
   ++epoch;stop();controller?.abort();controller=null;busy=false;auto=true;feed=null;owner=null;mode='none';lastSuccess=null;failures=0;notice='';
   $('shopSearch').value='';$('shopFilter').value='';
   // Clear old account rows immediately, even if an earlier request finishes later.
   draw(empty());
 }
 function schedule(){
   stop();if(mode!=='live'||!auto||busy||document.hidden||owner!==api.getAccount())return;
   timer=setTimeout(()=>{timer=null;void sync()},Math.min(30000*2**failures,120000));
 }
 async function sync(){
   const id=api.getAccount();
   if(!id||busy)return;
   if(mode==='live'&&owner!==id)reset();
   const ticket=++epoch;stop();busy=true;notice='';state();
   const ac=new AbortController();controller=ac;
   const timeout=setTimeout(()=>ac.abort(),15000);
   try{
      let request=api.rpc();if(typeof request.abortSignal==='function')request=request.abortSignal(ac.signal);
      const result=await request;
      if(ticket!==epoch||id!==api.getAccount())return;
      if(result.error)throw Error(result.error.code==='PGRST202'||result.error.code==='42883'?'아직 쇼핑몰 조회 기능이 개통되지 않았어요. 관리자에게 문의하세요.':'쇼핑몰 조회에 실패했어요. 잠시 후 다시 시도하세요.');
      const f=result.data;
      if(!f||f.owner!==id)throw Error('계정이 일치하지 않아 조회를 중단했어요.');
      if(!f.shops)throw Error('이 계정에 연결된 쇼핑몰이 없어요.');
      const data=A().shopData(f);
      if(ticket!==epoch||id!==api.getAccount())return;
      feed=f;owner=id;mode='live';lastSuccess=Date.now();failures=0;draw(data);
   }catch(e){
      if(ticket!==epoch||id!==api.getAccount())return;
      if(mode==='live')failures++;
      notice=ac.signal.aborted?'조회 시간이 초과됐어요. 다시 시도하세요.':e.message||'조회 실패';
   }finally{
      clearTimeout(timeout);
      if(ticket===epoch){busy=false;controller=null;state();schedule();}
   }
 }
 function demo(kind){
   if(!api.isGuest()||api.getAccount())return;
   if(mode!=='demo'&&kind!=='reset')return;
   const next=kind==='reset'?api.exampleFeed():api.exampleChange(feed,kind);
   const data=A().shopData(next);
   mode='demo';feed=next;draw(data);
 }
 function init(options){
   if(api)return;api=options;
   $('shopToggle').onclick=sync;$('shopUpdate').onclick=sync;
   $('shopAuto').onclick=()=>{if(mode!=='live')return;auto=!auto;state();if(auto)void sync();else stop()};
   $('shopDisconnect').onclick=reset;
   $('shopBanner').onclick=$('linkedCatalogOpen').onclick=()=>api.navigate('shop-section');
   $('shopDashboard').onclick=()=>api.navigate('dashboard-section');
   $('shopFilter').onchange=orders;$('shopSearch').oninput=orders;
   $('shopReview').onclick=()=>{$('shopFilter').value='hold';orders()};
   for(const [k,v] of Object.entries({Cancel:'cancel',Broken:'broken',Return:'normal',Hold:'hold',Reset:'reset'}))$('shop'+k).onclick=()=>demo(v);
   document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();else if(mode==='live'&&auto)void sync()});
   reset();
 }
 root.DaxenShop=Object.freeze({init,reset,state});
})(window);
