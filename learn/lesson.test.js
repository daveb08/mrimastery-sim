import { test } from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {WEIGHTINGS,labelLut} from '../home/showcase.js';
import {LABELS} from '../phantom/phantom.js';
const read=file=>readFileSync(new URL(file,import.meta.url));
const slice=read('../data/colin27/home-axial-slice.u8.gz');
const html=read('./index.html').toString();
test('the homepage offers both Learn and Explore',()=>{
  const home=read('../index.html').toString();

  const links=[...home.matchAll(/<a [^>]*id="(lesson-one|lesson-two|explore)" href="([^"]+)">([\s\S]*?)<\/a>/g)];
  assert.deepEqual(links.map(([,id,href])=>[id,href]),[
    ['lesson-one','learn/'],['lesson-two','learn/lesson-2/'],['explore','#modules']
  ]);
  assert.match(links[0][3],/Lesson 1 · The MRI Image/);
  assert.match(links[1][3],/Lesson 2 · Inside an MRI Scanner/);
  assert.match(links[2][3],/Browse 7 simulators/);
});
test('Lesson 1 links to Lesson 2 from its header and completion screen',()=>{
  assert.match(html,/<nav aria-label="Main">[\s\S]*?href="lesson-2\/">Lesson 2/);
  assert.match(html.match(/<section id="done"[\s\S]*?<\/section>/)[0],/href="lesson-2\/">Lesson 2 · Inside an MRI Scanner/);
  assert.match(read('./lesson-2/index.html').toString(),/<h1>Inside an MRI Scanner<\/h1>/);
});
test('the markers identify CSF and the contrast matches the lesson',()=>{
  assert.match(html, /<svg id="marks" viewBox="0 0 256 256" aria-hidden="true">/);
  assert.match(html, /id="mark" aria-pressed="true">Hide markers/);
  const raw=gunzipSync(slice);
  const points=[...html.matchAll(/<circle cx="(\d+)" cy="(\d+)"/g)];
  assert.equal(points.length,2);
  for(const [,x,y] of points) assert.equal(raw[256*y+(+x)],LABELS.CSF);
  for(const w of WEIGHTINGS){
    const lut=labelLut(w,{field:'3.0T'});
    for(const tissue of [LABELS.WM,LABELS.GM]) assert.equal(lut[LABELS.CSF]>lut[tissue],w.id==='t2');
  }
});
test('prediction, comparison, retry, feedback and replay with simulated page controls',async t=>{
  const nodes={};
  for(const [,id] of html.matchAll(/ id="([^"]+)"/g)) nodes[id]={id,focus(){},scrollIntoView(){},setAttribute(){},hasAttribute(){return false},value:''};
  const frame=nodes['feedback-form'];
  frame.hidden=true;
  frame.hasAttribute=name=>name==='src' && !!frame.src;
  frame.removeAttribute=name=>delete frame[name];
  nodes['feedback-link'].href=html.match(/id="feedback-link" href="([^"]+)"/)[1].replaceAll('&amp;','&');
  const sections=['predict','quiz','experiment','done'].map(id=>Object.assign(nodes[id],{querySelector:()=>nodes[id]}));
  const samples=[],events=[];
  const canvas={setAttribute(){},getContext:()=>({
    createImageData:()=>({data:new Uint8ClampedArray(256*256*4)}),
    putImageData:frame=>samples.push(frame.data[(118*256+120)*4])
  })};
  globalThis.document={getElementById:id=>nodes[id],querySelector:q=>q==='canvas'?canvas:nodes.mode,querySelectorAll:()=>sections};
  globalThis.window={clarity:(_,event)=>events.push(event)};
  const original=globalThis.fetch;
  globalThis.fetch=async()=>new Response(slice);
  t.after(()=>{globalThis.fetch=original;delete globalThis.document;delete globalThis.window});
  await import('./lesson.js');
  const click=id=>nodes[id].onclick();
  click('unsure'); click('t2'); assert.ok(nodes.check.hidden);
  click('flair'); assert.equal(nodes.check.hidden,false);
  assert.ok(samples[1]>samples[0] && samples[1]>samples[2]);
  click('t2');click('check');
  assert.equal(nodes.mode.textContent,'FLAIR');
  assert.equal(samples.at(-1),samples[2]);
  click('gone');assert.ok(nodes.hint.textContent);
  click('again');assert.equal(nodes.hint.textContent,'');
  click('t1');click('check');
  assert.equal(nodes.mode.textContent,'FLAIR');
  assert.equal(nodes.hint.textContent,'');
  click('signal');assert.equal(nodes.feedback.hidden,false);assert.equal(nodes.done.hidden,false);
  assert.ok(events.includes('ptp01_first_retry') && !events.includes('ptp01_first_correct'));
  assert.ok(events.includes('ptp01_complete'));
  assert.equal(frame.src,undefined);
  let scrolls = 0;
  frame.scrollIntoView = () => {
    assert.equal(frame.hidden, false);
    scrolls++;
  };
  click('give-feedback');
  assert.equal(scrolls, 1);
  const url=new URL(frame.src);
  assert.equal(url.origin,'https://docs.google.com');
  assert.equal(url.searchParams.get('embedded'),'true');
  assert.equal(url.searchParams.get('entry.356725798'),'Lesson 1 - The MRI Image');
  assert.equal(frame.hidden,false);
  click('give-feedback');assert.equal(frame.hidden,true);assert.equal(scrolls,1);
  click('give-feedback');assert.equal(scrolls,2);
  click('repeat');assert.equal(nodes.feedback.hidden,true);assert.equal(nodes.predict.hidden,false);assert.ok(nodes.check.hidden);
  assert.equal(frame.src,undefined);assert.equal(frame.hidden,true);assert.equal(scrolls,2);
});

test('Lesson 2 uses the same feedback form with its own prefill and no initial iframe request',()=>{
  const lesson2=read('./lesson-2/index.html').toString();
  const feedbackURL=page=>new URL(page.match(/id="feedback-link" href="([^"]+)"/)[1].replaceAll('&amp;','&'));
  const url=feedbackURL(lesson2);
  assert.equal(url.origin, 'https://docs.google.com');
  assert.equal(url.pathname, feedbackURL(html).pathname);
  assert.equal(url.searchParams.get('entry.356725798'), 'Lesson 2 - Inside an MRI Scanner');
  const frame=lesson2.match(/<iframe id="feedback-form"[^>]*>/)[0];
  assert.match(frame, /referrerpolicy="no-referrer" hidden/);
  assert.doesNotMatch(frame, /\bsrc=/);
});
