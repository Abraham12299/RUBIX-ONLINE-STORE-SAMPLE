/* RUBIX — shared accessibility layer. Drop into any app with:
   <script src="../a11y.js" defer></script>
   Theme-agnostic: bigger text, high contrast, read-aloud. Each phone remembers its choice. */
(function(){
  if(window.__rbxA11y) return; window.__rbxA11y=1;
  var D=document, H=D.documentElement, LS=null;
  try{ LS=window.localStorage; }catch(e){}
  var g=function(k){ try{return LS&&LS.getItem(k);}catch(e){return null;} };
  var s=function(k,v){ try{ LS&&LS.setItem(k,v); }catch(e){} };

  var css=
   '.rbxa-big body{zoom:1.14}.rbxa-bigger body{zoom:1.30}'
  +'.rbxa-hc body{filter:contrast(1.32) brightness(1.04)}'
  +'#rbxaFab{position:fixed;right:14px;bottom:14px;z-index:2147483000;min-height:50px;border-radius:30px;border:2px solid #111;background:#fff;color:#111;font:800 15px/1 system-ui,-apple-system,sans-serif;padding:0 16px;display:flex;align-items:center;gap:8px;box-shadow:0 4px 18px rgba(0,0,0,.3);cursor:pointer}'
  +'#rbxaFab .i{display:grid;place-items:center;width:25px;height:25px;border-radius:50%;background:#111;color:#fff;font-size:14px}'
  +'#rbxaP{position:fixed;right:14px;bottom:74px;z-index:2147483000;background:#fff;color:#111;border:2px solid #111;border-radius:18px;padding:15px 15px 4px;width:min(290px,92vw);box-shadow:0 10px 34px rgba(0,0,0,.32);display:none;font:400 15px/1.3 system-ui,-apple-system,sans-serif}'
  +'#rbxaP.on{display:block}#rbxaP h3{font:800 16px/1 system-ui;margin:0 0 12px}'
  +'#rbxaP .l{font:700 12px/1 system-ui;opacity:.7;margin:0 0 7px}#rbxaP .rbxg{margin-bottom:13px}'
  +'#rbxaP .seg{display:flex;gap:6px}#rbxaP .seg b{flex:1;min-height:44px;display:grid;place-items:center;border:2px solid #111;border-radius:11px;font-weight:800;cursor:pointer;background:#fff;color:#111}'
  +'#rbxaP .seg b:nth-child(2){font-size:19px}#rbxaP .seg b:nth-child(3){font-size:23px}'
  +'#rbxaP .w{display:block;width:100%;min-height:46px;border:2px solid #111;border-radius:11px;font-weight:800;cursor:pointer;background:#fff;color:#111;font-family:system-ui}'
  +'#rbxaP .on2{background:#111;color:#fff}';
  var style=D.createElement('style'); style.textContent=css; H.appendChild(style);

  var sz=g('rbxa-size'); if(sz==='big'||sz==='bigger') H.classList.add('rbxa-'+sz);
  if(g('rbxa-hc')==='1') H.classList.add('rbxa-hc');

  var fab=D.createElement('button');
  fab.id='rbxaFab'; fab.type='button'; fab.setAttribute('aria-label','Accessibility options');
  fab.innerHTML='<span class="i" aria-hidden="true">A</span>Accessibility';
  var p=D.createElement('div');
  p.id='rbxaP'; p.setAttribute('role','dialog'); p.setAttribute('aria-label','Accessibility');
  p.innerHTML='<h3>Accessibility</h3>'
   +'<div class="rbxg"><p class="l">Text size</p><div class="seg" id="rbxaSz"><b data-s="">A</b><b data-s="big">A+</b><b data-s="bigger">A++</b></div></div>'
   +'<div class="rbxg"><p class="l">Contrast</p><button type="button" class="w" id="rbxaHc">High contrast</button></div>'
   +'<div class="rbxg"><p class="l">Read aloud</p><button type="button" class="w" id="rbxaRd">\u25B6 Read this screen</button></div>';

  function cur(){ return H.classList.contains('rbxa-bigger')?'bigger':H.classList.contains('rbxa-big')?'big':''; }
  function mark(){
    [].forEach.call(p.querySelectorAll('#rbxaSz b'),function(b){ b.className=(b.getAttribute('data-s')===cur())?'on2':''; });
    var hc=D.getElementById('rbxaHc'); hc.className='w'+(H.classList.contains('rbxa-hc')?' on2':'');
  }
  var reading=false;
  function stop(){ try{speechSynthesis.cancel();}catch(e){} reading=false; var r=D.getElementById('rbxaRd'); if(r) r.innerHTML='\u25B6 Read this screen'; }

  function wire(){
    mark();
    fab.addEventListener('click',function(){ p.classList.toggle('on'); });
    D.getElementById('rbxaSz').addEventListener('click',function(e){
      var b=e.target.closest('b'); if(!b) return;
      H.classList.remove('rbxa-big','rbxa-bigger');
      var v=b.getAttribute('data-s'); if(v) H.classList.add('rbxa-'+v);
      s('rbxa-size',v); mark();
    });
    D.getElementById('rbxaHc').addEventListener('click',function(){
      var on=H.classList.toggle('rbxa-hc'); s('rbxa-hc',on?'1':'0'); mark();
    });
    D.getElementById('rbxaRd').addEventListener('click',function(){
      if(!('speechSynthesis' in window)) return;
      if(reading){ stop(); return; }
      var t=[];
      [].forEach.call(D.querySelectorAll('h1,h2,h3,p,li,legend,label'),function(n){
        if(n.closest('#rbxaP')) return;
        if(n.offsetParent===null) return;          // skip hidden views
        var x=(n.innerText||n.textContent||'').trim();
        if(x && x.length<200) t.push(x);
      });
      var text=t.join('. ').replace(/\s+/g,' ').trim().slice(0,1400);
      if(!text) return;
      try{ speechSynthesis.cancel(); var u=new SpeechSynthesisUtterance(text); u.onend=stop; speechSynthesis.speak(u); reading=true; D.getElementById('rbxaRd').innerHTML='\u25A0 Stop'; }catch(e){}
    });
  }
  function add(){ if(!D.body){ return setTimeout(add,40); } H.appendChild(fab); H.appendChild(p); wire(); }
  add();
})();
