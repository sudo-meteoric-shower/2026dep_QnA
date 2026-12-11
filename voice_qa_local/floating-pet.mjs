const POSITION='expansion1.theresa-position';
const clamp=(n,min,max)=>Math.min(Math.max(n,min),Math.max(min,max));
export function mountFloatingPet(button,{view,click}) {
  if(!button)return null;
  let ratio=[.97,.66], drag=null, blockClick=false;
  try {
    const saved=JSON.parse(view.localStorage.getItem(POSITION));
    if(Array.isArray(saved)&&saved.length===2&&saved.every(Number.isFinite))
      ratio=saved.map(v=>clamp(v,0,1));
  }catch{}
  function bounds(){
    const viewport=view.visualViewport;
    const width=viewport?.width||view.innerWidth;
    const height=viewport?.height||view.innerHeight;
    return {x:8,y:8,w:Math.max(0,width-button.offsetWidth-16),h:Math.max(0,height-button.offsetHeight-16)};
  }
  function position(){
    if(button.hidden)return;
    const box=bounds();
    button.style.left=(box.x+ratio[0]*box.w)+'px';
    button.style.top=(box.y+ratio[1]*box.h)+'px';
  }
  function place(x,y){
    const box=bounds();
    ratio=[box.w?clamp((x-box.x)/box.w,0,1):0,box.h?clamp((y-box.y)/box.h,0,1):0];
    position();
  }
  function save(){
    try{view.localStorage.setItem(POSITION,JSON.stringify(ratio));}catch{}
  }
  button.addEventListener('pointerdown',event=>{
    if(event.button!==0||drag)return;
    const rect=button.getBoundingClientRect();
    blockClick=false;
    drag={id:event.pointerId,x:event.clientX,y:event.clientY,left:rect.left,top:rect.top,moved:false};
    try{button.setPointerCapture(event.pointerId);}catch{}
  });
  const doc=button.ownerDocument;
  doc.addEventListener('pointermove',event=>{
    if(drag?.id!==event.pointerId)return;
    const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
    if(!drag.moved&&Math.hypot(dx,dy)<6)return;
    drag.moved=true;
    place(drag.left+dx,drag.top+dy);
  });
  for(const type of ['pointerup','pointercancel'])doc.addEventListener(type,event=>{
    if(drag?.id!==event.pointerId)return;
    blockClick=drag.moved;
    if(drag.moved)save();
    drag=null;
  });
  view.addEventListener('blur',()=>{
    if(drag?.moved)save();
    drag=null;
  });
  button.addEventListener('dragstart',event=>event.preventDefault());
  button.addEventListener('click',event=>{
    if(blockClick&&event.detail!==0){blockClick=false;return;}
    blockClick=false;
    click();
  });
  button.addEventListener('keydown',event=>{
    const dirs={ArrowLeft:[-24,0],ArrowRight:[24,0],ArrowUp:[0,-24],ArrowDown:[0,24]};
    if(!dirs[event.key])return;
    event.preventDefault();
    const [dx,dy]=dirs[event.key], rect=button.getBoundingClientRect();
    place(rect.left+dx,rect.top+dy);save();
  });
  view.addEventListener('resize',position);
  view.visualViewport?.addEventListener('resize',position);
  return {position};
}
