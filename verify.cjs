'use strict';
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const http = require('node:http');
const {debugPage} = require('./cdp.cjs');

const [legacyApk, newApk, previousApk] = process.argv.slice(2);
const contentTypes = {'index.html':'text/html; charset=utf-8','app.js':'text/javascript','data.js':'text/javascript','drawing-tools.js':'text/javascript','tool-settings.js':'text/javascript','symbol-manager.js':'text/javascript','chart-settings.js':'text/javascript','excel-charts.js':'text/javascript'};
const workspaceKey = 'neowave-mobile-v3:';
const pause = page => page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
const state = (page, symbol, frame) => page.evaluate(key=>JSON.parse(localStorage.getItem(key)),workspaceKey+symbol+':'+frame);

async function main(){
    let apk = legacyApk;
    const server=http.createServer((request,response)=>{
        const name=request.url.split('/').pop();
        if (!contentTypes[name]) {response.writeHead(404).end();return;}
        response.writeHead(200,{'Content-Type':contentTypes[name],'Cache-Control':'no-store'});
        response.end(execFileSync('unzip',['-p',apk,'assets/'+name]));
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const base='http://127.0.0.1:'+server.address().port+'/assets/';
    const page=await debugPage(process.env.NEOWAVE_CDP || 'http://127.0.0.1:9227');
    const errors=[];
    page.on('Runtime.exceptionThrown',({exceptionDetails})=>errors.push(exceptionDetails.exception?.description ?? exceptionDetails.text));
    try {
        await page.addInitScript(()=>{
            // Support the older desktop Qt WebEngine used as a test runner.
            if (!Array.prototype.at) Array.prototype.at=function(i){return this[i<0?this.length+i:i];};
            if (!Element.prototype.replaceChildren) Element.prototype.replaceChildren=function(...nodes){
                while(this.firstChild)this.firstChild.remove();
                this.append(...nodes);
            };
            window.stats={dimensions:0,writes:0,paints:0,maxPerFrame:0,perFrame:0};
            for (const attr of ['width','height']){
                const descriptor=Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype,attr);
                Object.defineProperty(HTMLCanvasElement.prototype,attr,{...descriptor,set(value){
                    stats.dimensions++;
                    return descriptor.set.call(this,value);
                }});
            }
            const write=Storage.prototype.setItem;
            Storage.prototype.setItem=function(key,value){
                if(key.startsWith('neowave-mobile-v3:'))stats.writes++;
                return write.call(this,key,value);
            };
            const clear=CanvasRenderingContext2D.prototype.clearRect;
            CanvasRenderingContext2D.prototype.clearRect=function(...args){
                stats.paints++;
                stats.maxPerFrame=Math.max(stats.maxPerFrame,++stats.perFrame);
                return clear.call(this,...args);
            };
            const tick=()=>{stats.perFrame=0;requestAnimationFrame(tick);};
            requestAnimationFrame(tick);
        });
        await page.goto(base+'index.html');

        // Create old data through the actual 1.2 user interface.
        async function cashPoint(index){
            await pause(page);
            const point=await page.evaluate(i=>{
                const rect=canvas.getBoundingClientRect();
                return {x:rect.left+plot.X(i),y:rect.top+plot.Y(cash[i].price)};
            },index);
            await page.touchscreen.tap(point.x,point.y);
        }
        const click=id=>apk===newApk && ['cash','excel','review'].includes(id)?
            page.locator('#analysisMode').selectOption(id):page.locator('#'+id).click();
        const chooseTool=async id=>{
            await click('toolsToggle');
            assert(await page.locator('#'+id).isVisible());
            await click(id);
            assert(!(await page.locator('#toolPanel').isVisible()));
        };
        const settings=async()=>{
            if(!(await page.locator('#settingsHeader').isVisible()))await click('settingsToggle');
            assert(await page.locator('#settingsHeader').isVisible());
        };
        const selectSymbol=async index=>{
            if(!(await page.locator('#symbolList').isVisible()))await click('symbolToggle');
            const button=page.locator('#symbolList button:nth-child('+(Number(index)+1)+')');
            assert(await button.isVisible());
            await button.click();
            assert(!(await page.locator('#symbolList').isVisible()));
        };
        const selectedIndex=()=>page.evaluate(()=>symbolEntries.findIndex(entry=>entry.id===symbol.id));
        const value=id=>page.locator('#'+id).inputValue();
        const text=id=>page.locator('#'+id).textContent();
        await cashPoint(6);
        await cashPoint(37);
        await page.locator('#boxName').fill('زیگزاگ');
        await click('addBox');
        await cashPoint(4);
        await cashPoint(60);
        await click('review');
        const legacyReport = await text('report');
        assert(legacyReport.includes('تعداد نقاط Cash'));
        await click('excel');
        await page.locator('#excelLabel').fill('ترسیم نسخه ۱.۲');
        await click('excelRename');
        const legacy = await page.evaluate(()=>({
            count:localStorage.getItem('neowave-kechad-1m-v1'),
            workspace:localStorage.getItem('neowave-kechad-workspace-v2')
        }));
        assert.equal(JSON.parse(legacy.count).count.length,2);

        if(previousApk){
            apk=previousApk;
            await page.reload();
            await click('excel');
            await click('excelRename');
            assert.equal((await state(page,'kechad','1M')).count.length,2);
            const oldMidpoint=await page.evaluate(()=>{
                annotations.push({kind:'fib',fibKind:'retracement',anchors:[[0,100],[1,400]],levels:[50]});
                persistWorkspace();
                return fibRows(annotations[0])[0][1];
            });
            assert.equal(oldMidpoint,250);
        }
        apk = newApk;
        await page.reload();
        assert.equal(await selectedIndex(),0);
        assert.equal(await value('timeframe'),'2');
        assert((await text('marks')).includes('A'));
        if(previousApk){
            const retained=await page.evaluate(()=>({anchors:annotations[0].anchors,mid:fibRows(annotations[0])[0][1]}));
            assert.deepEqual(retained.anchors,[[0,100],[1,400]]);
            assert(Math.abs(retained.mid-200)<1e-9);
        }
        await click('review');
        assert.equal(await text('report'),legacyReport);
        await click('excel');
        assert.equal(await value('excelLabel'),'ترسیم نسخه ۱.۲');
        console.log('PASS migration of actual 1.2 count, range report and Excel drawing');

        const frameSizes=[[19,94,147],[20,84,106,100],[16,71,150,136]];
        for(const [s,lengths] of frameSizes.entries()){
            await selectSymbol(s);
            assert.equal(await page.locator('#timeframe option').count(),lengths.length);
            assert(!(await page.locator('#timeframe').textContent()).includes('روزانه'));
            for(const [i,length] of lengths.entries()){
                await page.locator('#timeframe').selectOption(String(i));
                const expected=await page.evaluate(()=>({size:cash.length,frame:timeframe,symbol:symbol.name}));
                assert.equal(expected.size,length);
                for(const tab of ['excel','review','cash']){
                    await click(tab);
                    assert.equal(await value('analysisMode'),tab);
                    assert.deepEqual(await page.evaluate(()=>({size:cash.length,frame:timeframe,symbol:symbol.name})),expected);
                    if(tab==='excel')assert(await page.locator('#chart').isVisible());
                    if(tab==='review')assert(await page.locator('#report').isVisible());
                }
            }
        }
        console.log('PASS 11 real symbol/timeframe combinations synchronized on all three pages');

        const geometry=await page.evaluate(()=>{
            const ratio=(kind,anchors,levels)=>fibRows({fibKind:kind,anchors,levels}).map(([,price])=>price);
            let excelCharts=0, logCharts=0;
            for(const symbol of catalog){
                for(const frame of Object.values(symbol.frames)){
                    for(const chart of Object.values(frame.excel.charts)){
                        excelCharts++;
                        const multiplier=Number(chart.scale.logBase);
                        const ticks=chart.preview.ticks;
                        const constantRatio=ticks.slice(1).every(([y],i)=>
                            i===0||Math.abs((ticks[i][0]-y)-(ticks[0][0]-ticks[1][0]))<1e-9);
                        if(multiplier>1 && ticks.length>1 && constantRatio)logCharts++;
                    }
                }
            }
            return {excelCharts,logCharts,
                up:ratio('retracement',[[0,100],[1,400]],[0,50,100]),
                down:ratio('retracement',[[0,400],[1,100]],[0,50,100]),
                extension:ratio('extension',[[0,100],[1,400]],[150,200]),
                projection:ratio('projection',[[0,100],[1,400],[2,300]],[50,100])};
        });
        assert(geometry.excelCharts>0);
        assert.equal(geometry.logCharts,geometry.excelCharts);
        for(const [name,expected] of Object.entries({
            up:[100,200,400],down:[400,200,100],extension:[800,1600],projection:[600,1200]
        })){
            geometry[name].forEach((price,index)=>assert(Math.abs(price/expected[index]-1)<1e-12));
        }
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        const increments=await page.evaluate(()=>[plot.Y(100)-plot.Y(200),plot.Y(200)-plot.Y(400)]);
        assert(Math.abs(increments[0]-increments[1])<1e-9);
        assert(await page.locator('#priceScale').isVisible());
        console.log('PASS equal price ratios on the axes and geometric Fibonacci levels in all modes');

        await selectSymbol(1);
        await page.locator('#timeframe').selectOption('3');
        await chooseTool('mark');
        await cashPoint(10);
        await chooseTool('addBox');
        await cashPoint(5);
        await cashPoint(40);
        await pause(page);
        await settings();
        await click('patternTab');
        await page.locator('#patternTitle').fill('بازه هفتگی کگل');
        await click('applyPattern');
        await click('review');
        const report = await text('report');
        assert(report.includes('بازه هفتگی کگل'));
        await click('cash');
        await pause(page);
        const rect=await page.locator('#chart').boundingBox();
        const x=Math.round(rect.x+rect.width/2),y=Math.round(rect.y+16);
        const touch=(type,points)=>page.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(([x,y,id])=>({x,y,id}))});
        const calibration=await page.evaluate(()=>({...stats}));
        const initial=await state(page,'kagol','w1');
        await touch('touchStart',[[x-35,y,1],[x+35,y,2]]);
        for(const n of [45,55,65,90,115])await touch('touchMove',[[x-n,y,1],[x+n,y,2]]);
        assert.equal((await page.evaluate(()=>stats.writes)),calibration.writes);
        await touch('touchEnd',[]);
        await pause(page);
        const zoomed=await state(page,'kagol','w1');
        assert(zoomed.cashViewport.span<initial.cashViewport.span);
        const afterPinch=await page.evaluate(()=>({...stats}));
        assert.equal(afterPinch.writes,calibration.writes+1);
        assert.equal(afterPinch.dimensions,calibration.dimensions);
        assert.equal(afterPinch.maxPerFrame,1);
        assert(afterPinch.paints>calibration.paints);

        await touch('touchStart',[[x,y,1]]);
        for(const n of [12,25,40])await touch('touchMove',[[x+n,y,1]]);
        assert.equal((await page.evaluate(()=>stats.writes)),afterPinch.writes);
        await touch('touchEnd',[]);
        const panned=await state(page,'kagol','w1');
        assert.notEqual(panned.cashViewport.start,zoomed.cashViewport.start);
        assert.equal((await page.evaluate(()=>stats.writes)),afterPinch.writes+1);
        await page.setViewportSize({width:460,height:870});
        await pause(page);
        assert((await page.evaluate(()=>stats.dimensions))>calibration.dimensions);
        console.log('PASS touch pinch and pan, one repaint per frame, resize on dimension change, one write per completed gesture');

        await click('excel');
        await click('in');
        await pause(page);
        const visibleDrawing=await page.evaluate(()=>{
            const rect=canvas.getBoundingClientRect();
            for(const drawing of reference.drawings){
                const [a,b]=drawing.anchors[0];
                const x=refBounds.x+a*refBounds.w,y=refBounds.y+b*refBounds.h;
                if(x<55 || x>rect.width-55 || y<55 || y>rect.height-55)continue;
                const i=excelHit({x,y});
                if(i>0 && !reference.drawings[i].locked)return {x:x+rect.left,y:y+rect.top,i};
            }
            return null;
        });
        assert(visibleDrawing);
        await page.touchscreen.tap(visibleDrawing.x,visibleDrawing.y);
        assert.equal(await value('excelObject'),String(visibleDrawing.i));
        await settings();
        await page.locator('#excelLabel').fill('ویرایش کگل هفتگی');
        await click('excelRename');
        const beforeMove=await state(page,'kagol','w1');
        await click('settingsToggle');
        await pause(page);
        const {x:sx,y:sy}=visibleDrawing;
        await touch('touchStart',[[sx,sy,1]]);
        await touch('touchMove',[[sx+15,sy+9,1]]);
        await touch('touchMove',[[sx+30,sy+16,1]]);
        assert.deepEqual(await state(page,'kagol','w1'),beforeMove);
        await touch('touchEnd',[]);
        const afterMove=await state(page,'kagol','w1');
        assert.notDeepEqual(afterMove.excelStates[afterMove.excelChartKey].edits,
            beforeMove.excelStates[beforeMove.excelChartKey].edits);
        console.log('PASS Excel drawing selection, rename, touch drag and save on release');

        await page.locator('#timeframe').selectOption('2');
        assert.equal(await state(page,'kagol','1M'),null);
        await selectSymbol(2);
        await click('review');
        assert(!(await text('report')).includes('بازه هفتگی کگل'));
        await selectSymbol(1);
        await page.locator('#timeframe').selectOption('3');
        assert.equal(await text('report'),report);
        await page.reload();
        assert.equal(await selectedIndex(),1);
        assert.equal(await value('timeframe'),'3');
        assert.deepEqual(await state(page,'kagol','w1'),afterMove);
        assert.deepEqual(await page.evaluate(()=>({start,span,...(cashPriceRange?{priceRange:cashPriceRange}:{})})),afterMove.cashViewport);
        assert.deepEqual(await page.evaluate(()=>excelViewport),afterMove.excelStates[afterMove.excelChartKey].viewport);
        assert.equal(await page.evaluate(()=>count.length),1);
        await click('excel');
        assert.equal(await value('excelLabel'),'ویرایش کگل هفتگی');
        await click('review');
        assert.equal(await text('report'),report);
        await selectSymbol(0);
        await page.locator('#timeframe').selectOption('2');
        assert.equal(await text('report'),legacyReport);
        assert.deepEqual(await page.evaluate(()=>count),JSON.parse(legacy.count).count);
        assert.equal(await page.evaluate(()=>localStorage.getItem('neowave-kechad-workspace-v2')),legacy.workspace);
        await selectSymbol(2);
        await page.locator('#timeframe').selectOption('1');
        await click('cash');
        await pause(page);
        const toolbar=await page.locator('#chartRow').boundingBox();
        const chart=await page.locator('#chart').boundingBox();
        assert(toolbar.bottom<chart.top);

        async function chartPoint(where){
            await pause(page);
            return page.evaluate(code=>{
                const rect=canvas.getBoundingClientRect();
                const [x,y]=new Function('return ('+code+')')();
                return [Math.round(rect.left+x),Math.round(rect.top+y)];
            },where);
        }
        async function drag(from,to){
            await touch('touchStart',[[...from,1]]);
            const middle=to.map((value,i)=>Math.round((value+from[i])/2));
            await touch('touchMove',[[...middle,1]]);
            await touch('touchMove',[[...to,1]]);
            await touch('touchEnd',[]);
        }
        const wavePoint=i=>chartPoint('[plot.X('+i+'),plot.Y(cash['+i+'].price)]');

        await chooseTool('addBox');
        await drag(await wavePoint(8),await wavePoint(26));
        const initialBox=(await state(page,'vebmallat','6M')).boxes[0];
        assert(initialBox.from<initialBox.to);
        await settings();
        await click('appearanceTab');
        await page.locator('#boxColor').fill('#c75383');
        await page.evaluate(()=>get('boxColor').dispatchEvent(new Event('change')));
        await page.locator('#boxStroke').selectOption('dash');
        await page.locator('#boxWeight').selectOption('4');
        await page.locator('#boxFillColor').fill('#ffcc55');
        await page.evaluate(()=>get('boxFillColor').dispatchEvent(new Event('change')));
        await page.locator('#boxFill').selectOption('100');
        await page.locator('#boxMagnet').selectOption('off');
        const style=(await state(page,'vebmallat','6M')).boxes[0].style;
        assert.deepEqual(style,{color:'#c75383',stroke:'dash',weight:4,fillColor:'#ffcc55',fill:100,magnet:'off'});
        await click('patternTab');
        assert(!(await page.locator('#boxAppearance').isVisible()));
        await page.locator('#patternFamily').selectOption('impulsive');
        assert((await text('patternType')).includes('ایمپالس'));
        await page.locator('#patternFamily').selectOption('corrective');
        await page.locator('#patternType').selectOption('مثلث خنثی');
        assert.equal(await value('patternTitle'),'مثلث خنثی');
        await click('applyPattern');
        const labeled=(await state(page,'vebmallat','6M')).boxes[0];
        assert.equal(labeled.name,'مثلث خنثی');
        assert.equal(labeled.patternFamily,'corrective');
        assert.equal((await page.locator('#chart').boundingBox()).top,chart.top);
        const inside=await chartPoint('(()=>{const {x,y,w,h}=rangeBounds(boxes[0]);return [x+w/2,y+h*.68];})()');
        await drag(inside,[inside[0]+42,inside[1]]);
        const movedBox=(await state(page,'vebmallat','6M')).boxes[0];
        assert(movedBox.from>initialBox.from);
        assert.equal(movedBox.to-movedBox.from,initialBox.to-initialBox.from);
        for(const [corner,dx,dy,edge,price] of [
            [0,-17,-17,'left','high'],[1,17,-17,'right','high'],
            [2,19,19,'right','low'],[3,-19,19,'left','low']
        ]){
            const from=await chartPoint('boxCorners(rangeBounds(boxes[0]))['+corner+'].point');
            const before=await page.evaluate(()=>({edges:boxAxes(boxes[0]),prices:boxPrices(boxes[0])}));
            await drag(from,[from[0]+dx,from[1]+dy]);
            const box=(await state(page,'vebmallat','6M')).boxes[0];
            assert.notEqual(box.edgeAxes[edge],before.edges[edge]);
            assert.notEqual(box.priceBounds[price],before.prices[price]);
            const otherEdge=edge==='left'?'right':'left',otherPrice=price==='high'?'low':'high';
            assert.equal(box.edgeAxes[otherEdge],before.edges[otherEdge]);
            assert.equal(box.priceBounds[otherPrice],before.prices[otherPrice]);
        }
        await click('review');
        assert((await text('report')).includes('مثلث خنثی'));
        await click('cash');
        console.log('PASS single-row tools, independent box settings, two pattern families, four corners and updated report');

        await chooseTool('lineTool');
        await drag(await chartPoint('[160,75]'),await chartPoint('[270,100]'));
        const lineBefore=(await state(page,'vebmallat','6M')).annotations[0];
        assert.equal(lineBefore.kind,'trend');
        const lineMid=await chartPoint('(()=>{const [[a,b],[c,d]]=screenPositions(annotations[0]);return [(a+c)/2,(b+d)/2];})()');
        await drag(lineMid,[lineMid[0]+22,lineMid[1]+25]);
        const lineAfter=(await state(page,'vebmallat','6M')).annotations[0];
        assert.notDeepEqual(lineBefore.anchors,lineAfter.anchors);
        const handle=await chartPoint('screenPositions(annotations[0])[1]');
        await drag(handle,[handle[0]+20,handle[1]-22]);
        const resizedLine=(await state(page,'vebmallat','6M')).annotations[0];
        assert.deepEqual(resizedLine.anchors[0],lineAfter.anchors[0]);
        assert.notDeepEqual(resizedLine.anchors[1],lineAfter.anchors[1]);

        await chooseTool('fibTool');
        await settings();
        await page.locator('#fibKind').selectOption('projection');
        await page.locator('#fibLevels').fill('۳۸٫۲، ۱۰۰، ۱۶۱٫۸');
        await click('applyFib');
        await drag(await chartPoint('[73,245]'),await chartPoint('[120,225]'));
        await page.touchscreen.tap(...await chartPoint('[180,210]'));
        const projection=(await state(page,'vebmallat','6M')).annotations[1];
        assert.deepEqual(projection.levels,[38.2,100,161.8]);
        assert.equal(projection.anchors.length,3);
        await settings();
        await page.locator('#fibLevels').fill('50, 100, 200');
        await click('applyFib');
        assert.deepEqual((await state(page,'vebmallat','6M')).annotations[1].levels,[50,100,200]);
        const levelPoint=await chartPoint('fibGrip(annotationLines(annotations[1]).slice(1))');
        const beforeLogFib=await page.evaluate(()=>({
            anchors:annotations[1].anchors,levels:fibRows(annotations[1]).map(([,price])=>price)
        }));
        await drag(levelPoint,[levelPoint[0]+20,levelPoint[1]-18]);
        const afterLogFib=await page.evaluate(()=>({
            anchors:annotations[1].anchors,levels:fibRows(annotations[1]).map(([,price])=>price)
        }));
        assert.notDeepEqual(afterLogFib.anchors,beforeLogFib.anchors);
        const multiplier=afterLogFib.anchors[0][1]/beforeLogFib.anchors[0][1];
        assert(Math.abs(multiplier-1)>.001);
        afterLogFib.levels.forEach((price,i)=>assert(Math.abs(price/beforeLogFib.levels[i]-multiplier)<1e-9));
        for(const variant of ['retracement','extension']){
            await chooseTool('fibTool');
            await settings();
            await page.locator('#fibKind').selectOption(variant);
            await click('applyFib');
            await drag(await chartPoint('[80,145]'),await chartPoint('[150,185]'));
            const fibonacci=(await state(page,'vebmallat','6M')).annotations.at(-1);
            assert.equal(fibonacci.fibKind,variant);
            assert.equal(fibonacci.anchors.length,2);
        }

        await chooseTool('mark');
        await cashPoint(46);
        const waveBefore=(await state(page,'vebmallat','6M')).count[0];
        await drag(await wavePoint(waveBefore),await wavePoint(57));
        assert.notEqual((await state(page,'vebmallat','6M')).count[0],waveBefore);
        await chooseTool('textTool');
        await page.touchscreen.tap(...await chartPoint('[210,270]'));
        await page.locator('#onChartLabel').fill('یادداشت موج');
        await page.evaluate(()=>get('onChartLabel').blur());
        const final=(await state(page,'vebmallat','6M'));
        assert.equal(final.annotations.at(-1).label,'یادداشت موج');
        await page.locator('#timeframe').selectOption('2');
        assert.equal(await page.evaluate(()=>annotations.length),0);
        await page.locator('#timeframe').selectOption('1');
        await page.reload();
        assert.deepEqual(await state(page,'vebmallat','6M'),final);
        assert.equal(await page.evaluate(()=>annotations.length),5);
        console.log('PASS line/handle movement, three Fib tools, movable wave labels, inline text and workspace isolation');
        await page.evaluate(()=>{window.confirm=()=>true;});
        await page.evaluate(()=>{selectCashTarget({type:'annotation',index:1});refresh();});
        await settings();
        await click('deleteTool');
        assert.equal((await state(page,'vebmallat','6M')).annotations.length,4);
        await page.evaluate(()=>{selectCashTarget({type:'box',index:0});refresh();});
        await settings();
        await click('deleteTool');
        assert.equal((await state(page,'vebmallat','6M')).boxes.length,0);
        console.log('PASS removing a Fibonacci and an analysis rectangle');
        await page.setViewportSize({width:320,height:690});
        await pause(page);
        const compact=await page.evaluate(()=>{
            const buttons=[...get('chartRow').querySelectorAll('button')].filter(button=>!button.hidden);
            const positions=buttons.map(button=>button.getBoundingClientRect());
            const first=positions[0];
            return {width:document.documentElement.clientWidth, positions:positions.map(r=>r.toJSON()),
                fits:positions.every(rect=>Math.abs(rect.top-first.top)<1 &&
                rect.left>=0 && rect.right<=document.documentElement.clientWidth)};
        });
        assert(compact.fits,JSON.stringify(compact));
        await click('toolsToggle');
        assert((await page.locator('#tools button:not([hidden])').count())===6);
        assert(await page.locator('#tools').isVisible());
        await click('toolsToggle');
        const magnet=await page.evaluate(()=>{
            for(let i=1;i<cash.length-1;i++){
                const price=cash[i].price;
                if((price-cash[i-1].price)*(price-cash[i+1].price)<=0)continue;
                const x=plot.X(i),y=plot.Y(price);
                if(x<plot.left+25 || x>plot.right-25 || y<plot.top+25 || y>plot.bottom-25)continue;
                const touch={x:x+4,y:y+3};
                const disabled=boxAnchor(touch,{magnet:'off'});
                const weak=boxAnchor(touch,{magnet:'weak'});
                if(weak[0]===axes[i] && weak[1]===price && disabled[0]!==axes[i])return true;
            }
            return false;
        });
        assert(magnet);
        console.log('PASS compact 320px row and rectangle pivot magnet');
        await page.setViewportSize({width:413,height:850});
        await click('fit');
        const rangeBefore=await page.evaluate(()=>({start,span,range:{low:plot.low,high:plot.high}}));
        const cashLeft=await chartPoint('[24,(plot.top+plot.bottom)/2]');
        await drag(cashLeft,[cashLeft[0],cashLeft[1]-55]);
        const priceZoom=await page.evaluate(()=>({start,span,range:cashPriceRange}));
        assert.equal(priceZoom.span,rangeBefore.span);
        assert.equal(priceZoom.start,rangeBefore.start);
        assert(priceZoom.range.high-priceZoom.range.low<rangeBefore.range.high-rangeBefore.range.low);
        const cashBottom=await chartPoint('[(plot.left+plot.right)/2,plot.bottom+17]');
        await drag(cashBottom,[cashBottom[0]+58,cashBottom[1]]);
        const timeZoom=await page.evaluate(()=>({start,span,range:cashPriceRange}));
        assert(timeZoom.span<priceZoom.span);
        assert.deepEqual(timeZoom.range,priceZoom.range);
        await click('excel');
        await click('fit');
        const excelLeft=await chartPoint('[24,(excelRegion().top+excelRegion().bottom)/2]');
        await drag(excelLeft,[excelLeft[0],excelLeft[1]-58]);
        const ezY=await page.evaluate(()=>excelViewport);
        assert.equal(ezY.scaleX,1);
        assert(ezY.scaleY>1);
        const excelBottom=await chartPoint('[excelRegion().cx,excelRegion().bottom+17]');
        await drag(excelBottom,[excelBottom[0]+60,excelBottom[1]]);
        const ezXY=await page.evaluate(()=>excelViewport);
        assert(ezXY.scaleX>1);
        assert.equal(ezXY.scaleY,ezY.scaleY);
        await page.reload();
        assert.deepEqual(await page.evaluate(()=>excelViewport),ezXY);
        assert.deepEqual(await page.evaluate(()=>cashPriceRange),timeZoom.range);
        console.log('PASS independent touch zoom on both axes in both views, with persisted scale and anchors');
        await click('fit');
        const beforePan=await chartPoint('[plot.right-38,plot.top+28]');
        const rangeAtFit=await page.evaluate(()=>plot.high-plot.low);
        const spanAtFit=await page.evaluate(()=>span);
        await drag(beforePan,[beforePan[0]-30,beforePan[1]+45]);
        const freeCash=await page.evaluate(()=>({start,span,range:cashPriceRange}));
        assert(freeCash.start>0);
        assert.equal(freeCash.span,spanAtFit);
        assert(Math.abs((freeCash.range.high-freeCash.range.low)-rangeAtFit)<1e-9);
        await click('excel');
        await click('fit');
        const freeExcelPoint=await chartPoint('[excelRegion().right-38,excelRegion().top+12]');
        await drag(freeExcelPoint,[freeExcelPoint[0]-38,freeExcelPoint[1]+40]);
        const freeExcel=await page.evaluate(()=>excelViewport);
        assert.deepEqual([freeExcel.scaleX,freeExcel.scaleY],[1,1]);
        assert(freeExcel.x>.5 && freeExcel.y<.5);
        await click('cash');
        await click('fit');
        console.log('PASS free pan at full scale from within both chart views');


        await chooseTool('lineTool');
        await settings();
        await page.locator('#drawingColor').fill('#2299ff');
        await page.evaluate(()=>get('drawingColor').dispatchEvent(new Event('change')));
        await page.locator('#drawingWeight').fill('3.5');
        await page.evaluate(()=>get('drawingWeight').dispatchEvent(new Event('change')));
        await page.locator('#drawingStroke').selectOption('dash');
        await click('settingsToggle');
        await drag(await chartPoint('[105,115]'),await chartPoint('[205,155]'));
        const addedLine=await page.evaluate(()=>annotations.at(-1));
        assert.deepEqual(addedLine.style,{color:'#2299ff',weight:3.5,stroke:'dash'});
        await page.evaluate(()=>{selectCashTarget({type:'annotation',index:annotations.findIndex(a=>a.kind==='fib')});refresh();});
        await settings();
        await page.locator('#drawingFont').fill('19');
        await page.evaluate(()=>get('drawingFont').dispatchEvent(new Event('change')));
        const targetLevel=await page.evaluate(()=>String(annotations[selectedTool].levels[0]));
        await page.locator('#fibLevelStyle').selectOption(targetLevel);
        await page.locator('#drawingStroke').selectOption('dot');
        const styled=await page.evaluate(()=>{
            const drawing=annotations[selectedTool],key=get('fibLevelStyle').value;
            return {base:drawingStyle(drawing),level:drawingStyle(drawing,key)};
        });
        assert.equal(styled.base.fontSize,19);
        assert.equal(styled.base.stroke,'solid');
        assert.equal(styled.level.stroke,'dot');
        await click('settingsToggle');
        await page.reload();
        assert(await page.evaluate(()=>annotations.some(a=>a.style?.fontSize===19)));
        console.log('PASS individual line style, global Fibonacci style and per-level override');

        const chartHeight=(await page.locator('#chart').boundingBox()).height;
        assert(chartHeight>=.62*850);
        assert(!(await page.locator('#export').isVisible()));
        await click('symbolToggle');
        assert(await page.locator('#export').isVisible());
        assert(await page.locator('#exportExcel').isVisible());
        await page.evaluate(()=>{
            window.NeoWaveAndroid={openSymbolFile(token){
                receiveSymbolPart(token,'csv','Date;Cash\r\n1405/01/01;۱٬۰۰۰\r\n1405/01/08;۱٬۲۰۰\r\n1405/01/15;۱٬۴۰۰');
                finishSymbolImport(token,'csv',null,'نماد آزمایشی.csv');
            }};
        });
        await click('importData');
        assert.equal(await value('importSymbolName'),'نماد آزمایشی');
        await page.locator('.importSheet input[type=text]').fill('هفتگی');
        await click('useSheet');
        const importedId=await page.evaluate(()=>symbol.id);
        assert.equal(await page.evaluate(()=>symbol.name),'نماد آزمایشی');
        assert.deepEqual(await page.evaluate(()=>cash.map(p=>p.price)),[1000,1200,1400]);
        assert.equal(await page.evaluate(()=>timeframe),'w1');
        assert(!(await page.locator('#symbolManager').isVisible()));

        const fixtures=(process.env.NEOWAVE_XLSX_FIXTURES || '').split('|').filter(Boolean);
        for(const fixture of fixtures){
            const xmlPaths=execFileSync('unzip',['-Z1',fixture]).toString().split('\n').filter(path=>
                /^(xl\/(workbook.xml|_rels\/workbook.xml.rels|sharedStrings.xml|worksheets\/[^/]+.xml))$/.test(path));
            const files=Object.fromEntries(xmlPaths.map(path=>[path,execFileSync('unzip',['-p',fixture,path]).toString()]));
            const filename=require('node:path').basename(fixture);
            await click('symbolToggle');
            await page.evaluate(({files,filename})=>{
                window.NeoWaveAndroid={openSymbolFile(token){
                    Object.entries(files).forEach(([path,xml])=>receiveSymbolPart(token,path,xml));
                    finishSymbolImport(token,'xlsx',null,filename);
                }};
            },{files,filename});
            await click('importData');
            assert(await page.locator('#sheetChooser').isVisible());
            assert.equal(await value('importSymbolName'),filename.replace(/\.xlsx$/,''));
            const selected=await page.evaluate(()=>[...get('importSheets').children]
                .filter(row=>row.children[0].checked).map(row=>row.children[2].value));
            assert(selected.includes('1M') && selected.includes('6M') && selected.includes('2.5Y'));
            const edited='آزمون '+filename.replace(/\.xlsx$/,'');
            await page.locator('#importSymbolName').fill(edited);
            await page.evaluate(()=>{
                const row=[...get('importSheets').children].find(row=>row.children[2].value==='6M');
                row.children[2].value='H4';
                row.children[2].dispatchEvent(new Event('input'));
            });
            await click('useSheet');
            assert.equal(await page.evaluate(()=>symbol.name),edited);
            assert.equal(await page.evaluate(()=>timeframe),'1M');
            assert((await page.evaluate(()=>cash.length))>10);
            assert(await page.evaluate(()=>'4h' in symbol.frames && !('6M' in symbol.frames)));
        }
        const headerless=process.env.NEOWAVE_HEADERLESS_XLSX;
        if(headerless){
            const files=Object.fromEntries(execFileSync('unzip',['-Z1',headerless]).toString().split('\n')
                .filter(path=>/^(xl\/(workbook.xml|_rels\/workbook.xml.rels|sharedStrings.xml|worksheets\/[^/]+.xml))$/.test(path))
                .map(path=>[path,execFileSync('unzip',['-p',headerless,path]).toString()]));
            await click('symbolToggle');
            await page.evaluate(files=>{
                window.NeoWaveAndroid={openSymbolFile(token){
                    for(const [path,xml] of Object.entries(files))receiveSymbolPart(token,path,xml);
                    finishSymbolImport(token,'xlsx',null,'XAUUSD 1.xlsx');
                }};
            },files);
            await click('importData');
            const preview=await page.evaluate(()=>[...get('importSheets').children].map(row=>({
                frame:row.children[2].value,column:Number(row.children[3].value),
                samples:row.children[3].selectedOptions[0].textContent,selected:row.children[0].checked
            })));
            assert.deepEqual(preview.map(row=>row.frame),['6M','1M','w1','d1','288m']);
            assert.deepEqual(preview.map(row=>row.column),[2,2,3,2,2]);
            assert(preview.every(row=>!row.selected && row.samples.includes('پیشنهاد')));
            await click('useSheet');
            assert((await text('symbolMessage')).includes('دست‌کم یک برگه'));
            await page.evaluate(()=>{
                const rows=[...get('importSheets').children];
                const first=rows[0],chooser=first.children[3];
                chooser.value='0';
                chooser.dispatchEvent(new Event('change'));
                if(!first.children[0].checked)throw Error('Changing column must select the sheet');
                chooser.value='2';
                chooser.dispatchEvent(new Event('change'));
                rows.forEach(row=>{row.children[0].checked=true;});
            });
            await click('useSheet');
            assert.equal(await page.evaluate(()=>symbol.name),'XAUUSD 1');
            assert.deepEqual(await page.evaluate(()=>Object.fromEntries(Object.entries(symbol.frames)
                .map(([key,value])=>[key,value.cash.length]))),{'6M':30,'1M':70,w1:50,d1:98,'288m':54});
            assert.equal(await page.evaluate(()=>symbol.frames['6M'].cash[0].price),1346.743);
            assert(!(await page.locator('#symbolManager').isVisible()));
            console.log('PASS exact five-sheet headerless XAUUSD workbook and explicit column confirmation');
        }
        await page.evaluate(id=>showSymbol(id),importedId);
        await click('symbolToggle');
        await page.evaluate(()=>{
            window.NeoWaveAndroid={saveWorkbook(rows,filename,tab){
                window.workbookExport={rows:JSON.parse(rows),filename,tab};
            }};
        });
        await click('exportExcel');
        const workbook=await page.evaluate(()=>window.workbookExport);
        assert.equal(workbook.filename,'نماد آزمایشی-w1.xlsx');
        assert.equal(workbook.tab,'w1');
        assert.deepEqual(workbook.rows.map(row=>row[1]),[1000,1200,1400]);
        await page.evaluate(()=>{
            window.NeoWaveAndroid.openSymbolFile=token=>finishSymbolImport(token,null,'فایل خوانده نشد.');
        });
        await click('addFrameFile');
        assert.equal(await text('symbolMessage'),'فایل خوانده نشد.');
        await page.evaluate(()=>{count=[0,1];persistWorkspace();});
        const importedTime=await page.evaluate(()=>timeframe);
        await click('renameSymbol');
        await page.locator('#symbolName').fill('نام ویرایش‌شده');
        await page.evaluate(()=>get('symbolEdit').dispatchEvent(new Event('submit',{cancelable:true})));
        assert.equal(await page.evaluate(()=>symbol.id),importedId);
        assert.deepEqual((await state(page,importedId,importedTime)).count,[0,1]);
        await page.reload();
        assert.equal(await page.evaluate(()=>symbol.name),'نام ویرایش‌شده');
        assert.deepEqual(await page.evaluate(()=>count),[0,1]);
        await click('symbolToggle');
        await page.evaluate(()=>{window.confirm=message=>{window.deletePrompt=message;return true;};});
        await click('removeSymbol');
        assert((await page.evaluate(()=>window.deletePrompt)).includes('تمام تحلیل‌ها'));
        assert.equal(await state(page,importedId,importedTime),null);
        await page.reload();
        assert.equal(await page.evaluate(id=>symbolEntries.some(entry=>entry.id===id),importedId),false);
        console.log('PASS direct import from CSV and real XLSX files, editable names and timeframes, diagnostics, taller chart and export routing');
        await page.setViewportSize({width:320,height:690});
        await pause(page);
        const shell=await page.evaluate(()=>{
            const symbol=get('symbolToggle').getBoundingClientRect();
            const frame=get('timeframe').getBoundingClientRect();
            const mode=get('analysisMode').getBoundingClientRect();
            const choices=[...get('analysisMode').options].map(option=>option.value);
            const toolbar=get('chartRow').getBoundingClientRect();
            return {singleTopRow:Math.max(symbol.top,frame.top,mode.top)-Math.min(symbol.top,frame.top,mode.top)<=2,
                choices,toolbarBelow:toolbar.top>=symbol.bottom,hasTabbar:!!get('tabbar')};
        });
        assert.deepEqual(shell,{singleTopRow:true,choices:['cash','review','excel'],toolbarBelow:true,hasTabbar:false});
        await click('symbolToggle');
        assert(await page.locator('#symbolList button[aria-current=true]').isVisible());
        assert(await page.locator('#importData').isVisible());
        assert(await page.locator('#exportExcel').isVisible());
        await click('closeSymbols');
        await page.setViewportSize({width:413,height:850});
        await selectSymbol(0);
        await page.locator('#timeframe').selectOption('2');
        await click('cash');
        await click('toolsToggle');
        assert(await page.locator('#savedReports').isVisible());
        await click('savedReports');
        assert(await page.locator('#reportBack').isVisible());
        assert(await page.locator('#chart').isVisible());
        assert.equal(await text('report'),legacyReport);
        await click('reportBack');
        assert(await page.locator('#chart').isVisible());
        console.log('PASS two control rows, three analysis modes, integrated symbols and review over raw chart');

        await click('chartSettingsToggle');
        assert(await page.locator('#chartSettings').isVisible());
        await page.locator('#chartLineColor').fill('#e4a02c');
        await page.evaluate(()=>get('chartLineColor').dispatchEvent(new Event('change')));
        await page.locator('#chartBackground').fill('#f5f0ea');
        await page.evaluate(()=>get('chartBackground').dispatchEvent(new Event('change')));
        await page.locator('#chartWeight').fill('3.5');
        await page.evaluate(()=>get('chartWeight').dispatchEvent(new Event('change')));
        await page.locator('#chartStroke').selectOption('dash');
        await page.locator('#chartScale').selectOption('linear');
        await pause(page);
        const shown=await page.evaluate(()=>({
            ...chartStyle,pixel:Array.from(ctx.getImageData(3,3,1,1).data),
            firstGap:plot.Y(100)-plot.Y(200),secondGap:plot.Y(200)-plot.Y(300)
        }));
        assert.equal(shown.color,'#e4a02c');
        assert.equal(shown.background,'#f5f0ea');
        assert.equal(shown.weight,3.5);
        assert.equal(shown.stroke,'dash');
        assert.deepEqual(shown.pixel,[245,240,234,255]);
        assert(Math.abs(shown.firstGap-shown.secondGap)<1e-9);
        assert((await text('priceScale')).includes('خطی'));
        assert.equal(await page.evaluate(()=>fibRows({fibKind:'retracement',anchors:[[0,100],[1,400]],levels:[50]})[0][1]),250);
        await click('closeChartSettings');
        await click('excel');
        await pause(page);
        assert.equal(await page.evaluate(()=>chartStyle.scale),'source');
        assert.equal(await page.evaluate(()=>chartStyle.color),null);
        await click('chartSettingsToggle');
        await page.locator('#chartScale').selectOption('linear');
        await click('closeChartSettings');
        await pause(page);
        const excelProjection=await page.evaluate(()=>{
            const axis=refBounds.axis;
            const [,top,,bottom]=reference.preview.bounds;
            const source=top+(bottom-top)*.37, transformed=axis.project(source);
            return {inverse:axis.unproject(transformed)-source,delta:source-transformed,
                first:axis.priceAt(top),middle:axis.priceAt((top+bottom)/2),last:axis.priceAt(bottom)};
        });
        assert(Math.abs(excelProjection.inverse)<1e-9 && Math.abs(excelProjection.delta)>1e-4);
        assert(Math.abs(excelProjection.middle-(excelProjection.first+excelProjection.last)/2)<1e-8);
        await page.reload();
        assert.equal(await page.evaluate(()=>chartStyle.scale),'linear');
        assert.equal(await page.evaluate(()=>chartStyle.color),'#e4a02c');
        await page.locator('#timeframe').selectOption('1');
        assert.equal(await page.evaluate(()=>chartStyle.scale),'log');
        await page.locator('#timeframe').selectOption('2');
        await click('chartSettingsToggle');
        await page.locator('[data-chart-preset=default]').click();
        await pause(page);
        assert.equal(await page.evaluate(()=>chartStyle.scale),'log');
        assert.equal(await page.evaluate(()=>chartStyle.color),null);
        await click('closeChartSettings');
        console.log('PASS live chart styling, real linear/log projections, preferences per symbol/timeframe and restore defaults');
        const nori=process.env.NEOWAVE_NORI_XLSX;
        if(nori){
            const files=Object.fromEntries(execFileSync('unzip',['-Z1',nori]).toString().split('\n')
                .filter(path=>/^xl\/(?:workbook.xml|_rels\/workbook.xml.rels|sharedStrings.xml|(?:worksheets|drawings|charts|theme)\/(?:_rels\/)?[^/]+\.xml(?:\.rels)?)$/.test(path))
                .map(path=>[path,execFileSync('unzip',['-p',nori,path]).toString()]));
            const setupNativeImport=()=>page.evaluate(files=>{
                window.NeoWaveAndroid={openSymbolFile(token){
                    for(const [path,xml] of Object.entries(files))receiveSymbolPart(token,path,xml);
                    finishSymbolImport(token,'xlsx',null,'nori.xlsx');
                }};
            },files);
            await setupNativeImport();
            await click('symbolToggle');
            await click('importData');
            assert(await page.locator('#sheetChooser').isVisible());
            assert.equal(await value('importSymbolName'),'nori');
            await click('useSheet');
            assert.equal(await page.evaluate(()=>symbol.name),'nori');
            const imported=await page.evaluate(()=>Object.fromEntries(Object.entries(symbol.frames).map(([frame,data])=>
                [frame,Object.fromEntries(Object.entries(data.excel.charts).map(([chart,entry])=>[chart,entry.drawings.length]))])));
            assert.deepEqual(imported,{
                '2.5Y':{chart1:10,chart2:7},
                '6M':{chart3:14,chart4:5},
                '1M':{chart5:25,chart6:0}
            });
            assert(await page.evaluate(()=>symbol.frames['6M'].excel.charts.chart4.drawings
                .some(drawing=>drawing.kind==='rect' && drawing.source==='Rectangle 6')));
            const noriId=await page.evaluate(()=>symbol.id);
            await click('excel');
            assert(await page.locator('#chart').isVisible());
            await settings();
            assert.equal(await page.locator('#excelChart option').count(),2);
            await page.locator('#excelLabel').fill('ویرایش نوری');
            await click('excelRename');
            const manual=await page.evaluate(()=>({key:excelChartKey,drawing:reference.drawings[0]}));
            const keys=await page.evaluate(()=>Object.keys(frame.excel.charts));
            await page.locator('#excelChart').selectOption(String(keys.findIndex(key=>key!==manual.key)));
            await page.locator('#excelChart').selectOption(String(keys.indexOf(manual.key)));
            assert.equal(await value('excelLabel'),'ویرایش نوری');
            await click('cash');
            await page.evaluate(()=>{count=[0,1];persistWorkspace();});
            await setupNativeImport();
            await click('symbolToggle');
            await click('addFrameFile');
            await click('useSheet');
            assert.equal(await page.evaluate(()=>symbol.id),noriId);
            assert.deepEqual(await page.evaluate(()=>count),[0,1]);
            await click('excel');
            assert.deepEqual(await page.evaluate(()=>reference.drawings[0]),manual.drawing);
            assert.notEqual(await page.evaluate(()=>originalDrawings[0].label),'ویرایش نوری');
            await page.reload();
            await click('excel');
            assert.deepEqual(await page.evaluate(()=>reference.drawings[0]),manual.drawing);
            await click('review');
            assert(await page.locator('#chart').isVisible());
            await click('reportNewRange');
            assert(!(await page.locator('#reportPanel').isVisible()));
            await cashPoint(9);
            await cashPoint(23);
            assert(await page.locator('#reportPattern').isVisible());
            await page.locator('#reportPattern').selectOption('زیگزاگ');
            assert((await text('report')).includes('زیگزاگ'));
            assert.equal(await page.evaluate(()=>boxes.filter(box=>!box.reviewOnly).length),0);
            assert.deepEqual(await page.evaluate(()=>count),[0,1]);
            console.log('PASS new review-only range and pattern report over the raw chart');
            console.log('PASS real nori: six Excel charts, imported drawings, chart selection, reattachment and preserved edits');
        }
        if(process.env.NEOWAVE_SCREENSHOT){
            const result=await page.send('Page.captureScreenshot',{format:'png'});
            require('node:fs').writeFileSync(process.env.NEOWAVE_SCREENSHOT,Buffer.from(result.data,'base64'));
        }
        assert.deepEqual(errors,[]);
        console.log('PASS independent workspace, legacy preservation and report/drawing/view restoration after reload');
    } finally {
        page.close();
        server.close();
    }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
