import test from 'node:test';
import assert from 'node:assert/strict';
import {createProfileChatStorage} from '../profile-chat-storage.mjs';

const init={profileId:'alpha',revision:7,snapshot:{version:1,selectedId:null,sessions:[]}};

test('queues a newer snapshot behind the in-flight write with the new revision',async()=>{
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const calls=[];
  const storage=createProfileChatStorage({chat:init,async save(snapshot,revision,profileId){
    calls.push([snapshot,revision,profileId]);
    if(calls.length===1)await gate;
    return {revision:revision+1};
  }});
  storage.setItem('unused','{"turn":1}');
  storage.setItem('unused','{"turn":2}');
  storage.setItem('unused','{"turn":3}');
  assert.equal(calls.length,1);
  release();
  assert.equal(await storage.flush(),true);
  assert.deepEqual(calls,[[{turn:1},7,'alpha'],[{turn:3},8,'alpha']]);
});

test('does not retry a revision conflict over another tab’s history',async()=>{
  let writes=0;
  const storage=createProfileChatStorage({chat:init,async save(){
    writes++;
    throw Object.assign(new Error('冲突'),{code:'revision_conflict'});
  }});
  storage.setItem('unused','{"turn":1}');
  assert.equal(await storage.flush(),false);
  assert.equal(await storage.flush(),false);
  assert.equal(writes,1);
  assert.equal(storage.getItem(),'{"turn":1}');
});
