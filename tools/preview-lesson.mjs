// Run from the project root. Offline review with no telemetry.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {WEIGHTINGS,labelLut} from '../home/showcase.js';
const read = path => readFileSync(path,'utf8');
const slice = gunzipSync(readFileSync('data/colin27/home-axial-slice.u8.gz')).toString('base64');
const tables = WEIGHTINGS.map(w=>({...w,values:[...labelLut(w,{field:'3.0T'})]}));
const script = read('learn/lesson-1/lesson.js')
  .replace(/^import .*showcase.*;/m,'const WEIGHTINGS='+JSON.stringify(tables)+';const labelLut=w=>w.values;')
  .replace(/^import .*progress.*;/m,'const markDone=()=>{};')
  .replace(/const res = await fetch[\s\S]+? : bytes;/,'const raw=Uint8Array.from(atob("'+slice+'"),c=>c.charCodeAt(0));');
const css = read('shared/brand.css').replace(/@font-face\s*\{[^}]+\}/g,'') + read('learn/lesson-1/lesson.css');
const html=read('learn/lesson-1/index.html')
  .replace(/<link .*?>/g,'').replace(/<script src=.*?<\/script>/,'')
  .replace('<body>','<style>'+css+'</style><body>')
  .replace(/<footer[\s\S]*?<\/footer>/,'<footer class="site-foot">Offline preview · No analytics. Feedback requires an internet connection and opens Google Forms.</footer>')
  .replace(/<a href="..\/..\/data\/colin27\/LICENSE".*?<\/a>/,'</p><pre style="white-space:pre-wrap">'+read('data/colin27/LICENSE')+'</pre><p>')
  .replaceAll('href="../../','href="https://mriphysicsbench.com/').replaceAll('href="../','href="https://mriphysicsbench.com/learn/')
  .replace(/<script type="module".*?<\/script>/,()=>'<script>'+script+'</script>');
mkdirSync('qc-out',{recursive:true});
writeFileSync('qc-out/Lesson-1.html',html);

// Preview the actual home page and lesson together, without a server.
const homeTables = WEIGHTINGS.map(w=>({...w,values:[...labelLut(w,{scale:"brain"})]}));
const localModule = (path,names) => 'const {'+names+'}=(()=>{\n'+
  read(path).replace(/^export /gm,'')+'\nreturn {'+names+'};})();\n';
const strip = path => read(path).replace(/^import .*;/gm,'').replace(/^export /gm,'');
const homeScript = localModule('home/bench.js','magnetization,windowMs,clampBench,niceStep')+
  strip('home/benchview.js')+strip('learn/course.js')+strip('learn/progress.js')+
  localModule('shared/fft.js','fft2,fftshift2')+
  'const WEIGHTINGS='+JSON.stringify(homeTables)+';const labelLut=w=>w.values;\n'+
  read('home/showcase.js').slice(read('home/showcase.js').indexOf('export function imageFromLabels')).replace(/^export /gm,'')+
  read('home/home.js').replace(/^import .*;/gm,'')
    .replace(/const res = await fetch[\s\S]+?if \(b.length/,'const b=Uint8Array.from(atob("'+slice+'"),c=>c.charCodeAt(0)); if (b.length');
const domain='https://mriphysicsbench.com/';
const home=read('index.html').replace(/<link .*?>/g,'')
  .replace(/<script src=.*?<\/script>|<!-- Cloudflare Web Analytics -->.*$/gm,'')
  .replace('</head>',()=>'<style>'+read('shared/brand.css').replace(/@font-face\s*\{[^}]+\}/g,'')+read('home/home.css')+'</style></head>')
  .replaceAll('href="learn/lesson-1/"','href="#lesson-1"')
  .replace(/<script type="module" src="home\/home.js"><\/script>/,()=>'<script type="module">'+homeScript+'</script>');
const pages=[home,html.replace('class="site-brand" href="'+domain+'"','class="site-brand" href="#home"')
  .replace('href="'+domain+'#modules"', 'href="#modules"')];
const wrapper = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>MRI Physics Bench · Offline preview</title>
<style>body{margin:0;background:#000}iframe{display:block;width:100%;height:100dvh;border:0}</style>
<iframe title="MRI Physics Bench preview"></iframe><script>
const pages=${JSON.stringify(pages).replaceAll('<','\\u003c')};
const frame=document.querySelector('iframe');
function render() {
  frame.srcdoc = pages[location.hash === '#lesson-1' ? 1 : 0];
}
function scrollHome(hash) {
  const target = frame.contentDocument.getElementById(hash === '#modules' ? 'modules' : 'bench-top');
  target?.focus({preventScroll:true});
  target?.scrollIntoView();
}
frame.onload = () => {
  if (location.hash === '#modules') scrollHome(location.hash);
  frame.contentDocument.addEventListener('click', e => {
    const link = e.target.closest('a[href]');
    if (!link) return;
    const dest = link.getAttribute('href');
    if (link.target === '_blank') return;
    e.preventDefault();
    if (dest === '#lesson-1' || dest === '#modules' || dest === '#home' || dest === './') {
      const hash = dest === './' ? '#home' : dest;
      if (location.hash === hash) scrollHome(hash);
      else location.hash = hash;
    } else if (dest.startsWith('#')) {
      frame.contentDocument.getElementById(dest.slice(1))?.scrollIntoView();
    } else {
      location.assign(new URL(dest, 'https://mriphysicsbench.com/').href);
    }
  });
};
// Keep the same homepage document when navigating between the cards and the list.
window.onhashchange = ({oldURL}) => {
  if (new URL(oldURL).hash === '#lesson-1' || location.hash === '#lesson-1') render();
  else scrollHome(location.hash);
};
render();
</script></html>`;
writeFileSync('qc-out/Home-to-Lesson-1.html',wrapper);
