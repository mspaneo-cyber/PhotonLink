(function(root){
  const MAX=128, CHIP_MS=30, BLOCK_MS=5, PHASES=CHIP_MS/BLOCK_MS;
  const PAIRS=[[18000,19000],[17000,18000],[19000,19800]];
  const FREQS=[17000,18000,19000,19800];
  const SYNC=Array.from('1101001011100001011001110010110100011101',Number);
  const TRAIN=Array.from({length:16},(_,i)=>i%2);
  function crc16(bytes){let crc=65535;for(const b of bytes){crc^=b<<8;for(let i=0;i<8;i++)crc=((crc<<1)^((crc&32768)?0x1021:0))&65535;}return crc;}
  function hamming(n){const b=[0,0,(n>>3)&1,0,(n>>2)&1,(n>>1)&1,n&1,0];b[0]=b[2]^b[4]^b[6];b[1]=b[2]^b[5]^b[6];b[3]=b[4]^b[5]^b[6];b[7]=b.slice(0,7).reduce((a,v)=>a^v,0);return b;}
  function unham(a){const b=a.slice(),s=(b[0]^b[2]^b[4]^b[6])|((b[1]^b[2]^b[5]^b[6])<<1)|((b[3]^b[4]^b[5]^b[6])<<2),p=b.reduce((x,v)=>x^v,0);if(s&&!p)throw Error('Двойная ошибка FEC');if(p)b[s?s-1:7]^=1;return {n:(b[2]<<3)|(b[4]<<2)|(b[5]<<1)|b[6],fixed:p};}
  function encodeByte(b){const a=hamming(b>>4),c=hamming(b&15);return a.flatMap((v,i)=>[v,c[i]]);}
  function decodeByte(bits){const a=unham(bits.filter((_,i)=>!(i%2))),b=unham(bits.filter((_,i)=>i%2));return {byte:(a.n<<4)|b.n,fixed:a.fixed+b.fixed};}
  function packet(text){const b=[...new TextEncoder().encode(text)];if(!b.length||b.length>MAX)throw Error('Введите 1–128 байт текста.');const p=[b.length,...b],c=crc16(p);return [...p,c>>8,c&255];}
  function plan(text){return [...TRAIN,...SYNC,...packet(text).flatMap(encodeByte)];}
  function decodePacket(b){if(b.length!==b[0]+3||!b[0]||b[0]>MAX)throw Error('Длина пакета');const p=b.slice(0,-2);if(crc16(p)!==((b.at(-2)<<8)|b.at(-1)))throw Error('CRC не совпадает');return new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(p.slice(1)));}
  function toneEnergy(pcm,rate,f){let re=0,im=0;const k=2*Math.PI*f/rate,cs=Math.cos(k),sn=Math.sin(k);let c=1,s=0;for(let i=0;i<pcm.length;i++){const x=pcm[i];re+=x*c;im+=x*s;const nc=c*cs-s*sn;s=s*cs+c*sn;c=nc;}return 4*(re*re+im*im)/(pcm.length*pcm.length);}
  class Phase {
    constructor(emit){this.emit=emit;this.reset();}
    reset(){this.hist=[];this.lock=false;this.bits=[];this.bytes=[];this.fixed=0;this.quiet=0;}
    feed(bit,valid){
      if(!this.lock){this.hist.push(valid?bit:-1);if(this.hist.length>SYNC.length)this.hist.shift();if(this.hist.length===SYNC.length&&this.hist.reduce((n,x,i)=>n+(x===SYNC[i]),0)>=SYNC.length-2){this.lock=true;this.bits=[];this.bytes=[];this.fixed=0;this.emit('sync');}return;}
      this.quiet=valid?0:this.quiet+1;if(this.quiet>8){this.emit('error','Сигнал пропал');this.reset();return;}
      this.bits.push(bit);if(this.bits.length!==16)return;
      try{const b=decodeByte(this.bits);this.bits=[];this.bytes.push(b.byte);this.fixed+=b.fixed;
        if(this.bytes.length===1){if(!b.byte||b.byte>MAX)throw Error('Заголовок не распознан');this.emit('header',b.byte);}
        this.emit('progress',{bytes:this.bytes.length,total:this.bytes[0]+3,fixed:this.fixed});
        if(this.bytes.length===this.bytes[0]+3){const text=decodePacket(this.bytes);this.emit('message',{text,fixed:this.fixed});this.reset();}
      }catch(e){this.emit('error',e.message);this.reset();}
    }
  }
  class Receiver{
    constructor(rate,pair,emit=()=>{},opts={}){this.rate=rate;this.pair=pair;this.emit=emit;this.exactN=rate*BLOCK_MS/1000;this.n=Math.round(this.exactN);this.buf=new Float32Array(Math.ceil(this.exactN));this.pos=0;this.count=0;this.recent=[];this.floors=pair.map(()=>1e-10);this.cal=pair.map(()=>[]);this.calBlocks=opts.calibrate===false?0:200;this.sensitivity=opts.sensitivity||3;this.phases=Array.from({length:PHASES},(_,i)=>new Phase((k,v)=>this.event(k,v,i)));this.lastMessage=null;this.lastAt=-Infinity;this.errors=0;this.locked=0;}
    event(k,v,i){if(k==='message'){if(v.text!==this.lastMessage||this.count-this.lastAt>12000){this.lastMessage=v.text;this.lastAt=this.count;this.emit(k,v);}return;}if(k==='error'){this.errors++;if(!this.phases.some((p,j)=>j!==i&&p.lock))this.emit('error',v);return;}this.emit(k,v);}
    push(data){for(let i=0;i<data.length;i++){this.buf[this.pos++]=data[i];if(this.pos===this.n){this.pos=0;this.block();this.n=Math.round((this.count+1)*this.exactN)-Math.round(this.count*this.exactN);}}}
    block(){const e=this.pair.map(f=>toneEnergy(this.buf.subarray(0,this.n),this.rate,f));this.count++;
      if(this.count<=this.calBlocks){e.forEach((v,i)=>this.cal[i].push(v));if(this.count===this.calBlocks){this.floors=this.cal.map(a=>Math.max(1e-12,a.sort((a,b)=>a-b)[Math.floor(a.length*.7)]));this.emit('ready');}return;}
      // Slowly track quieter background, never adapt upward to an active tone.
      e.forEach((v,i)=>{if(v<this.floors[i]*2)this.floors[i]=Math.max(1e-12,this.floors[i]*.995+v*.005);});
      const snr=e.map((v,i)=>v/(this.floors[i]+1e-12));this.recent.push({e,snr});if(this.recent.length>3)this.recent.shift();
      if(this.count%10===0)this.emit('signal',{db:e.map(x=>10*Math.log10(x+1e-15)),snr:snr.map(x=>10*Math.log10(x+1e-12)),floor:this.floors.map(x=>10*Math.log10(x))});
      if(this.recent.length<3)return;
      const score=[0,1].map(i=>this.recent.reduce((s,x)=>s+Math.log1p(x.snr[i]),0));
      const bit=score[1]>score[0]?1:0;const valid=this.recent.some(x=>x.snr[bit]>this.sensitivity)&&Math.abs(score[0]-score[1])>.15;
      this.phases[this.count%PHASES].feed(bit,valid);
    }
  }
  function pcm(bits,rate,pair,amplitude=.12){const n=Math.round(rate*CHIP_MS/1000),out=new Float32Array(n*bits.length);let phase=0;for(let i=0;i<bits.length;i++)for(let j=0;j<n;j++){phase+=2*Math.PI*pair[bits[i]]/rate;const env=Math.min(1,j/(rate*.002),(n-1-j)/(rate*.002));out[i*n+j]=Math.sin(phase)*amplitude*env;}return out;}
  const api={MAX,CHIP_MS,BLOCK_MS,PAIRS,FREQS,TRAIN,SYNC,crc16,hamming,unham,encodeByte,decodeByte,packet,plan,decodePacket,toneEnergy,Receiver,pcm};root.SonicProtocol=api;if(typeof module!=='undefined')module.exports=api;
})(globalThis);
