import {chapterTitle} from './course-outline.mjs';

const COURSE='network', BOOK='builtin';
const DEFAULT='unfiled';
const sections = [1,2,3,4,5,6,7,8,9].map(n=>({id:'chapter-'+n,title:chapterTitle(n),bookId:BOOK,pdfChapter:n}));
const EMPTY = {courses:[],books:[],chapters:[],notes:[]};
export const emptyCatalog=()=>({courses:[],books:[],chapters:[],notes:[]});

export function createCatalog({doc, upload, currentLibrary}) {
  const $=id=>doc.getElementById(id), dialog=$('knowledgeLibrary'), frame=$('knowledgeGraph');
  const view=doc.defaultView;
  let catalog=EMPTY, courses=[], books=[], chapters=[], materials=[], activeId=null, profile=null;
  let course=null, book=null, chapter=null, payload=null, selectedGraph='';
  const materialCache=new Map();
  const node=(tag,text='')=>{const n=doc.createElement(tag);n.textContent=text;return n;};
  const action=(text,run,cls='studio-tool')=>{
    const n=node('button',text);n.className=cls;n.type='button';n.addEventListener('click',run);return n;
  };
  const label=(items,id)=>items.find(item=>item.id===id)?.title;
  function makeLists() {
    courses=[{id:COURSE,title:'计算机网络'},{id:DEFAULT,title:'未归档教材'},...catalog.courses];
    books=[{id:BOOK,title:materials.find(m=>m.id===BOOK)?.title||'计算机网络教程（第2版）',courseId:COURSE},...catalog.books];
    for(const m of materials){
      if(m.id===BOOK||m.catalog?.bookId&&books.some(b=>b.id===m.catalog.bookId))continue;
      books.push({id:m.id,title:m.title,courseId:m.catalog?.courseId||DEFAULT,material:m.id});
    }
    chapters=[...sections,...catalog.chapters];
  }
  function sendGraph(){
    if(payload&&frame.contentWindow)frame.contentWindow.postMessage({type:'knowledge-catalog',...payload},view.location.origin);
  }
  function scope(){return chapter?{type:'chapter',id:chapter}:book?{type:'book',id:book}:course?{type:'course',id:course}:null;}
  function belongs(item){
    if(!course)return false;
    if(book===BOOK&&item.id===BOOK)return true;
    if(book&&item.id===book&&!chapter)return true;
    if(chapter)return item.catalog?.chapterId===chapter;
    if(book)return item.catalog?.bookId===book||item.id===book;
    return item.id!==BOOK ? (item.catalog?.courseId||DEFAULT)===course : course===COURSE;
  }
  function showGraph() {
    const key=chapter||book;
    frame.hidden=!key;
    if(!key){payload=null;selectedGraph='';return;}
    const descendants=chapters.filter(s=>s.bookId===book&&(!chapter||s.id===chapter));
    const chapterIds=new Set(descendants.map(s=>s.id));
    const numbered=sections.find(s=>s.id===chapter)?.pdfChapter;
    const builtIn = book===BOOK && (!chapter||numbered);
    const dataset = {
      book:label(books,book)||'课本',chapterId:chapter,
      chapters:descendants.map(s=>({id:s.id,title:s.title,pdfChapter:s.pdfChapter})),
      materials:materials.filter(m=>m.id!==BOOK&&(belongs(m)||(!chapter&&chapterIds.has(m.catalog?.chapterId)))).map(m=>({
        id:m.id,title:m.title,chapterId:m.catalog?.chapterId,kind:m.format||m.type,
        count:m.chunkCount,pages:m.pageCount
      })),
      notes:catalog.notes.filter(n=>n.parentId===key||(!chapter&&chapterIds.has(n.parentId))).map(n=>({
        id:n.id,title:n.title,body:n.body,parentId:n.parentId
      }))
    };
    const nextPayload=builtIn?{kind:'builtin',chapter:numbered||null,dataset}:{kind:'custom',dataset};
    if(!frame.getAttribute('src'))frame.src='./course-graph.html?embed=1';
    const signature=JSON.stringify(nextPayload);
    if(signature===selectedGraph)return;
    selectedGraph=signature;
    payload=nextPayload;
    sendGraph();
    const library=currentLibrary();
    if(!library||!payload.dataset.materials.length)return;
    const view=payload;
    const entries=view.dataset.materials.slice(0,12);
    void Promise.all(entries.map(async entry=>{
      if(!materialCache.has(entry.id))materialCache.set(entry.id,library.materialSamples(entry.id).catch(()=>[]));
      const samples=await materialCache.get(entry.id);
      return {...entry,samples};
    })).then(full=>{
      if(payload!==view||selectedGraph!==signature||!full.some(item=>item.samples.length))return;
      payload={...view,dataset:{...view.dataset,materials:[...full,...view.dataset.materials.slice(full.length)]}};
      sendGraph();
    });
  }
  function move(nextCourse,nextBook=null,nextChapter=null){
    course=nextCourse;book=nextBook;chapter=nextChapter;
    $('catalogAddForm').hidden=true;
    render();
  }
  function render(){
    makeLists();
    if(book&&!books.some(item=>item.id===book)){book=null;chapter=null;}
    const nav=$('catalogBreadcrumb'), body=$('catalogChoices'), controls=$('catalogActions'), notes=$('catalogNotes');
    nav.replaceChildren(action('全部课程',()=>move(null)));
    if(course)nav.append(action(label(courses,course)||'课程',()=>move(course)));
    if(book)nav.append(action(label(books,book)||'课本',()=>move(course,book)));
    if(chapter)nav.append(node('strong',label(chapters,chapter)||'章节'));
    $('catalogHeading').textContent=chapter?label(chapters,chapter):book?label(books,book):course?label(courses,course):'我的课程';
    $('uploadArea').hidden=!course;
    $('catalogFoldersTitle').hidden=!!chapter;
    $('catalogFoldersTitle').textContent=book?'章节':course?'课本':'课程';
    const choices=chapter?[]:book?chapters.filter(x=>x.bookId===book):course?books.filter(x=>x.courseId===course):courses;
    body.replaceChildren(...choices.map(item=>action(item.title,()=>chapter?null:book?move(course,book,item.id):course?move(course,item.id):move(item.id),'catalog-card')));
    if(!choices.length&&!chapter)body.append(node('p',book?'尚无章节，可直接查看课本图谱。':course?'这里还没有课本。':'这里还没有课程。'));
    controls.replaceChildren();
    if(profile) {
      if(!chapter)controls.append(action(book?'添加章节':course?'添加课本':'添加课程',()=>form(book?'chapter':course?'book':'course'),'studio-tool primary'));
      if(course)controls.append(action('添加笔记',()=>form('note')));
    }
    $('catalogStatus').textContent=profile?'':'选择本地档案后可添加课程、教材和笔记。';
    const matching=catalog.notes.filter(n=>n.parentId===scope()?.id);
    notes.replaceChildren(...matching.map(n=>{
      const details=node('details');details.append(node('summary',n.title),node('p',n.body));return details;
    }));
    const files=materials.filter(belongs);
    const list=$('catalogMaterials');
    list.replaceChildren(...files.map(material=>{
      const row=node('li');
      const choose=action(material.title+(material.id===activeId?'（当前检索）':' · 用于检索'),async()=>{
        const library=currentLibrary();
        if(library){await library.select(material.id);}
        else if(material.id===BOOK)$('catalogStatus').textContent='选择本地档案后可开始使用教材问答。';
      });
      row.append(choose);
      if(material.id!==BOOK && profile)row.append(action('移除',()=>currentLibrary()?.removeBook(material.id)));
      return row;
    }));
    list.hidden=!course||!files.length;
    showGraph();
  }
  function form(kind){
    const sheet=$('catalogAddForm');
    sheet.dataset.kind=kind;
    $('catalogName').value='';
    $('catalogText').value='';
    $('catalogTextLabel').hidden=kind!=='note';
    $('catalogText').required=kind==='note';
    sheet.hidden=false;
    $('catalogName').focus();
  }
  $('catalogAddForm').addEventListener('submit',async event=>{
    event.preventDefault();
    const library=currentLibrary();
    if(!library)return;
    const sheet=event.currentTarget,kind=sheet.dataset.kind;
    const title=$('catalogName').value.trim(),content=$('catalogText').value.trim();
    if(!title||kind==='note'&&!content)return;
    try {
      const id=await library.addCatalog(kind,{title,content,courseId:course,bookId:book,parentId:scope()?.id});
      if(kind==='course')move(id);
      else if(kind==='book')move(course,id);
      else if(kind==='chapter')move(course,book,id);
      else sheet.hidden=true;
    }catch(error){$('catalogStatus').textContent=error.message;}
  });
  frame.addEventListener('load',sendGraph);
  $('catalogCancel').addEventListener('click',()=>{$('catalogAddForm').hidden=true;});
  $('closeKnowledge').addEventListener('click',()=>dialog.close());
  $('openKnowledge').addEventListener('click',()=>{render();if(!dialog.open)dialog.showModal();});
  return {
    setProfile(next) {
      if(next?.id===profile?.id)return;
      profile=next;materials=[];catalog=EMPTY;activeId=null;materialCache.clear();move(null);
    },
    update(data) {
      catalog=data.catalog;materials=data.books;activeId=data.activeId;render();
    },
    upload(files) {
      if(!course)return;
      return upload(files,{courseId:course,bookId:book,chapterId:chapter});
    }
  };
}
