// Synthetic local browser smoke: every API call is intercepted, nothing is written anywhere.
// Cutting wastage, recording a second payment and receiving an expired lot must ask first, and
// "go back" must send nothing.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
const {chromium}=await import(process.env.BMS_PLAYWRIGHT_MODULE||'playwright');
const base=process.env.BMS_SMOKE_URL||'http://127.0.0.1:3112';
assert.ok(['localhost','127.0.0.1'].includes(new URL(base).hostname));
const output='.test-output/staff-action-warning-browser';await mkdir(output,{recursive:true});
const branch={id:'00000000-0000-4000-8000-000000000021',code:'MAIN',name:'FAKE branch',branchCode:'00001',active:true};
const orderId='11111111-1111-4111-8111-111111111111';
const po={id:'00000000-0000-4000-8000-000000000001',status:'OPEN',total:100,landedTotal:100,note:null,qtyOrdered:10,qtyReceived:0,
  createdAt:'2026-10-01T00:00:00Z',updatedAt:'2026-10-01T00:00:00Z',supplier:null,
  items:[{sku:'FAKE-MILK',size:'BASE',supplierSku:null,supplierProductName:null,qtyOrdered:10,qtyReceived:0,
    unitCost:10,additionalUnitCost:0,landedUnitCost:10,additionalCostNote:null}]};
const browser=await chromium.launch({channel:'chrome',headless:true});
try {
  for(const [lang,width] of [['th',1440],['en',390]]) {
    const label=(th,en)=>lang==='th'?th:en;
    const context=await browser.newContext({viewport:{width,height:1000},serviceWorkers:'block'});
    await context.addCookies([{name:'ADMIN_COOKIE',value:'FAKE-fixture',url:base},{name:'lang',value:lang,url:base}]);
    await context.routeWebSocket('**/*',socket=>socket.close());
    const sent=[],errors=[];
    await context.route('**/*',route=>{
      const url=new URL(route.request().url());if(url.origin!==new URL(base).origin)return route.abort();
      if(!/\/api\/|\/graphql$/.test(url.pathname))return route.continue();
      if(url.pathname==='/api/auth/me')return route.fulfill({json:{isAuthenticated:true,admin:{id:'FAKE',role:'Administrator',name:'FAKE',language:lang}}});
      if(!url.pathname.endsWith('/graphql'))return route.fulfill({json:{}});
      const {query:q='',variables={}}=route.request().postDataJSON()||{};let data={};
      if(q.includes('MyBmsPermissions')||q.includes('myBmsPermissions'))data={myBmsPermissions:['product.view','stock.adjust','payment.view','payment.submit','purchase.view','purchase.receive']};
      else if(q.includes('RecordWastage')){sent.push(['wastage',variables]);data={bmsRecordInventoryWastage:{id:'FAKE-waste'}};}
      else if(q.includes('WastageHistory'))data={bmsLocations:[branch],bmsInventoryWastage:[]};
      else if(q.includes('WastageProducts'))data={bmsProducts:{items:[{sku:'FAKE-MILK',name:'FAKE milk',active:true,variants:[{locationId:branch.id,size:'BASE',available:9}]}]}};
      else if(q.includes('bmsSubmitPayment')){sent.push(['payment',variables]);data={bmsSubmitPayment:{status:'SUBMITTED',paymentId:'FAKE-pay',message:'FAKE saved'}};}
      else if(q.includes('OrderPendingPayments')){assert.equal(variables.orderId,orderId);data={bmsPayments:[{id:'FAKE-old',method:'QR',amount:55,createdAt:'2026-12-01T00:00:00Z'}]};}
      else if(q.includes('PendingPaymentOrders'))data={bmsOrders:[{id:orderId,customer_ref:'FAKE',total_amount:55,shipping_fee:0,amount_due:55}]};
      else if(q.includes('BmsPayments'))data={bmsPayments:[]};
      else if(q.includes('BmsPurchaseRetryScope'))data={bmsMe:{id:'FAKE-user',tenant:{id:'FAKE-tenant'}},bmsActingTenant:null};
      else if(q.includes('BmsPurchaseReceivingLocations'))data={bmsPurchaseReceivingLocations:[branch]};
      else if(q.includes('bmsReceivePurchaseOrder')){sent.push(['receipt',variables]);data={bmsReceivePurchaseOrder:{status:'PARTIAL',poId:po.id}};}
      else if(q.includes('BmsPurchaseOrders'))data={bmsPurchaseOrders:[po]};
      else if(q.includes('bmsSuppliers'))data={bmsSuppliers:[]};
      else assert.ok(!/^\s*mutation/.test(q),'unexpected mutation');
      return route.fulfill({json:{data}});
    });
    const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
    // Go back first: nothing may be sent. Then accept: exactly one request.
    const asks=async(kind,act,text,back,go)=>{
      const question=page.locator('.ant-modal-confirm');
      await act();await question.getByText(text,{exact:false}).first().waitFor();
      await question.evaluate(node=>Promise.all(node.getAnimations({subtree:true}).map(animation=>animation.finished.catch(()=>{}))));
      await page.waitForTimeout(300);
      await page.screenshot({path:`${output}/${kind}-${lang}-${width}.png`});
      assert.ok(await question.evaluate(node=>{const box=node.getBoundingClientRect();return box.left>=0&&box.right<=innerWidth+1;}),`${kind} dialog fits`);
      await question.getByRole('button',{name:back,exact:true}).click();await question.waitFor({state:'hidden'});
      assert.equal(sent.filter(([name])=>name===kind).length,0,`${kind}: going back sends nothing`);
      await act();await question.getByRole('button',{name:go,exact:true}).click();await question.waitFor({state:'hidden'});
      await page.waitForFunction(()=>document.querySelector('.ant-message-notice'));
      assert.equal(sent.filter(([name])=>name===kind).length,1,`${kind}: accepting sends once`);
    };
    const pick=async(target,text)=>{await target.click();await page.locator('.ant-select-dropdown:visible .ant-select-item-option').filter({hasText:text}).click();};
    try {
      await page.goto(base+'/admin/wastage',{waitUntil:'domcontentloaded'});
      await page.getByPlaceholder(label('ค้นหาชื่อสินค้าหรือ SKU','Search by product name or SKU')).press('Enter');
      // The product list appears only after the search answers; the branch select is there from the start.
      await pick(page.locator('.ant-card .ant-select').filter({hasText:label('เลือกสินค้า','Select a product')}),'FAKE milk');
      await pick(page.locator('#locationId'),'FAKE branch');await pick(page.locator('#size'),'BASE');
      await page.locator('#qty').fill('2');await page.locator('#reason').fill('FAKE spilled');
      const cut=label('ตัดออกจากสต็อก','Write off stock');
      await asks('wastage',()=>page.locator('.ant-card').getByRole('button',{name:cut}).click(),label('จำนวน 2 จากสาขา FAKE branch','quantity 2, from FAKE branch'),label('กลับไปแก้','Go back'),cut);

      await page.goto(base+'/admin/payment?orderId='+orderId,{waitUntil:'domcontentloaded'});
      await page.getByRole('button',{name:label('บันทึกการชำระ','Record payment')}).click();
      const form=page.getByRole('dialog').filter({has:page.locator('#method')});
      await pick(form.locator('#method'),'QR');
      await asks('payment',()=>form.locator('.ant-modal-footer .ant-btn-primary').click(),label('รอยืนยันอยู่ ถ้าเป็นเงินก้อนเดียวกัน','is waiting for confirmation. If it is'),label('กลับไปตรวจ','Go back'),label('บันทึกเพิ่ม','Record another'));

      await page.goto(base+'/admin/purchase',{waitUntil:'domcontentloaded'});
      await page.locator(`tr[data-row-key="${po.id}"]`).getByRole('button',{name:label('รับของ','Receive')}).click();
      const receipt=page.getByRole('dialog').filter({has:page.locator('#lots_0_lotNo')});
      await receipt.locator('#lots_0_lotNo').fill('FAKE-OLD');await receipt.locator('#lots_0_expiryDate').fill('2020-01-01');
      await asks('receipt',()=>receipt.locator('.ant-modal-footer .ant-btn-primary').click(),'FAKE-MILK/BASE (2020-01-01)',label('กลับไปแก้','Go back'),label('รับเข้าต่อ','Receive anyway'));
      assert.deepEqual(errors,[],`${lang} ${width} client errors`);
    } catch(error) { await page.screenshot({path:`${output}/failed-${lang}-${width}.png`});throw error; }
    await context.close();
  }
  console.log('Wastage, second payment and expired receipt ask first in Thai and English; going back sends nothing');
} finally { await browser.close(); }
