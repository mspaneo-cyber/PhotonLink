'use strict';
(()=>{
 const $=id=>document.getElementById(id),S=SonicProtocol;
 let audio=null,playing=null,mic=null,node=null,source=null,muted=null,rx=null,epoch=0,busy=false,listening=false,test=false,received='',phase='send',timer=0,workletReady=false,passed=false;
 let testFloors=[],testCal=[],testPeaks=[],testSamples=[],testN=0,testCount=0,testLen=0;
 const err=(id,v='')=>$(id).textContent=v;
 const badge=(id,v,ok=false)=>{$(id).textContent=v;$(id).classList.toggle('good',ok)};
 const pair=()=>S.PAIRS[Number($('sonicPair').value)];
 const context=()=>{if(!audio||audio.state==='closed'){audio=new (window.AudioContext||window.webkitAudioContext)();workletReady=false;}return audio};
 function update(){
  const n=new TextEncoder().encode($('sonicMessage').value).length,repeats=$('sonicRepeat').checked?2:1;
  $('sonicBytes').textContent=n+' / 128 Б';$('sonicBytes').style.color=n>S.MAX?'#ff9b9b':'';
  $('sonicEstimate').textContent=n&&n<=S.MAX?'≈ '+((S.plan($('sonicMessage').value).length*S.CHIP_MS/1000+.5)*repeats).toFixed(1)+' сек.':'—';
  $('sonicSendButton').disabled=busy||!n||n>S.MAX;$('sonicStopSend').disabled=!busy;
  $('sonicMessage').disabled=busy;$('sonicRepeat').disabled=busy;$('sonicPair').disabled=busy||listening;
  $('sonicTestPlay').disabled=busy||listening;$('sonicTestListen').disabled=listening||busy;$('sonicStopTest').disabled=!busy&&!listening;
  $('sonicStartRx').disabled=listening||busy;$('sonicStopRx').disabled=!listening;
 }
 function stopAll(){
  epoch++;busy=false;listening=false;clearInterval(timer);try{playing?.stop()}catch{}playing=null;
  mic?.getTracks().forEach(t=>t.stop());mic=null;for(const x of [source,node,muted])try{x?.disconnect()}catch{} source=node=muted=null;rx=null;
  badge('sonicBadge','Остановлен');badge('sonicRxBadge','Микрофон выключен');update();
 }
 function draw(db,frequencies){
  const c=$('sonicSpectrum'),g=c.getContext('2d'),w=c.width,h=c.height;g.clearRect(0,0,w,h);
  for(let i=1;i<5;i++){g.strokeStyle='#263647';g.beginPath();g.moveTo(0,i*h/5);g.lineTo(w,i*h/5);g.stroke()}
  db.forEach((v,i)=>{const x=(i+.5)*w/db.length,b=Math.max(2,Math.min(h-32,(v+120)/100*(h-32)));g.fillStyle='#5be6e3';g.fillRect(x-30,h-24-b,60,b);g.fillStyle='#94a8b7';g.font='19px monospace';g.textAlign='center';g.fillText((frequencies[i]/1000).toFixed(1)+' кГц',x,h-5)});
 }
 function diagnostics(k,v){
  if(k==='ready'){badge('sonicRxBadge','Слушаю',true);$('sonicRxHint').textContent='Калибровка завершена. Отправьте текст с другого телефона.';$('sonicStage').textContent='Поиск преамбулы';return;}
  if(k==='signal'){draw(v.db,pair());const i=v.snr[1]>v.snr[0]?1:0;$('sonicFrequency').textContent=v.snr[i]>5?(pair()[i]/1000).toFixed(1)+' кГц':'—';$('sonicLevel').textContent=Math.round(v.snr[i])+' дБ';$('sonicNoise').textContent=v.floor.map(Math.round).join(' / ')+' dBFS';return;}
  if(k==='message'){passed=true;received=v.text;$('sonicReceived').textContent=v.text;$('sonicReceived').classList.add('complete');$('sonicCopy').disabled=false;badge('sonicCrc','CRC OK',true);badge('sonicRxBadge','Сообщение принято',true);$('sonicStage').textContent='Пакет проверен';$('sonicFixed').textContent=v.fixed;$('sonicRxHint').textContent='Текст принят, CRC16 совпала.';err('sonicRxError');return;}
  if(passed)return;
  if(k==='sync'){badge('sonicRxBadge','Синхронизация',true);$('sonicStage').textContent='Преамбула найдена';badge('sonicCrc','CRC ожидается');err('sonicRxError');}
  if(k==='header'){$('sonicStage').textContent='Заголовок: '+v+' Б';$('sonicRxHint').textContent='Принимаю данные…';}
  if(k==='progress'){$('sonicSymbols').textContent=v.bytes+'/'+v.total;$('sonicFixed').textContent=v.fixed;}
  if(k==='error'){$('sonicStage').textContent='Пакет отклонён';badge('sonicCrc','CRC —');err('sonicRxError',v+' · Ожидаю повтор.');}
 }
 function testData(data){
  for(const x of data){testSamples.push(x);if(testSamples.length<testLen)continue;const block=testSamples;testSamples=[];const energies=S.FREQS.map(f=>S.toneEnergy(block,audio.sampleRate,f));testCount++;
    if(testCount<=50){energies.forEach((v,i)=>testCal[i].push(v));if(testCount===50){testFloors=testCal.map(a=>Math.max(1e-12,a.sort((a,b)=>a-b)[Math.floor(a.length*.7)]));badge('sonicTestBadge','Готов к тесту',true);}continue;}
    const ratios=energies.map((e,i)=>10*Math.log10((e+1e-15)/testFloors[i])),best=ratios.indexOf(Math.max(...ratios));
    if(ratios[best]>8){testPeaks[best]=Math.max(testPeaks[best],ratios[best]);}
    if(testCount%5===0){S.FREQS.forEach((f,i)=>{const el=$('frequencyGrid').children[i];el.classList.toggle('heard',testPeaks[i]>8);el.querySelector('small').textContent=testPeaks[i]>8?'+'+Math.round(testPeaks[i])+' дБ':'—';});const ranked=S.PAIRS.map((p,i)=>({i,score:Math.min(...p.map(f=>testPeaks[S.FREQS.indexOf(f)]))})).sort((a,b)=>b.score-a.score);$('sonicRecommendation').textContent=ranked[0].score>8?'Лучшая пара: '+S.PAIRS[ranked[0].i].map(f=>(f/1000).toFixed(1)).join(' / ')+' кГц. Выберите её на обоих телефонах.':'Ожидаю обе частоты одной пары.';}
  }
 }
 async function start(asTest){
  stopAll();const id=epoch;listening=true;test=asTest;passed=false;update();const errorId=asTest?'sonicTestError':'sonicRxError';err(errorId);
  try{
    const ctx=context();await ctx.resume();
    if(ctx.sampleRate/2<=Math.max(...(asTest?S.FREQS:pair())))throw Error('Частота дискретизации недостаточна. Выберите более низкую пару.');
    const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false,channelCount:1},video:false});
    if(id!==epoch){stream.getTracks().forEach(t=>t.stop());return;}mic=stream;source=ctx.createMediaStreamSource(stream);muted=ctx.createGain();muted.gain.value=0;muted.connect(ctx.destination);
    if(asTest){testFloors=[];testCal=S.FREQS.map(()=>[]);testPeaks=S.FREQS.map(()=>0);testSamples=[];testCount=0;testLen=Math.round(ctx.sampleRate*.02);badge('sonicTestBadge','Калибровка…');$('sonicRecommendation').textContent='Тишина 1 секунда…';}
    else{rx=new S.Receiver(ctx.sampleRate,pair(),diagnostics,{sensitivity:Number($('sonicSensitivity').value)});$('sonicStage').textContent='Калибровка шума';$('sonicFixed').textContent='0';$('sonicSymbols').textContent='0';badge('sonicRxBadge','Калибровка…');badge('sonicCrc','CRC —');}
    const consume=d=>{if(id===epoch&&listening){if(asTest)testData(d);else rx?.push(d);}};
    try{if(!ctx.audioWorklet)throw Error('No worklet');if(!workletReady){await ctx.audioWorklet.addModule('./sonic-worklet.js?v=14');workletReady=true;}if(id!==epoch)return;node=new AudioWorkletNode(ctx,'sonic-pcm');node.port.onmessage=e=>consume(e.data);$('sonicEngine').textContent='AudioWorklet · '+ctx.sampleRate+' Гц';}
    catch(e){if(id!==epoch)return;node=ctx.createScriptProcessor(2048,1,1);node.onaudioprocess=e=>consume(e.inputBuffer.getChannelData(0));$('sonicEngine').textContent='PCM fallback · '+ctx.sampleRate+' Гц';}
    source.connect(node);node.connect(muted);mic.getAudioTracks()[0].addEventListener('ended',()=>{if(id===epoch){stopAll();err(errorId,'Микрофон отключён. Включите снова.');}});
  }catch(e){if(id===epoch){stopAll();err(errorId,e.message||'Нет доступа к микрофону.');}}
 }
 async function play(asTest){
  stopAll();const id=epoch;busy=true;update();const errorId=asTest?'sonicTestError':'sonicSendError';err(errorId);
  try{
    const ctx=context();await ctx.resume();if(id!==epoch)return;
    const rate=ctx.sampleRate;let chunks=[];
    if(asTest){for(const f of S.FREQS){const n=Math.round(rate*.35),b=new Float32Array(n);for(let i=0;i<n;i++)b[i]=.10*Math.sin(2*Math.PI*f*i/rate)*Math.min(1,i/(rate*.01),(n-1-i)/(rate*.01));chunks.push(b,new Float32Array(Math.round(rate*.12)));}badge('sonicTestBadge','Тестовый сигнал');}
    else{const data=S.pcm(S.plan($('sonicMessage').value),rate,pair(),.12),repeats=$('sonicRepeat').checked?2:1;for(let i=0;i<repeats;i++)chunks.push(data,new Float32Array(Math.round(rate*.5)));badge('sonicBadge','Передача',true);}
    const length=chunks.reduce((a,b)=>a+b.length,0),buffer=ctx.createBuffer(1,length,rate),out=buffer.getChannelData(0);let offset=0;for(const b of chunks){out.set(b,offset);offset+=b.length;}
    const player=ctx.createBufferSource();playing=player;player.buffer=buffer;player.connect(ctx.destination);const started=ctx.currentTime;player.start();timer=setInterval(()=>{if(id!==epoch)return;const p=Math.min(100,(ctx.currentTime-started)/buffer.duration*100);$('sonicProgress').style.width=p+'%';$('sonicProgressText').textContent=Math.round(p)+'% · '+(buffer.duration*(1-p/100)).toFixed(1)+' с';},100);
    player.onended=()=>{if(id!==epoch)return;clearInterval(timer);playing=null;busy=false;update();badge('sonicBadge','Передача закончена',true);if(asTest)badge('sonicTestBadge','Тест завершён',true);else{$('sonicProgress').style.width='100%';$('sonicProgressText').textContent='Передача завершена. Проверьте приёмник.';}};
  }catch(e){if(id===epoch){stopAll();err(errorId,e.message);}}
 }
 function switchMode(next){stopAll();phase=next;for(const n of ['Send','Receive','Test']){$('sonic'+n).hidden=n.toLowerCase()!==next;$('sonic'+n+'Tab').classList.toggle('active',n.toLowerCase()===next);}}
 S.FREQS.forEach(f=>{const el=document.createElement('div');el.className='freq-cell';el.innerHTML='<strong>'+(f/1000).toFixed(1)+'</strong><small>—</small>';$('frequencyGrid').append(el)});
 $('sonicMessage').oninput=update;$('sonicRepeat').onchange=update;$('sonicPair').onchange=()=>{draw([-120,-120],pair());update()};
 $('sonicSensitivity').oninput=()=>{if(rx)rx.sensitivity=Number($('sonicSensitivity').value);$('sonicSensitivityLabel').textContent=$('sonicSensitivity').value+'× фон'};
 $('sonicSendButton').onclick=()=>play(false);$('sonicStopSend').onclick=stopAll;$('sonicStartRx').onclick=()=>start(false);$('sonicStopRx').onclick=stopAll;$('sonicTestListen').onclick=()=>start(true);$('sonicTestPlay').onclick=()=>play(true);$('sonicStopTest').onclick=stopAll;
 $('sonicCopy').onclick=async()=>{try{await navigator.clipboard.writeText(received);$('sonicCopy').textContent='Скопировано'}catch{err('sonicRxError','Не удалось скопировать.')}};
 $('sonicSendTab').onclick=()=>switchMode('send');$('sonicReceiveTab').onclick=()=>switchMode('receive');$('sonicTestTab').onclick=()=>switchMode('test');
 window.SonicLink={stopAll};update();draw([-120,-120],pair());
})();
