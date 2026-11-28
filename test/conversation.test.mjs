import assert from 'node:assert/strict';
import test from 'node:test';
import {createConversation,hasCurrentMutationRequest} from '../src/conversation.mjs';

test('retains the latest five completed turns and bounds text', () => {
  const session = createConversation();
  for (let index=1; index<=5; index++) session.remember(`第 ${index} 輪`, {reply:`回覆 ${index}`});
  assert.equal(session.messages().length,10);
  assert.equal(session.messages()[0].content,'第 1 輪');
  assert.equal(session.messages()[9].content,'回覆 5');
  session.remember('問'.repeat(5000), {reply:'答'.repeat(5000)});
  const messages = session.messages();
  assert.equal(messages[0].content,'第 2 輪');
  assert.deepEqual(messages.slice(-2).map(item=>[item.role,item.content.length]), [['user',320],['assistant',480]]);
  assert.deepEqual(createConversation().messages(), []);
});

test('opens only a clearly requested link that was previously displayed', () => {
  const session = createConversation();
  assert.equal(session.resolveOpen('打開它'), null);
  assert.deepEqual(session.resolveOpen('打開那個網址'), {kind:'missing'});
  session.remember('只出現在輸入 https://undisplayed.example/', {reply:'[原始資料](https://example.com/a_(test))。'});
  assert.deepEqual(session.resolveOpen('幫我打開它'), {kind:'open',url:'https://example.com/a_(test)'});
  assert.deepEqual(session.resolveOpen('把剛剛那個網址打開一下'), {kind:'open',url:'https://example.com/a_(test)'});
  assert.deepEqual(session.resolveOpen('開啟上一個連結'), {kind:'open',url:'https://example.com/a_(test)'});
  assert.deepEqual(session.resolveOpen('幫我打開剛給的網址'), {kind:'open',url:'https://example.com/a_(test)'});
  assert.deepEqual(session.resolveOpen('open that link'), {kind:'open',url:'https://example.com/a_(test)'});
  for (const input of ['先不要打開它','我只是想問怎麼打開它','打開網站要怎麼做','請打開 https://another.example/']) {
    assert.equal(session.resolveOpen(input), null, input);
  }
  session.remember('別的事', {reply:'另外的回覆。'});
  assert.deepEqual(session.resolveOpen('打開那個連結'), {kind:'open',url:'https://example.com/a_(test)'});
  assert.equal(session.resolveOpen('打開它'), null);
});

test('asks when the previous result contains multiple links, then accepts an explicit choice', () => {
  const session = createConversation();
  const urls = ['https://example.com/first','https://example.com/second'];
  session.remember('給我兩個來源',{reply:'已顯示兩筆。',links:[...urls,urls[0],'file:///test','https://person:pass@example.com/']});
  assert.deepEqual(session.resolveOpen('打開上面的連結'), {kind:'choices',urls});
  assert.deepEqual(session.resolveOpen('打開第二個'), {kind:'open',url:urls[1]});
  assert.deepEqual(session.resolveOpen('打開第三個'), {kind:'choices',urls});
});

test('fresh Excel and Markdown requests are allowed while history alone cannot authorize changes', () => {
  assert.equal(hasCurrentMutationRequest('excel_write','幫我把試算表的 A1 改成 5'),true);
  assert.equal(hasCurrentMutationRequest('excel_live_write','把 A1 設為 5'),true);
  assert.equal(hasCurrentMutationRequest('save_last_report','整理成 Markdown 幫我打開'),true);
  assert.equal(hasCurrentMutationRequest('browser_fill','在留言框輸入你好'),true);
  assert.equal(hasCurrentMutationRequest('browser_click','點下一步'),true);
  assert.equal(hasCurrentMutationRequest('excel_write','先別改成 5'),false);
  assert.equal(hasCurrentMutationRequest('save_last_report','剛剛完成了嗎？'),false);
  assert.equal(hasCurrentMutationRequest('excel_write','剛剛有改了嗎？'),false);
  assert.equal(hasCurrentMutationRequest('browser_click','怎麼點下一步？'),false);
  assert.equal(hasCurrentMutationRequest('excel_write','不要真的幫我改'),false);
});
