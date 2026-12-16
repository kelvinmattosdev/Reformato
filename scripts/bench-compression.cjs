const {compressFile}=require('../electron/compression.cjs')
const fs=require('node:fs/promises'), path=require('node:path'), sharp=require('sharp')
const {execFileSync}=require('node:child_process')
async function bench(){
 const dir=await fs.mkdtemp(path.join(require('node:os').tmpdir(),'reformato-bench-'))
 try {
 const width=1920,height=1080, pixels=Buffer.alloc(width*height*3)
 let n=13
 for(let i=0;i<pixels.length;i++){n=(Math.imul(n,1664525)+1013904223)>>>0; pixels[i]=n>>>24}
 const image=sharp(pixels,{raw:{width,height,channels:3}})
 await image.clone().png().toFile(path.join(dir,'sample.png'))
 await image.clone().jpeg({quality:96}).toFile(path.join(dir,'sample.jpg'))
 execFileSync(require('ffmpeg-static'),['-v','error','-f','lavfi','-i','testsrc2=size=1280x720:rate=25:duration=5','-c:v','libx264','-preset','veryfast','-crf','14','-threads','2',path.join(dir,'sample.mp4')])
 for(const [ext,target] of [['png','webp'],['jpg','jpg'],['mp4','mp4'],['png','png']]){
 const file=path.join(dir,'sample.'+ext), size=(await fs.stat(file)).size
 const start=performance.now();let passes=0
 const result=await compressFile(file,{mode:'level',value:'medium'},dir,undefined,e=>{if(e.phase==='encode'&&e.elapsed===undefined)passes++},target)
 console.log(ext,result.output,Math.round(performance.now()-start),'ms',size,'->',result.outputSize,passes)
 if(result.outputSize>size*0.65)throw Error('acima do limite')
 }
 }finally{await fs.rm(dir,{recursive:true,force:true,maxRetries:4})}
}
bench().catch(e=>{console.error(e);process.exitCode=1})
