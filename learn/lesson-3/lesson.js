/*
 * Lesson 3, Why Hydrogen? This file draws and wires the page: the labeled brain slice, the three experiments and free
 * exploration, the two quick checks and the feedback form. The numbers and the result sentences are in model.js.
 */
import {markDone} from "../progress.js";
import {WEIGHTINGS, labelLut, imageFromLabels} from "../../home/showcase.js";
import {signal, units, startUnits as startOf, limit as limitOf, amplitude as amplitudeOf, densityMessage, decayMessage, matchMessage, freeMessage} from "./model.js";
const $=id=>document.getElementById(id);
const all=q=>[...document.querySelectorAll(q)];
// The brain image: the same Colin27 slice as Lessons 1 and 2, T2-weighted at 3 T, computed from the tissue labels.
async function drawSlice(){
 const response=await fetch("../../data/colin27/home-axial-slice.u8.gz");
 if(!response.ok)throw Error("Slice unavailable");
 const bytes=new Uint8Array(await response.arrayBuffer());
 const raw=bytes[0]===31?new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()):bytes;
 if(raw.length!==81920||raw.some(x=>x>7))throw Error("Invalid slice");
 const slice=imageFromLabels(raw.subarray(0,65536),labelLut(WEIGHTINGS.find(w=>w.id==="t2"),{field:"3.0T"}));
 const ctx=document.querySelector("canvas").getContext("2d");
 const tmp=document.createElement("canvas");
 tmp.width=tmp.height=256;
 const tc=tmp.getContext("2d"),im=tc.createImageData(256,256);
 slice.forEach((value,i)=>{const v=value*255;im.data.set([v,v,v,255],4*i)});
 tc.putImageData(im,0,0);ctx.drawImage(tmp,96,0,320,320);
}
drawSlice().catch(()=>{document.querySelector("#tour .caption").textContent="The brain image could not be loaded. The labels and the experiment below still work."});
const tissues=[
["Fluid in the ventricles","Each water molecule (H₂O) contains two hydrogen atoms. Water in cerebrospinal fluid retains a strong signal at the echo time used for this T2-weighted image."],
["Fat under the scalp","Fat molecules contain long chains of carbon atoms bonded to hydrogen. Those hydrogen nuclei also produce an MR signal, even though they’re part of fat molecules."],
["The outer layer of the skull","Compact bone contains hydrogen in water and collagen. Much of its signal fades too quickly for this scan to detect. The simulator represents this as a black region."]];
const seen=new Set();
function select(i){
 seen.add(i);
 all("[data-i]").forEach(b=>{const on=+b.dataset.i===i;b.setAttribute("aria-pressed",on);b.classList.toggle("selected",on);b.classList.toggle("visited",seen.has(+b.dataset.i))});
 $("count").textContent="Explore the slice · "+seen.size+" of 3";
 $("name").textContent=tissues[i][0];$("description").textContent=tissues[i][1];
 $("why").hidden=false;
 if(matchMedia("(max-width:900px)").matches)$("parts").scrollIntoView({block:"start"});
}
all("[data-i]").forEach(b=>{b.onclick=()=>select(+b.dataset.i);if(b.tagName.toLowerCase()==="g")b.onkeydown=e=>{if(["Enter"," "].includes(e.key)){e.preventDefault();b.onclick()}}});
all("#predict button").forEach((b,i)=>b.onclick=()=>{
 $("predict").hidden=true;
 $("answer").textContent=["Bone does contain hydrogen. Select Bone to see why so little signal reaches the receiver.","Exactly. Most of the signal from compact bone fades before this scan measures it.","Select Bone and compare it with Fluid. Look for what happens to the signal before the scanner measures it."][i];
});
all("[data-go]").forEach(b=>b.onclick=()=>{const el=$(b.dataset.go);el.focus({preventScroll:true});el.scrollIntoView()});
let mode=-1,frame=0,groups=Array(20).fill(true);
const tasks=[
 "The first step halves B’s count from 20 to 10. Tap any dot in B to remove or restore a group, or move the slider. A stays fixed.",
 "Samples A and B represent two tissues with equal proton density. Both start at 20 signal units. Watch the curves separate as time passes. Each tissue still has 20 proton groups.",
 "The decay rates are the same as in Experiment 2. This time A has 10 groups and B has 20. Move the time slider until the two signals match. Which will be stronger a little later?",
 "A starts with 20 units and retains half. Change B’s proton count and the percentage of its own initial signal that remains at readout."
];
function sample(letter,n,p){
 const initial=mode<=0,decay=mode===1||mode===2,interactive=letter==="B"&&mode===0;
 const s=initial||decay?n:signal(n,p);
 const dots=Array.from({length:20},(_,i)=>interactive?
 '<button aria-label="Proton group '+(i+1)+'" data-dot="'+i+'" aria-pressed="'+groups[i]+'"></button>':
 '<i class="'+(i<n?'on':'')+'"></i>').join('');
 const detail=initial?'':decay?'<div class="sample-meta" id="left'+letter+'">100% signal left</div>':'<div class="measure">Initial signal: '+units(n)+'<br><strong>'+p+'% signal left</strong></div>';
 const color=decay&&letter==="B"?"#ffd480":"#84bcff";
 return '<div><h3>Sample '+letter+'</h3><div class="dots" '+(interactive?'role="group" aria-label="Toggle proton groups in sample B"':'aria-hidden="true"')+'>'+dots+'</div><span id="count'+letter+'">'+n+(n===1?' group':' groups')+'</span>'+detail+'<div class="track"><div id="bar'+letter+'" style="background:'+color+';width:'+s*5+'%"></div></div><span>'+(initial?'Initial MRI signal':decay?'MRI signal':'Measured signal')+'</span><br><b id="value'+letter+'" style="color:'+color+'">'+units(s)+'</b></div>';
}
function density(){
 const n=groups.filter(Boolean).length;
 $("n").value=n;$("num").textContent=n;
 all("[data-dot]").forEach((b,i)=>b.setAttribute("aria-pressed",groups[i]));
 $("countB").textContent=n+(n===1?" group":" groups");
 $("barB").style.width=n*5+"%";$("valueB").textContent=units(n);
 $("result").textContent=densityMessage(n);
}
$("samples").addEventListener("click",e=>{
 const b=e.target.closest("[data-dot]");if(!b||mode!==0)return;
 const i=+b.dataset.dot;groups[i]=!groups[i];density();
});
const startUnits=l=>startOf(l,mode);
const limit=()=>limitOf(mode);
const amplitude=(letter,t)=>amplitudeOf(letter,t,mode);
const X=t=>34+306*t/limit(),Y=s=>160-6.4*s;
const desc2=$("curve").getAttribute("aria-label");
function plot(){
 const c=mode===2;
 $("curve").setAttribute("aria-label",c?"Signal versus time from 0 to 150 ms. A starts at 10 units and decays more slowly than B, which starts at 20. Use the time slider to compare values.":desc2);
 for(const id of ["grid2","ends2"])$(id).style.display=c?"none":"";
 $("grid3").style.display=c?"":"none";
 $("time").max=limit();$("time").step=c?5:1;
 for(const l of ["A","B"])$("line"+l).setAttribute("d",Array.from({length:limit()+1},(_,t)=>(t?"L":"M")+X(t)+" "+Y(amplitude(l,t))).join(" "));
}
$("earlier").onclick=()=>at(Math.max(0,+$("time").value-5));
$("later").onclick=()=>at(Math.min(150,+$("time").value+5));
function at(t){
 $("time").value=t;$("ms").textContent=t+" ms";
 $("cursor").setAttribute("d","M"+X(t)+" 32V160");
 for(const l of ["A","B"]){
  const s=amplitude(l,t);
  $("point"+l).setAttribute("cx",X(t));$("point"+l).setAttribute("cy",Y(s));
  $("bar"+l).style.width=s*5+"%";$("value"+l).textContent=units(s);
  $("left"+l).textContent=Number((100*s/startUnits(l)).toFixed(1))+"% signal left";
 }
 if(mode===2){
  $("earlier").disabled=t===0;$("later").disabled=t===150;
  $("result").textContent=matchMessage(t);
  return;
 }
 $("play").textContent=frame?"Pause":t===100?"Replay":t?"Resume":"Play decay";
 const msg=decayMessage(t);
 if($("result").textContent!==msg)$("result").textContent=msg;
}
function stop(){cancelAnimationFrame(frame);frame=0}
function play(){
 const t=+$("time").value;
 if(frame){stop();at(t);return}
 const start=performance.now()-(t===100?0:t)*65;
 function step(now){
  const m=Math.max(0,Math.min(100,Math.round((now-start)/65)));
  frame=m===100?0:requestAnimationFrame(step);at(m);
 }
 step(performance.now());
}
$("play").onclick=play;
$("zero").onclick=()=>{stop();at(0)};
$("time").oninput=()=>{stop();at(+$("time").value)};
function draw(){
 const n=+$("n").value,p=+$("fraction").value;
 $("num").textContent=n;$("pct").textContent=mode<=1?"":p+"%";
 $("samples").innerHTML=sample("A",startUnits("A"),50)+sample("B",n,p);
 if(mode===-1){$("result").textContent="Select 1 to halve B’s proton count. Before you do, predict how strong B’s initial signal will be.";return}
 if(mode===0){density();return}
 if(mode===1||mode===2){plot();at(0);return}
 $("result").textContent=freeMessage(n,p);
}
function preset(i){
 stop();mode=i;
 const [n,p]=i<0?[20,100]:[[10,100],[20,100],[20,100],[20,50]][i];
 groups=groups.map((_,k)=>k<n);
 $("n").value=n;$("fraction").value=p;
 $("density-control").hidden=$("n").disabled=i!==0&&i!==3;
 $("decay-control").hidden=$("fraction").disabled=i!==3;
 $("decay-panel").hidden=$("time").disabled=i!==1&&i!==2;$("steps").hidden=i!==2;$("play").parentElement.hidden=i===2;
 $("baseline").disabled=i===-1;
 $("legend").textContent=i===2?"The dots show proton groups. The bars show MRI signal at the same instant for both samples. Each percentage refers to that sample’s own starting signal.":i===1?"The bars and moving dots on the curves show signal at the selected time. Playback is slowed down.":"Blue bars compare "+(i<=0?"initial MRI signal":"measured signal at readout")+" on the same scale. These are hypothetical samples.";
 $("taskline").innerHTML=i<0?"<strong>Baseline · Equal samples</strong><br>Immediately after the same 90° RF pulse, both samples have 20 proton groups, equal proton density and 20 units of initial MRI signal.":"<strong>"+["1 · Proton density","2 · Different Signal Decay Rates","3 · Find the Match","Free exploration"][i]+"</strong><br>"+tasks[i];
 all("[data-preset]").forEach(b=>b.setAttribute("aria-pressed",+b.dataset.preset===i));
 $("reset").setAttribute("aria-pressed",i===3);draw();
 if(i===1&&!matchMedia("(prefers-reduced-motion: reduce)").matches)play();
}
all("[data-preset]").forEach(b=>b.onclick=()=>{preset(+b.dataset.preset);if(matchMedia("(max-width:900px)").matches)$("taskline").scrollIntoView({block:"start"})});
$("n").oninput=()=>{if(mode===0){groups=groups.map((_,i)=>i<+$("n").value);density()}else draw()};
$("fraction").oninput=draw;
$("baseline").onclick=()=>preset(-1);
$("reset").onclick=()=>preset(3);preset(-1);
function choices(id,hint,replies){
 const buttons=all("#"+id+" button");
 buttons.forEach((b,i)=>b.onclick=()=>{buttons.forEach(x=>x.setAttribute("aria-pressed",x===b));if(id==="pairs"&&i===2)markDone(3);$(hint).textContent=replies[i]});
}
choices("choices","hint",["Other nuclei can also produce an MR signal. Which nuclei are plentiful in the body?","Correct. Both abundance and sensitivity matter.","Think about the contrast between fluid and skull.","Look at the hydrogen atoms in fat, too."]);
choices("pairs","pair-hint",["Equal proton density means equal counts in equal volumes. Try changing only the fraction remaining.","The comparison keeps the slice fixed. Try the second experiment.","Correct. The two samples can start alike and have different signals left when measured.","Try the same count with different fractions remaining."]);
const intro=["count","name","description"].map(id=>[id,$(id).textContent]);
$("restart").onclick=()=>{
 seen.clear();
 all("[data-i]").forEach(b=>{b.classList.remove("selected","visited");b.setAttribute("aria-pressed","false")});
 for(const [id,copy] of intro)$(id).textContent=copy;
 $("predict").hidden=false;$("why").hidden=true;
 for(const id of ["answer","hint","pair-hint"])$(id).textContent="";
 all("#quiz button").forEach(b=>b.removeAttribute("aria-pressed"));
 showFeedbackForm(false);$("feedback-form").removeAttribute("src");
 all("details").forEach(d=>d.open=false);
 preset(-1);
 const title=document.querySelector("h1");
 title.tabIndex=-1;title.focus({preventScroll:true});window.scrollTo(0,0);
};
// Contact Google only when the learner chooses to give feedback.
function showFeedbackForm(open) {
  const frame = $("feedback-form");
  if (open && !frame.hasAttribute("src")) {
    const url = new URL($("feedback-link").href);
    url.searchParams.set("embedded", "true");
    frame.src = url.href;
  }
  frame.hidden = !open;
  $("give-feedback").setAttribute("aria-expanded", String(open));
  $("give-feedback").textContent = open ? "Hide feedback form" : "Give anonymous feedback";
  if (open) frame.scrollIntoView({ block: "center" });
}
$("give-feedback").onclick = () => showFeedbackForm($("feedback-form").hidden);
