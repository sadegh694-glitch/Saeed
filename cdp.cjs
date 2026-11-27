'use strict';

async function debugPage(endpoint) {
    const targets=await (await fetch(endpoint+'/json/list')).json();
    const target=targets.find(item=>item.type==='page');
    const ws=new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve,reject)=>{
        ws.addEventListener('open',resolve,{once:true});
        ws.addEventListener('error',reject,{once:true});
    });
    const pending=new Map(), listeners=new Map();
    let nextId=0;
    ws.addEventListener('message',event=>{
        const message=JSON.parse(event.data);
        if (message.id) {
            const {resolve,reject}=pending.get(message.id);
            pending.delete(message.id);
            if(message.error)reject(Error(message.error.message));
            else resolve(message.result);
        }
        for(const listener of listeners.get(message.method) ?? [])listener(message.params);
    });
    const send=(method,params={})=>new Promise((resolve,reject)=>{
        pending.set(++nextId,{resolve,reject});
        ws.send(JSON.stringify({id:nextId,method,params}));
    });
    const on=(method,listener)=>listeners.set(method,[...(listeners.get(method) ?? []),listener]);
    const once=method=>new Promise(resolve=>on(method,resolve));
    async function evaluate(fn,arg) {
        const expression='('+fn.toString()+')('+ (JSON.stringify(arg) ?? '') +')';
        const {result,exceptionDetails}=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
        if(exceptionDetails)throw Error(result.description ?? exceptionDetails.text);
        return result.value;
    }
    const viewport=({width,height})=>send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:3,mobile:true});
    async function navigate(method,params){
        const loaded=once('Page.loadEventFired');
        await send(method,params);
        await loaded;
    }
    function locator(selector){
        const run=(code,arg)=>evaluate(([selector,code,arg])=>{
            const node=document.querySelector(selector);
            return new Function('node','selector','arg',code)(node,selector,arg);
        },[selector,code,arg]);
        return {
            click:()=>run('node.click()'),
            inputValue:()=>run('return node.value'),
            textContent:()=>run('return node.textContent'),
            count:()=>run('return document.querySelectorAll(selector).length'),
            isVisible:()=>run('return !!node.getClientRects().length'),
            getAttribute:value=>run('return node.getAttribute(arg)',value),
            selectOption:value=>run("node.value=arg;node.dispatchEvent(new Event('change',{bubbles:true}))",value),
            fill:value=>run("node.value=arg;node.dispatchEvent(new Event('input',{bubbles:true}))",value),
            boundingBox:()=>run('return node.getBoundingClientRect().toJSON()')
        };
    }
    const touchscreen={tap:async (x,y)=>{
        await send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]});
        await send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    }};
    await send('Page.enable');
    await send('Runtime.enable');
    await send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:2});
    await viewport({width:413,height:850});
    return {
        send,on,evaluate,locator,touchscreen,
        goto:url=>navigate('Page.navigate',{url}),
        reload:()=>navigate('Page.reload',{ignoreCache:true}),
        setViewportSize:viewport,
        addInitScript:fn=>send('Page.addScriptToEvaluateOnNewDocument',{source:'('+fn.toString()+')()'}),
        close:()=>ws.close()
    };
}

module.exports={debugPage};
