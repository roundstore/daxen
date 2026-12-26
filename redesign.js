/* Presentation and account-local notification helpers. No network or business-data writes. */
(function(root){
    'use strict';
    const defaults=()=>({price:'all',custom:'',sort:'default'});
    let filters=defaults();
    function catalogGroups(records,status,query,filter=defaults()){
        const groups=[],families=new Map();
        const cap=filter.price==='custom'?Number(filter.custom):filter.price==='all'?Infinity:Number(filter.price);
        for(const [index,p] of records.entries()){
            if(status!=='all'&&(status==='active')===(p.archived===true))continue;
            if(![p.name,p.familyName,p.sku].join(' ').toLowerCase().includes(query))continue;
            if(filter.price!=='all'&&(!Number.isFinite(Number(p.price))||Number(p.price)>cap))continue;
            if(!p.familyId){groups.push([[p,index]]);continue}
            if(!families.has(p.familyId))families.set(p.familyId,[]);
            families.get(p.familyId).push([p,index]);
        }
        groups.push(...families.values());
        if(filter.sort==='asc'||filter.sort==='desc'){
            const direction=filter.sort==='asc'?1:-1;
            const compare=(a,b)=>{const x=Number(a[0].price),y=Number(b[0].price);return Number.isFinite(x)?Number.isFinite(y)?direction*(x-y):-1:Number.isFinite(y)?1:0};
            for(const group of groups)group.sort(compare);
            groups.sort((a,b)=>compare(a[0],b[0]));
        }
        return groups;
    }
    function syncNotices(previous,active,rows,legacyRead=[],now=Date.now()){
        const current=new Map(rows.filter(r=>r.p?.id&&r.key).map(r=>[r.key,r]));
        const before=new Set(active),legacy=new Set(legacyRead);
        let next=previous.slice(),added=0,unreadAdded=0;
        for(const [key,r] of current){
            if(before.has(key))continue;
            const read=legacy.has(key);
            next.push({key,type:r.type,msg:r.msg,productId:String(r.p.id),name:String(r.p.name),at:now,read});
            added++;if(!read)unreadAdded++;
        }
        // Keep unread notifications, plus the latest 150 read items.
        // The active keys are independent of the retained history; an unchanged alert never duplicates.
        let readCount=0;
        next=next.slice().reverse().filter(r=>!r.read||++readCount<=150).reverse();
        const activeKeys=[...current.keys()];
        const changed=added>0||next.length!==previous.length||JSON.stringify(activeKeys)!==JSON.stringify(active);
        return {notices:next,active:activeKeys,changed,unreadAdded};
    }
    const api={catalogGroups,syncNotices,getFilter:()=>({...filters}),resetFilter:()=>{filters=defaults();if(typeof document==='object')paintFilter()},setFilter:f=>{filters={...defaults(),...f};if(typeof document==='object')paintFilter()}};
    if(typeof module==='object'&&module.exports){module.exports=api;return}
    root.DaxenDesign=api;
    const $=id=>document.getElementById(id),reduce=matchMedia('(prefers-reduced-motion: reduce)');
    function paintFilter(){
        const badge=$('catalog-filter-active'),btn=$('catalog-filter-open');
        if(!badge||!btn)return;
        const count=Number(filters.price!=='all')+Number(filters.sort!=='default');
        badge.hidden=!count;badge.textContent=String(count||1);
        const cap=filters.price==='custom'?filters.custom:filters.price;
        btn.title=count?[filters.price!=='all'?Number(cap).toLocaleString('ko-KR')+'원 이하':'',filters.sort==='asc'?'낮은 가격순':filters.sort==='desc'?'높은 가격순':''].filter(Boolean).join(' · '):'판매 가격 필터 및 정렬';
        btn.setAttribute('aria-label',count?'상품 필터 · '+btn.title:'상품 필터');
    }
    function setupFilters(){
        const dialog=$('catalog-filter-sheet'),form=$('catalog-filter-form'),custom=$('catalog-custom-price');
        if(!dialog||!form)return;
        const paintCustom=()=>{
            const show=form.elements['catalog-price-limit'].value==='custom';
            $('catalog-custom-price-label').hidden=!show;custom.disabled=!show;custom.required=show;
        };
        const fill=f=>{
            form.elements['catalog-price-limit'].value=f.price;
            form.elements['catalog-sort'].value=f.sort;custom.value=f.custom;paintCustom();
        };
        $('catalog-filter-open').addEventListener('click',()=>{fill(filters);dialog.showModal()});
        form.addEventListener('change',paintCustom);
        $('catalog-filter-reset').addEventListener('click',()=>{fill(defaults());});
        form.addEventListener('submit',e=>{
            e.preventDefault();if(!form.reportValidity())return;
            api.setFilter({price:form.elements['catalog-price-limit'].value,custom:custom.value,sort:form.elements['catalog-sort'].value});
            renderProducts();document.querySelector('.dx-catalog-scroll')?.scrollTo(0,0);dialog.close();
        });
        paintFilter();
    }
    function setupTheme(){
        const button=$('quick-theme');
        if(!button)return;
        const paint=()=>{
            const dark=document.documentElement.dataset.theme==='dark';
            button.setAttribute('aria-pressed',String(dark));
            button.setAttribute('aria-label',dark?'라이트 모드로 전환':'다크 모드로 전환');
        };
        button.addEventListener('click',()=>{
            setThemePreference(document.documentElement.dataset.theme==='dark'?'light':'dark');paint();
        });
        new MutationObserver(paint).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});paint();
    }
    function setupSheets(){
        for(const b of document.querySelectorAll('[data-sheet-close]'))b.onclick=()=>b.closest('dialog').close();
        $('export-open')?.addEventListener('click',()=>{if(['guest','cloud'].includes(storageMode))$('export-sheet').showModal()});
        for(const id of ['export-excel','export-csv','sxBackup'])$(id)?.addEventListener('click',()=>{$('export-sheet').close()});
        // Reuse the existing report handler, preserving all validation and file contents.
        let reportButton=null,confirmed=false;
        document.addEventListener('click',e=>{
            const b=e.target.closest('#sxExport');if(!b||confirmed)return;
            e.preventDefault();e.stopImmediatePropagation();reportButton=b;$('report-export-sheet').showModal();
        },true);
        $('report-export-confirm')?.addEventListener('click',()=>{
            const b=reportButton;$('report-export-sheet').close();reportButton=null;
            if(!b?.isConnected)return;
            confirmed=true;try{b.click()}finally{confirmed=false}
        });
        for(const sheet of document.querySelectorAll('.dx-bottom-sheet')){
            // A press on the backdrop dismisses the sheet; dragging from its content does not.
            let outside=false;
            sheet.addEventListener('pointerdown',e=>{outside=e.target===sheet&&e.clientY<sheet.getBoundingClientRect().top});
            sheet.addEventListener('click',e=>{if(outside&&e.target===sheet&&e.clientY<sheet.getBoundingClientRect().top&&!(sheet.id==='catalog-register'&&$('catalog-register-submit').disabled))sheet.close();outside=false});
        }
    }
    function setupSticky(){
        const header=document.querySelector('#main-app .topbar');if(!header)return;
        const measure=()=>{if(header.offsetHeight)document.documentElement.style.setProperty('--dx-header-height',header.offsetHeight+'px')};
        if(typeof ResizeObserver==='function')new ResizeObserver(measure).observe(header);
        window.addEventListener('resize',measure,{passive:true});measure();
    }
    function setupRubber(){
        const list=document.querySelector('.dx-catalog-scroll'),section=$('product-section');
        if(!list||!section)return;
        let releaseTimer=0,cleanupTimer=0,distance=0,touchY=null;
        const atEnd=()=>{
            if(section.hidden||!list.getClientRects().length)return false;
            if(list.scrollHeight>list.clientHeight+2)return list.scrollTop+list.clientHeight>=list.scrollHeight-3;
            const sc=document.scrollingElement;
            return !!sc&&sc.scrollTop+sc.clientHeight>=sc.scrollHeight-4;
        };
        const settle=()=>{
            distance=0;list.dataset.rubber='return';list.style.setProperty('--dx-rubber','0px');
            clearTimeout(cleanupTimer);cleanupTimer=setTimeout(()=>{delete list.dataset.rubber;list.style.removeProperty('--dx-rubber')},310);
        };
        const nudge=delta=>{
            if(reduce.matches||delta<=0||!atEnd()||document.querySelector('dialog[open],.modal.is-open'))return;
            clearTimeout(releaseTimer);clearTimeout(cleanupTimer);
            distance=Math.min(26,distance+Math.max(2,delta*.13));list.dataset.rubber='pull';
            list.style.setProperty('--dx-rubber',distance+'px');releaseTimer=setTimeout(settle,100);
        };
        section.addEventListener('wheel',e=>{if(!e.ctrlKey&&Math.abs(e.deltaY)>Math.abs(e.deltaX))nudge(e.deltaY)},{passive:true});
        section.addEventListener('touchstart',e=>{touchY=e.touches.length===1?e.touches[0].clientY:null},{passive:true});
        section.addEventListener('touchmove',e=>{
            if(touchY===null||e.touches.length!==1)return;
            const y=e.touches[0].clientY;nudge(touchY-y);touchY=y;
        },{passive:true});
        for(const event of ['touchend','touchcancel'])section.addEventListener(event,()=>{touchY=null;if(distance){clearTimeout(releaseTimer);settle()}},{passive:true});
        reduce.addEventListener?.('change',()=>{if(reduce.matches)settle()});
    }
    function ringBell(){
        if(reduce.matches)return;
        const bell=$('bell');if(!bell)return;
        bell.classList.remove('dx-bell-ring');void bell.offsetWidth;bell.classList.add('dx-bell-ring');
        setTimeout(()=>bell.classList.remove('dx-bell-ring'),600);
    }
    let celebrationTimer=0;
    function celebrateAccount(accountId,namespace,stillCurrent){
        if(!accountId)return;
        const key='daxen.welcome.v1.'+namespace+'.'+accountId;
        try{if(localStorage.getItem(key))return;localStorage.setItem(key,'1')}catch{return}
        if(reduce.matches)return;
        clearTimeout(celebrationTimer);
        celebrationTimer=setTimeout(()=>{
            if(reduce.matches||!stillCurrent()||document.hidden)return;
            const layer=document.createElement('div');layer.className='dx-celebrate';layer.setAttribute('aria-hidden','true');
            for(let i=0;i<45;i++){
                const p=document.createElement('i');
                const rand=(a,b)=>a+Math.random()*(b-a);
                for(const [k,v] of Object.entries({x:rand(5,95)+'%',w:rand(4,8)+'px',h:rand(5,11)+'px',r:i%4===0?'50%':'1px',tint:['#347aff','#b6d1ff','#f2f7ff','#93abcc'][i%4],time:rand(.9,1.25)+'s',delay:rand(0,.13)+'s',drift:rand(-100,100)+'px',spin:rand(-400,400)+'deg'}))p.style.setProperty('--'+k,v);
                layer.append(p);
            }
            document.body.append(layer);setTimeout(()=>layer.remove(),1500);
        },1150);
    }
    function openProductActions(name,options){
        const sheet=$('product-action-sheet'),list=$('product-action-list');
        $('product-action-name').textContent=name;list.replaceChildren();
        for(const option of options){
            const b=document.createElement('button');b.type='button';b.className='dx-export-option'+(option.danger?' dx-sheet-danger':'');b.textContent=option.label;
            b.addEventListener('click',()=>{sheet.close();option.run()});list.append(b);
        }
        sheet.showModal();
    }
    function setupBrandMotion(){
        for(const stage of document.querySelectorAll(".dx-auth-brand-panel,.dx-welcome")){
            const move=e=>{
                if(reduce.matches||e.pointerType==="touch"||stage.closest(".motion-paused"))return;
                const r=stage.getBoundingClientRect();
                stage.style.setProperty("--dx-parallax-x",((e.clientX-r.left)/r.width-.5)*12+"px");
                stage.style.setProperty("--dx-parallax-y",((e.clientY-r.top)/r.height-.5)*9+"px");
            };
            stage.addEventListener("pointermove",move,{passive:true});
            stage.addEventListener("pointerleave",()=>{stage.style.removeProperty("--dx-parallax-x");stage.style.removeProperty("--dx-parallax-y")});
        }
    }
    Object.assign(api,{ringBell,celebrateAccount,openProductActions});
    document.addEventListener('DOMContentLoaded',()=>{setupFilters();setupTheme();setupSheets();setupSticky();setupRubber();setupBrandMotion()});
})(typeof window==='object'?window:globalThis);
