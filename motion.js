(() => {
    'use strict';
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    const active = new Map(), counting = new Map(), last = new Map();
    const $ = id => document.getElementById(id);
    const logo = '<svg viewBox="0 0 100 100" aria-hidden="true"><path class="dx-logo-top" fill="#fff" d="M22 12H53A38 38 0 0 1 91 50H71A18 18 0 0 0 53 32H15Z"/><path class="dx-logo-bottom" fill="#fff" d="M91 50A38 38 0 0 1 53 88H14L27 68H53A18 18 0 0 0 71 50Z"/><path class="dx-logo-blue" fill="#0866ff" d="M12 39h23v23H12z"/></svg>';
    function animate(el, frames, options) {
        if (!el || reduce.matches || document.hidden || !el.animate) return;
        active.get(el)?.cancel();
        const animation = el.animate(frames, options);
        active.set(el, animation);
        const clear = () => { if (active.get(el) === animation) active.delete(el); };
        animation.onfinish = clear; animation.oncancel = clear;
    }
    function fade(el, delay=0) {
        animate(el,[{opacity:.72,transform:'translateY(5px)'},{opacity:1,transform:'none'}],
            {duration:240,delay,easing:'cubic-bezier(.2,.7,.25,1)'});
    }
    function stopCount(el) {
        const frame=counting.get(el); if(frame!=null)cancelAnimationFrame(frame);
        counting.delete(el);el.classList.remove('dx-counting');el.removeAttribute('data-dx-count');el.style.removeProperty('--dx-count-ink');
    }
    function count(el,key,fromZero) {
        if(!el)return;
        const original=el.textContent.trim(), m=original.match(/^(₩\s*)?(-?\d[\d,]*)(원|개|건)?$/);
        if(!m){stopCount(el);return;}
        const target=Number(m[2].replace(/,/g,''));
        if(!fromZero&&counting.has(el)&&last.get(key)===target)return;
        const shown=el.dataset.dxCount?.match(/^(₩\s*)?(-?\d[\d,]*)(원|개|건)?$/);
        const start=fromZero?0:(shown?Number(shown[2].replace(/,/g,'')):(last.get(key)??target));
        stopCount(el);last.set(key,target);
        if(reduce.matches||document.hidden||start===target||!Number.isSafeInteger(target))return;
        el.style.setProperty('--dx-count-ink',getComputedStyle(el).color);
        el.classList.add('dx-counting');
        const begin=performance.now();
        function frame(now){
            if(!el.isConnected||el.textContent.trim()!==original||reduce.matches||document.hidden){stopCount(el);return;}
            const t=Math.min(1,(now-begin)/460), n=Math.round(start+(target-start)*(1-Math.pow(1-t,3)));
            el.dataset.dxCount=(m[1]||'')+n.toLocaleString('ko-KR')+(m[3]||'');
            if(t===1)stopCount(el);else counting.set(el,requestAnimationFrame(frame));
        }
        el.dataset.dxCount=(m[1]||'')+start.toLocaleString('ko-KR')+(m[3]||'');
        counting.set(el,requestAnimationFrame(frame));
    }
    function chart(el){
        animate(el,[{clipPath:'inset(0 100% 0 0)',opacity:.65},{clipPath:'inset(0 0 0 0)',opacity:1}],{duration:560,easing:'cubic-bezier(.2,.7,.25,1)'});
    }
    let dismissIntro=null;
    let current='', shopScope='', previousSalesRows='', previousShopRows='';
    const salesIds=['sale-page-revenue','sale-page-qty','sale-page-refund'];
    function salesNumbers(fromZero=false){
        salesIds.forEach(id=>count($(id),id,fromZero));
    }
    function shopNumbers(fromZero=false){
        const scope=$('shopSource')?.textContent||'';
        if(scope!==shopScope){
            shopScope=scope;
            for(const key of last.keys())if(key.startsWith('shop:'))last.delete(key);
            for(const el of counting.keys())if(el.closest('#shop-section'))stopCount(el);
            previousShopRows='';fromZero=true;
        }
        document.querySelectorAll('#shopNumbers article strong').forEach((el,i)=>count(el,'shop:metric:'+i,fromZero));
        count($('shopSkuCount'),'shop:sku-count',fromZero);
        const visibleKeys=new Set();
        document.querySelectorAll('#shopItems .shopLine').forEach(row=>{
            const [sku,qty]=row.querySelectorAll('strong');
            if(!sku||!qty)return;
            const key='shop:stock:'+sku.textContent;
            visibleKeys.add(key);
            // Off-screen inventory rows stay static; do not queue hundreds of animations.
            const rect=row.getBoundingClientRect();
            if(rect.bottom>0&&rect.top<innerHeight)count(qty,key,fromZero);
            else {stopCount(qty);const n=Number(qty.textContent.replace(/개|,/g,''));if(Number.isFinite(n))last.set(key,n);}
        });
        for(const key of last.keys())if(key.startsWith('shop:stock:')&&!visibleKeys.has(key))last.delete(key);
    }
    function observeUpdates(){
        if(!$('main-app'))return;
        const observer=new MutationObserver(()=>{
            for(const el of counting.keys())if(!el.isConnected)stopCount(el);
            if(current==='sales-section'){
                salesNumbers();
                const list=$('sales-history'), signature=list?.textContent||'';
                if(previousSalesRows!==signature){previousSalesRows=signature;fade(list);}
            }else if(current==='shop-section'){
                shopNumbers();
                const list=$('shopOrders'), signature=list?.textContent||'';
                if(previousShopRows!==signature){previousShopRows=signature;fade(list);}
            }
        });
        [...salesIds,'sales-history','shopNumbers','shopItems','shopOrders','shopSkuCount','shopSource'].forEach(id=>{
            const node=$(id);if(node)observer.observe(node,{childList:true,characterData:true,subtree:true});
        });
    }
    function refresh(fromZero=false){
        if(current==='sales-section'){
            salesNumbers(fromZero);previousSalesRows=$('sales-history')?.textContent||'';
        }else if(current==='shop-section'){
            shopNumbers(fromZero);previousShopRows=$('shopOrders')?.textContent||'';
        }else if(current==='dashboard-section'){
            ['total-sales','month-total-sales','total-profit','low-stock','product-count','lifetime-revenue','lifetime-profit'].forEach(id=>count($(id),id,fromZero));
            chart($('sxGraph'));
        }else if(current==='ai-section'&&!document.querySelector('[data-ai-pane="brief"]')?.hidden){
            document.querySelectorAll('#vKpi article strong').forEach((el,i)=>count(el,'ai-'+i,fromZero));
            chart($('dxai-chart'));
            document.querySelectorAll('#vKpi article, #ai-brief-insight-panel').forEach((el,i)=>{if(i<6)fade(el,i*35);});
        }
    }
    function page(id){
        if(id===current)return;
        current=id;
        for(const el of counting.keys())stopCount(el);
        fade($(id));refresh(true);
    }
    function brief(){
        if(current!=='ai-section')return;
        const pane=document.querySelector('[data-ai-pane]:not([hidden])');
        fade(pane);refresh(true);
    }
    function intro(account=false){
        if(reduce.matches||document.hidden)return;
        if(dismissIntro)return;
        const el=document.createElement('div');el.id='dx-motion-intro';el.setAttribute('aria-hidden','true');
        el.innerHTML='<div class="dx-intro-lockup">'+(document.querySelector('.dx-brand-scene')?'<img class="dx-intro-mark" src="daxen-glass.webp" alt="">':logo)+'<span>DAXEN</span>'+(account?'<small class="dx-entry-success">✓ 로그인 완료</small>':'')+'</div>';document.body.append(el);
        const remove=()=>{el.remove();document.removeEventListener('pointerdown',remove,true);document.removeEventListener('keydown',remove,true);dismissIntro=null;};
        dismissIntro=remove;
        el.addEventListener('animationend',e=>{if(e.target===el)remove();});document.addEventListener('pointerdown',remove,{once:true,capture:true});document.addEventListener('keydown',remove,{once:true,capture:true});setTimeout(remove,2250);
    }
    function clear(){
        for(const el of counting.keys())stopCount(el);
        for(const a of active.values())a.cancel();
        active.clear();dismissIntro?.();
    }
    reduce.addEventListener?.('change',()=>{if(reduce.matches)clear();});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)clear();});
    window.DaxenMotion={page,refresh,brief,fade,intro};
    document.addEventListener('DOMContentLoaded',()=>{
        if(!$('main-app')&&$('preview-form'))intro();
        if($('main-app'))observeUpdates();
        const activeSection=[...document.querySelectorAll('#dashboard-section,#shop-section,#ai-section,#product-section,#sales-section,#inventory-section')].find(el=>!el.hidden);
        if(activeSection)page(activeSection.id);
    });
})();

