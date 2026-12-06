// Behavioral assertions live outside the writable project Worktree.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const load = file => import(pathToFileURL(resolve(file)).href);
switch(process.argv[2]) {
  case 'copy': assert.equal((await load('caption.ts')).caption,'Continue'); break;
  case 'feature': {
    const {total}=await load('cart.ts');
    assert.equal(total([11,4,2]),17);
    assert.equal(total([]),0);
    break;
  }
  case 'debug': assert.equal((await load('slug.ts')).slug('   Two WORDS  '),'two-words'); break;
  case 'cross': {
    const {checkout}=await load('checkout.ts');
    assert.equal(checkout(100),90);
    assert.equal(checkout(-15),0);
    assert.equal(checkout(85),85);
    break;
  }
  case 'pair':
    assert.equal((await load('name.ts')).name('  Carol  '),'Carol');
    assert.equal((await load('tag.ts')).tag('Prod'),'prod');
    break;
  case 'access': {
    const {canEdit}=await load('permission.ts');
    assert.equal(canEdit('editor'),true);
    for (const role of ['guest','admin','','EDITOR']) assert.equal(canEdit(role),false);
    break;
  }
  case 'frontend': {
    const {submit}=await load('form.ts');
    assert.equal(submit(' item '),'Saved: item');
    assert.equal(submit('   '),'Value required');
    break;
  }
  case 'knowledge': assert.equal((await load('settings.ts')).maxRetries,3); break;
  default: throw new Error('Unknown fixed evaluation case');
}
