// Use the same disclosure controls a user clicks; no forced hidden interaction.
export async function revealSetting(page, selector) {
  const target=page.locator(selector);
  await target.waitFor({state:'attached'});
  // Identify the outermost closed ancestor, then click only its direct summary.
  for(let i=0;i<8;i++){
    const ancestors=await target.evaluate(el=>{
      const nodes=[];
      for(let p=el.parentElement;p;p=p.parentElement)
        if(p.tagName==='DETAILS'&&!p.open&&!(el.tagName==='SUMMARY'&&el.parentElement===p))nodes.unshift(p);
      return nodes.map(p=>p.id? '#'+CSS.escape(p.id):null);
    });
    if(!ancestors.length)break;
    const summary=await target.evaluateHandle(el=>{
      let closed=null;
      for(let p=el.parentElement;p;p=p.parentElement)if(p.tagName==='DETAILS'&&!p.open&&!(el.tagName==='SUMMARY'&&el.parentElement===p))closed=p;
      return closed?.querySelector(':scope > summary');
    });
    const element=summary.asElement();
    if(!element)throw Error('Missing disclosure control for '+selector);
    await element.click();
    await summary.dispose();
  }
  await target.waitFor({state:'visible'});
}
