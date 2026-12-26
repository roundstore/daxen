(() => {
 const $=id=>document.getElementById(id);
 document.addEventListener('DOMContentLoaded',()=>{
  const screen=$('auth-screen'),toggle=$('preview-motion-toggle'),reduce=matchMedia('(prefers-reduced-motion: reduce)');
  let paused=false;
  const paint=()=>{
    screen.classList.toggle('motion-paused',paused||reduce.matches||document.hidden||screen.classList.contains('hidden'));
    toggle.hidden=reduce.matches;toggle.setAttribute('aria-pressed',String(paused));toggle.setAttribute('aria-label',paused?'애니메이션 재생':'애니메이션 일시정지');toggle.firstElementChild.textContent=paused?'▶':'Ⅱ';
    for(const id of ['show-login','show-signup']){const b=$(id);b.setAttribute('aria-pressed',String(b.classList.contains('active')));}
  };
  toggle.onclick=()=>{paused=!paused;paint()};
  document.addEventListener('visibilitychange',paint);reduce.addEventListener?.('change',paint);
  const observer=new MutationObserver(paint);
  observer.observe(screen,{attributes:true,attributeFilter:['style','class']});
  for(const id of ['show-login','show-signup'])observer.observe($(id),{attributes:true,attributeFilter:['class']});
  paint();
 });
})();
