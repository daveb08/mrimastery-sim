// Run from the project root. Offline review with no telemetry.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {WEIGHTINGS,labelLut} from '../home/showcase.js';
const read = path => readFileSync(path,'utf8');
const slice = gunzipSync(readFileSync('data/colin27/home-axial-slice.u8.gz')).toString('base64');
const tables = WEIGHTINGS.map(w=>({...w,values:[...labelLut(w,{field:'3.0T'})]}));
const script = read('learn/lesson.js')
  .replace(/^import .*;/,'const WEIGHTINGS='+JSON.stringify(tables)+';const labelLut=w=>w.values;')
  .replace(/const res = await fetch[\s\S]+? : bytes;/,'const raw=Uint8Array.from(atob("'+slice+'"),c=>c.charCodeAt(0));');
const css = read('shared/brand.css').replace(/@font-face\s*\{[^}]+\}/g,'') + read('learn/lesson.css');
const html=read('learn/index.html')
  .replace(/<link .*?>/g,'').replace(/<script src=.*?<\/script>/,'')
  .replace('<body>','<style>'+css+'</style><body>')
  .replace(/<footer[\s\S]*?<\/footer>/,'<footer class="site-foot">Offline preview · No analytics. Ratings stay in this page unless you send an email.</footer>')
  .replace(/<a href="..\/data\/colin27\/LICENSE".*?<\/a>/,'</p><pre style="white-space:pre-wrap">'+read('data/colin27/LICENSE')+'</pre><p>')
  .replaceAll('href="../','href="https://mriphysicsbench.com/')
  .replace(/<script type="module".*?<\/script>/,()=>'<script>'+script+'</script>');
mkdirSync('qc-out',{recursive:true});
writeFileSync('qc-out/Lesson-1.html',html);
