class SonicPCM extends AudioWorkletProcessor {
  constructor(){super();this.buf=new Float32Array(1024);this.pos=0;}
  process(inputs){const data=inputs[0]?.[0];if(data)for(const x of data){this.buf[this.pos++]=x;if(this.pos===this.buf.length){this.port.postMessage(this.buf,[this.buf.buffer]);this.buf=new Float32Array(1024);this.pos=0;}}return true;}
}
registerProcessor('sonic-pcm',SonicPCM);
