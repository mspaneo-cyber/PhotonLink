(function(root){
const MAX=128;
const ALPHABET='абвгдеёжзийклмнопрстуфхцчшщъыьэюяАБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯabcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ .,!?:;-\n012'.slice(0,128);
function crc16(bytes){let crc=0xffff;for(const b of bytes){crc^=b<<8;for(let i=0;i<8;i++)crc=((crc<<1)^((crc&0x8000)?0x1021:0))&65535;}return crc;}
function pack7(chars){let acc=0,n=0,out=[];for(const c of chars){acc=(acc<<7)|ALPHABET.indexOf(c);n+=7;if(n>=8){n-=8;out.push((acc>>n)&255);}}if(n)out.push((acc<<(8-n))&255);return out;}
function unpack7(data,count){let acc=0,n=0,out='';for(const b of data){acc=(acc<<8)|b;n+=8;while(n>=7&&out.length<count){n-=7;const c=ALPHABET[(acc>>n)&127];if(c===undefined)throw Error('Некорректный символ');out+=c;}}if(out.length!==count)throw Error('Некорректная длина');return out;}
function packet(text,fast=true){const b=new TextEncoder().encode(text);if(!b.length||b.length>MAX)throw Error('Введите от 1 до 128 байт текста.');const chars=Array.from(text);let p;if(fast&&chars.every(c=>ALPHABET.includes(c))&&Math.ceil(chars.length*7/8)<b.length){p=[128|(chars.length-1),...pack7(chars)];}else p=[fast?b.length-1:b.length,...b];const crc=crc16(p);return [...p,crc>>8,crc&255];}
function pulses(text,fast=true){return [1,1,1,1,1,fast?7:4,...packet(text,fast).flatMap(b=>Array.from({length:fast?4:8},(_,i)=>fast?1+((b>>(6-i*2))&3):1+((b>>(7-i))&1)))];}

const TEXT_ALPHABET=' абвгдеёжзийклмнопрстуфхцчшщъыьэюяabcdefghijklmnopqrstuvwxyz0123456789.,';
const RANK=' оеаинтсрвлкмдпуяызьбгчйхжюшцщэфъёetaoinshrdlucmfwypvbgkjqxz';
const WORDS=['привет','приветствую','да','нет','как','дела','спасибо','пожалуйста','хорошо','понял','поняла','ок','все','иду','еду','дома','жду','готов','готово','скоро','сейчас','помощь','пока','доброе','утро','вечер','день','связь','hello','yes','no','ok','thanks','help','ready','wait','good','morning','how','are','you','the','and'];
const END='\0';
function normalize(text){return Array.from(text.toLowerCase().replace(/\s/g,' ')).filter(c=>TEXT_ALPHABET.includes(c)).join('');}
function makeTree(){
 const entries=Array.from(TEXT_ALPHABET,c=>{const r=RANK.indexOf(c);return {token:c,w:r<0?2:Math.round(140/(1+r*.22))};}).concat(WORDS.map((token,i)=>({token,w:Math.max(3,30-Math.floor(i/2))})),[{token:END,w:36}]);
 while((entries.length-1)%3)entries.push({token:null,w:0});
 let seq=0;entries.forEach(n=>n.seq=seq++);
 while(entries.length>1){entries.sort((a,b)=>a.w-b.w||a.seq-b.seq);const children=entries.splice(0,4).sort((a,b)=>b.w-a.w||a.seq-b.seq);entries.push({children,w:children.reduce((a,b)=>a+b.w,0),seq:seq++});}
 const root=entries[0],codes=new Map();function visit(node,path){if(node.children)node.children.forEach((v,i)=>visit(v,[...path,i]));else if(node.token!==null)codes.set(node.token,path);}
 visit(root,[]);return {root,codes};
}
const TEXT_TREE=makeTree();
function textDigits(text){
 const clean=normalize(text);if(!clean.trim()||new TextEncoder().encode(clean).length>MAX)throw Error('Введите от 1 до 128 байт допустимого текста.');
 const n=clean.length,dp=Array(n+1).fill(Infinity),next=Array(n);dp[n]=0;
 for(let i=n-1;i>=0;i--){for(const token of [clean[i],...WORDS]){if(!clean.startsWith(token,i))continue;const code=TEXT_TREE.codes.get(token),cost=code.reduce((a,v)=>a+v+1,0)+dp[i+token.length];if(cost<dp[i]){dp[i]=cost;next[i]=token;}}}
 let digits=[];for(let i=0;i<n;){const token=next[i];digits.push(...TEXT_TREE.codes.get(token));i+=token.length;}
 digits.push(...TEXT_TREE.codes.get(END));const crc=crc16(new TextEncoder().encode(clean));for(let shift=14;shift>=0;shift-=2)digits.push((crc>>shift)&3);return digits;
}
function plan(text,mode='text'){
 if(mode!=='text')return pulses(text,mode==='fast').map(v=>[v,1]);
 const d=textDigits(text),out=[[1,1],[1,1],[1,1],[1,1],[1,1],[10,1]];
 if(d.length%2)d.push(0);
 for(let i=0;i<d.length;i+=2)out.push([d[i]+1,d[i+1]+1]);
 out.push([1,1]);return out;
}
function duration(text,mode,u){return (plan(text,mode).reduce((a,p)=>a+p[0]+p[1],0)+3)*u/1000;}
class Decoder{
 constructor(callback){this.callback=callback;this.reset();}
 reset(){this.last=null;this.start=0;this.pre=[];this.gap=0;this.unit=0;this.fast=false;this.textMode=false;this.onOffset=0;this.offOffset=0;this.firstGap=true;this.node=TEXT_TREE.root;this.text="";this.crcDigits=0;this.crcValue=0;this.readCrc=false;this.len=0;this.count=0;this.compact=false;this.bytes=[];this.byte=0;this.bits=0;}
 textDigit(d,t,on,offset){
 const ratio=(d-offset)/this.unit,symbol=Math.round(ratio);if(symbol<1||symbol>4||Math.abs(ratio-symbol)>.49){this.callback('error','Некорректная длительность светового сигнала');this.reset();this.last=on;this.start=t;return;}
 const v=symbol-1;this.bits+=2;this.callback('bit',this.bits);
 if(this.readCrc){this.crcValue=(this.crcValue<<2)|v;this.crcDigits++;if(this.crcDigits===8){const bytes=new TextEncoder().encode(this.text);if(!bytes.length||crc16(bytes)!==this.crcValue)this.callback('error','CRC не совпадает. Повторите передачу.');else this.callback('message',this.text);this.reset();this.last=on;this.start=t;}return;}
 this.node=this.node.children?.[v];if(!this.node){this.callback('error','Некорректный код');this.reset();this.last=on;this.start=t;return;}
 if(!this.node.children){const token=this.node.token;if(token===END){this.readCrc=true;return;}if(token===null){this.callback('error','Некорректный код');this.reset();this.last=on;this.start=t;return;}this.text+=token;this.node=TEXT_TREE.root;if(new TextEncoder().encode(this.text).length>MAX){this.callback('error','Пакет превышает лимит');this.reset();this.last=on;this.start=t;}}
 }
 feed(on,t){if(this.last===null){this.last=on;this.start=t;return;}if(on===this.last){if(this.unit&&t-this.start>this.unit*(this.textMode?7:(on?6:5))){this.callback('error','Сигнал прерван');this.reset();}return;}
 const d=t-this.start;this.start=t;this.last=on;
 if(on){this.gap=d;if(this.textMode){if(this.firstGap){this.firstGap=false;return;}this.textDigit(d,t,on,this.offOffset);return;}if(this.unit&&(d<this.unit*.30||d>this.unit*2.7)){this.callback('error','Нарушена синхронизация');this.reset();this.last=true;this.start=t;}return;}
 if(!this.unit){
 if(this.pre.length>=4){const a=this.pre.slice(-4).flatMap(x=>[x.d,x.g]);const u=a.sort((a,b)=>a-b)[Math.floor(a.length/2)];const ratio=d/u;const textMode=ratio>=8.5&&ratio<=11.7,fast=ratio>=5.6&&ratio<8.5,legacy=ratio>=2.7&&ratio<5.6;if(u>=170&&u<=1000&&a.every(v=>v>u*.45&&v<u*1.65)&&(textMode||fast||legacy)&&this.gap>u*.35&&this.gap<u*2){this.fast=fast;this.unit=u;this.textMode=textMode;if(textMode){const median=a=>{a.sort((x,y)=>x-y);return (a[1]+a[2])/2;};const mOn=median(this.pre.slice(-4).map(x=>x.d)),mOff=median(this.pre.slice(-4).map(x=>x.g));const calibrated=(d-mOn)/9;this.unit=Math.max(u*.75,Math.min(u*1.25,calibrated));this.onOffset=mOn-this.unit;this.offOffset=mOff-this.unit;}this.callback('sync',Math.round(this.unit),textMode?'text':fast);return;}}
 if(d>=140&&d<=1300&&this.gap>=120&&this.gap<=1500){this.pre.push({d,g:this.gap});if(this.pre.length>4)this.pre.shift();}else this.pre=[];return;}
 if(this.textMode){this.textDigit(d,t,on,this.onOffset);return;}
 const ratio=d/this.unit, symbol=Math.round(ratio);if(symbol<1||symbol>(this.fast?4:2)||Math.abs(ratio-symbol)>.49){this.callback('error','Некорректная длительность импульса');this.reset();this.last=false;this.start=t;return;}
 const width=this.fast?2:1;this.byte=(this.byte<<width)|(symbol-1);this.bits+=width;this.callback('bit',this.bits);
 if(this.bits%8)return;
 this.bytes.push(this.byte);this.byte=0;
 if(this.bytes.length===1){const h=this.bytes[0];this.compact=this.fast&&!!(h&128);this.count=this.fast?(h&127)+1:h;this.len=this.compact?Math.ceil(this.count*7/8):this.count;if(!this.len||this.len>MAX){this.callback('error','Некорректная длина пакета');this.reset();return;}}
 if(this.bytes.length===this.len+3){const p=this.bytes.slice(0,-2);const expected=(this.bytes.at(-2)<<8)|this.bytes.at(-1);if(crc16(p)!==expected)this.callback('error','CRC не совпадает. Повторите передачу.');else{try{const text=this.compact?unpack7(p.slice(1),this.count):new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(p.slice(1)));this.callback('message',text);}catch{this.callback('error','Ошибка декодирования текста');}}this.reset();this.last=false;this.start=t;}
 }
}
root.Photon={MAX,crc16,packet,pulses,normalize,plan,duration,Decoder};if(typeof module!=='undefined')module.exports=root.Photon;
})(globalThis);
