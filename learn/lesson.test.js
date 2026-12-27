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
  const cards=[...home.matchAll(/<a class="path-choice" id="([^"]+)" href="([^"]+)">([\s\S]*?)<\/a>/g)];
  assert.deepEqual(cards.map(([,id,href])=>[id,href]),[['lesson-one','learn/'],['explore','#modules']]);
  assert.match(cards[0][3],/Start Lesson 1/);
  assert.match(cards[1][3],/Browse 7 simulators/);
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
  nodes.rating.children=[nodes.helpful,nodes.some,nodes.little];
  nodes.helpful.textContent='Yes';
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
  click('signal');assert.equal(nodes.feedback.hidden,false);click('helpful');assert.equal(nodes.done.hidden,false);
  assert.ok(events.includes('ptp01_first_retry') && !events.includes('ptp01_first_correct'));
  assert.ok(events.includes('ptp01_complete') && events.includes('ptp01_rating_helpful'));
  click('repeat');assert.equal(nodes.feedback.hidden,true);assert.equal(nodes.predict.hidden,false);assert.ok(nodes.check.hidden);
});
