'use strict';
const get = id => document.getElementById(id);
const canvas = get('chart');
const ctx = canvas.getContext('2d');
const labels = {letters:['0',...'ABCDEFGHI'],numbers:['0',...'12345']};
const frameNames = {'2.5Y':'۲٫۵ ساله', '6M':'شش‌ماهه', '1M':'ماهانه', w1:'هفتگی', d1:'روزانه'};
const libraryKey = 'neowave-mobile-library-v3';
const clone = value => JSON.parse(JSON.stringify(value));
const clamp = (value,min,max) => Math.max(min,Math.min(max,value));
const format = new Intl.NumberFormat('fa-IR',{maximumFractionDigits:3});
let symbol, timeframe, frame, cash, axes, end, reference, originalDrawings, workspaceKey;
let count, family, boxes, activeBox, excelIndex, excelViewport, start, span, cashPriceRange, dataPriceLimits;
let mode = 'mark', view = 'cash', editIndex = 0;
let excelChartKey, excelStates, viewStyles;
let boxStart = null, candidate = null, moveExcel = false, storageOK = true;
let width, height, plot, refBounds, renderQueued = false;
const pointers = new Map();
let gesture, pinch;
let viewportDirty = false;

function readStorage(key) {
    try { return JSON.parse(localStorage.getItem(key)); }
    catch { return null; }
}

function writeStorage(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); storageOK = true; }
    catch { storageOK = false; }
}

function drawingKeys(drawings,legacy=false){
    const seen=new Map();
    return drawings.map((drawing,index)=>{
        const key=(!legacy && drawing.id) ||
            (drawing.source?'legacy:'+drawing.source:'legacy-index:'+index);
        const count=seen.get(key) ?? 0;
        seen.set(key,count+1);
        return key+'@'+count;
    });
}

function rememberExcelChart(){
    if(!reference)return;
    const edits={...excelStates[excelChartKey]?.edits};
    const keys=drawingKeys(originalDrawings),oldKeys=drawingKeys(originalDrawings,true);
    originalDrawings.forEach((base,index)=>{
        const current=reference.drawings[index],patch={};
        for(const property of ['anchors','label','visible']){
            if(JSON.stringify(base[property])!==JSON.stringify(current[property]))patch[property]=current[property];
        }
        if(oldKeys[index]!==keys[index])delete edits[oldKeys[index]];
        if(Object.keys(patch).length)edits[keys[index]]=patch;
        else delete edits[keys[index]];
    });
    excelStates[excelChartKey]={edits,viewport:excelViewport,selected:keys[excelIndex]};
}

function makeChartReference(chart,key){
    const edits=excelStates[key]?.edits ?? {};
    const keys=drawingKeys(chart.drawings),oldKeys=drawingKeys(chart.drawings,true);
    return {...chart,drawings:chart.drawings.map((draw,index)=>({
        ...clone(draw),...(edits[keys[index]] ?? edits[oldKeys[index]])
    }))};
}

function loadExcelChart(key,legacy){
    excelChartKey=key;
    const chart=frame.excel.charts[key];
    originalDrawings=chart?.drawings ?? [];
    reference=chart?makeChartReference(chart,key):null;
    const saved=excelStates[key];
    const keys=drawingKeys(originalDrawings);
    const storedSelection=keys.indexOf(saved?.selected);
    excelIndex=storedSelection>=0?storedSelection:clamp(legacy?.excelIndex ?? 0,0,Math.max(0,keys.length-1));
    if(reference && !saved && Array.isArray(legacy?.drawings)){
        const legacyKeys=drawingKeys(legacy.drawings),oldKeys=drawingKeys(originalDrawings,true);
        const byIdentity=new Map(legacyKeys.map((id,i)=>[id,legacy.drawings[i]]));
        reference.drawings=reference.drawings.map((original,i)=>{
            const old=byIdentity.get(keys[i]) ?? byIdentity.get(oldKeys[i]) ??
                (legacy.drawings.length===keys.length && !original.id?legacy.drawings[i]:null);
            if(!old)return original;
            return {...original,anchors:old.anchors,label:old.label,...(old.visible===undefined?{}:{visible:old.visible})};
        });
    }
    const viewport=saved?.viewport ?? legacy?.excelViewport;
    excelViewport={scaleX:viewport?.scaleX ?? viewport?.scale ?? 1,
        scaleY:viewport?.scaleY ?? viewport?.scale ?? 1,x:viewport?.x ?? .5,y:viewport?.y ?? .5};
    refBounds=undefined;
    loadExcelLabel();
}

function persistWorkspace() {
    rememberExcelChart();
    writeStorage(workspaceKey,{
        count,family,boxes,activeBox,annotations,excelChartKey,excelStates,viewStyles,
        cashViewport:{start,span,...(cashPriceRange?{priceRange:cashPriceRange}:{})}
    });
}

function updateDataPriceLimits(){
    dataPriceLimits=cash.reduce(([min,max],point)=>{
        const value=priceCoordinate(point.price,viewStyles.cash.scale);
        return [Math.min(value,min),Math.max(value,max)];
    },[Infinity,-Infinity]);
}

function loadWorkspace(nextSymbol, nextFrame) {
    symbol = nextSymbol;
    timeframe = nextFrame;
    frame = symbol.frames[timeframe] ?? emptyFrame;
    cash = frame.cash;
    axes = cash.map(point => point.row - cash[0].row);
    end = Math.max(1, axes.at(-1) ?? 0);
    workspaceKey = workspacePrefix + symbol.id + ':' + timeframe;
    let saved = readStorage(workspaceKey);
    if (!saved && symbol.id === 'kechad' && timeframe === '1M') {
        const waves = readStorage('neowave-kechad-1m-v1');
        const project = readStorage('neowave-kechad-workspace-v2');
        saved = {...waves, ...project};
    }
    family = Object.prototype.hasOwnProperty.call(labels,saved?.family) ? saved.family : 'letters';
    count = Array.isArray(saved?.count) ? saved.count.slice(0, labels[family].length)
        .filter((i,j,a) => Number.isInteger(i) && i >= 0 && i < cash.length && (!j || i > a[j-1])) : [];
    boxes = Array.isArray(saved?.boxes) ? saved.boxes : [];
    activeBox = clamp(saved?.activeBox ?? boxes.length-1, -1, boxes.length-1);
    resetDrawingTools(saved);
    excelStates=saved?.excelStates ?? {};
    const preferred=saved?.excelChartKey;
    loadExcelChart(frame.excel.charts[preferred]?preferred:frame.chart,saved);
    span=clamp(saved?.cashViewport?.span ?? end,Math.min(2,end),end);
    start=clampCashStart(saved?.cashViewport?.start ?? 0,span);
    viewStyles={cash:{...chartDefaults,...(saved?.viewStyles?.cash ?? saved?.chartStyle)},
        excel:{...excelChartDefaults,...saved?.viewStyles?.excel}};
    chartStyle=viewStyles[view==='excel'?'excel':'cash'];
    updateDataPriceLimits();
    cashPriceRange=saved?.cashViewport?.priceRange ?? null;
    mode = 'pan';
    editIndex = 0;
    boxStart = candidate = null;
    moveExcel = false;
    plot = refBounds = undefined;
    get('labelSide').value = 'top';
    loadExcelLabel();
}

function queueRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => {
        renderQueued = false;
        render();
    });
}

function line(points,color,weight) {
    if (!points.length) return;
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (let i=1; i<points.length; i++) ctx.lineTo(...points[i]);
    ctx.strokeStyle = color;
    ctx.lineWidth = weight;
    ctx.stroke();
}
function text(value,x,y,color='#b5cfe2',align='left') {
    ctx.fillStyle=color;
    ctx.textAlign=align;
    ctx.fillText(value,x,y);
}
function excelPriceProjection(preview){
    const [first,second]=preview.ticks;
    const [,top,,bottom]=preview.bounds;
    const base=Number(reference.scale.logBase);
    const initial=first?Number(String(first[1]).replace(/,/g,'')):NaN;
    let domain=preview.priceDomain;
    if(!domain && base>1 && initial>0 && second && first[0]!==second[0]){
        const slope=Math.log(base)/(second[0]-first[0]);
        const price=y=>Math.exp(Math.log(initial)+(y-first[0])*slope);
        const a=price(top),b=price(bottom);
        domain={low:Math.min(a,b),high:Math.max(a,b),log:true,reversed:a<b};
    }
    const identity=value=>value;
    if(!domain || bottom<=top)return {project:identity,unproject:identity,priceAt:null};
    const source=domain.log?'log':'linear';
    const target=chartStyle.scale==='source'?source:chartStyle.scale;
    function mapping(scale){
        const low=priceCoordinate(domain.low,scale),high=priceCoordinate(domain.high,scale);
        const fraction=y=>{
            const offset=(y-top)/(bottom-top);
            return domain.reversed?offset:1-offset;
        };
        return {
            priceAt:y=>priceFromCoordinate(low+(high-low)*fraction(y),scale),
            yAt:price=>{
                const f=(priceCoordinate(price,scale)-low)/(high-low);
                return top+(bottom-top)*(domain.reversed?f:1-f);
            }
        };
    }
    const raw=mapping(source);
    if(source===target || (target==='log' && domain.low<=0)){
        return {project:identity,unproject:identity,priceAt:raw.priceAt};
    }
    const converted=mapping(target);
    return {
        project:y=>y<=top || y>=bottom?y:converted.yAt(raw.priceAt(y)),
        unproject:y=>y<=top || y>=bottom?y:raw.yAt(converted.priceAt(y)),
        priceAt:converted.priceAt
    };
}

function visibleExcelTicks(preview,region,mapY,axis){
    if(!axis.priceAt)return preview.ticks.map(([y,label])=>[mapY(y),label]);
    const top=Math.max(region.top,mapY(preview.bounds[1]));
    const bottom=Math.min(region.bottom,mapY(preview.bounds[3]));
    if(bottom<=top)return [];
    return Array.from({length:5},(_,i)=>{
        const y=top+(bottom-top)*i/4;
        return [y,format.format(axis.priceAt((y-refBounds.y)/refBounds.h))];
    });
}

function paintArrow(tip,other,color,weight){
    const dx=tip[0]-other[0],dy=tip[1]-other[1],length=Math.hypot(dx,dy);
    if(!length)return;
    const size=clamp(weight*4,6,14),ux=dx/length,uy=dy/length;
    ctx.fillStyle=color;
    ctx.beginPath();
    ctx.moveTo(...tip);
    ctx.lineTo(tip[0]-ux*size+uy*size*.4,tip[1]-uy*size-ux*size*.4);
    ctx.lineTo(tip[0]-ux*size-uy*size*.4,tip[1]-uy*size+ux*size*.4);
    ctx.closePath();
    ctx.fill();
}

function refPlot() {
    const preview=reference.preview;
    const region=excelRegion();
    const {w,h}=excelSize(excelViewport);
    const style=appearance();
    const axis=excelPriceProjection(preview);
    const X=x=>region.cx+(x-excelViewport.x)*w;
    const mapY=y=>region.cy+(y-excelViewport.y)*h;
    const Y=y=>mapY(axis.project(y));
    refBounds={x:X(0),y:mapY(0),w,h,axis};
    ctx.save();
    ctx.beginPath();
    ctx.rect(region.left,region.top,region.right-region.left,region.bottom-region.top);
    ctx.clip();
    const [l,,r]=preview.bounds;
    const ticks=visibleExcelTicks(preview,region,mapY,axis);
    for (const [y] of ticks) {
        line([[X(l),y],[X(r),y]],style.grid,1);
    }
    for(const path of preview.paths){
        ctx.setLineDash(lineDashes[chartStyle.stroke ?? path.style ?? 'solid']);
        line(path.points.map(([x,y])=>[X(x),Y(y)]),chartStyle.color ?? path.color,chartStyle.weight ?? path.width ?? 1.5);
    }
    ctx.setLineDash([]);
    for (const annotation of preview.annotations ?? []) {
        const [x,y] = annotation.point;
        const [dx,dy] = annotation.offset;
        text(annotation.text,X(x+dx),Y(y)+dy*h,style.ink);
    }
    for (const [index,drawing] of reference.drawings.entries()) {
        if (drawing.visible === false || !drawing.anchors.length) continue;
        const weight = drawing.width || 1;
        ctx.setLineDash(drawing.style==='dash' ? [5,4] : drawing.style==='dot' ? [1,3] : []);
        const points=drawing.anchors.map(([x,y])=>[X(x),Y(y)]);
        if (drawing.kind==='rect' && points.length>1) {
            const [[x,y],[a,b]]=points;
            if(drawing.fill){
                ctx.fillStyle=drawing.fill;
                ctx.fillRect(x,y,a-x,b-y);
            }
            ctx.strokeStyle=drawing.color;ctx.lineWidth=weight;
            ctx.strokeRect(x,y,a-x,b-y);
        }else if(drawing.kind!=='text'){
            line(points,drawing.color,weight);
            if(points.length>1 && drawing.arrows?.includes('headEnd'))paintArrow(points[0],points[1],drawing.color,weight);
            if(points.length>1 && drawing.arrows?.includes('tailEnd'))paintArrow(points.at(-1),points.at(-2),drawing.color,weight);
        }
        ctx.setLineDash([]);
        if (drawing.label) text(drawing.label,points[0][0],points[0][1],drawing.color);
        if (index===excelIndex) {
            ctx.strokeStyle='#008a91';ctx.lineWidth=2;
            ctx.strokeRect(points[0][0]-4,points[0][1]-4,8,8);
        }
    }
    ctx.restore();
    ctx.save();
    ctx.font='10px system-ui';
    for(const [row,label] of ticks){
        if(row>=region.top && row<=region.bottom)text(label,region.left-4,row+3,style.ink,'right');
    }
    const categories=preview.categories?.length ? preview.categories :
        cash.map((point,i)=>[l+(r-l)*i/Math.max(1,cash.length-1),point.stamp]);
    const inView=categories.filter(([x])=>X(x)>=region.left && X(x)<=region.right);
    if(inView.length){
        const indices=new Set([0,Math.floor(inView.length/2),inView.length-1]);
        for(const i of indices){
            const [x,label]=inView[i];
            text(String(label).slice(0,14),clamp(X(x),region.left+28,region.right-28),region.bottom+20,style.ink,'center');
        }
    }
    ctx.restore();
    paintZoomAxes(region);

}
function render() {
    const dpr = window.devicePixelRatio || 1;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    if (!width || !height) return;
    const pixelWidth = Math.round(width*dpr), pixelHeight = Math.round(height*dpr);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.clearRect(0,0,width,height);
    const style=appearance();
    ctx.fillStyle=style.background;
    ctx.fillRect(0,0,width,height);
    const priceLabel=get('priceScale');
    priceLabel.style.background=style.background;
    priceLabel.style.color=style.ink;
    ctx.font='12px system-ui';
    if (view==='excel') {
        syncChartLabel();
        if (reference) refPlot();
        return;
    }
    if (!cash.length) return;
    const left=55,right=width-14,top=22,bottom=height-38;
    const visible=cash.filter((_,i)=>axes[i]>=start && axes[i]<=start+span);
    const prices=(visible.length?visible:cash).map(point=>priceCoordinate(point.price));
    const min=Math.min(...prices),max=Math.max(...prices);
    const pad=Math.max(style.scale==='log'?.08:Math.max(Math.abs(max)*.015,Number.MIN_VALUE),(max-min)*.1);
    const {low,high}=cashPriceRange ?? {low:min-pad,high:max+pad};
    const axisX=axis=>left+(axis-start)*(right-left)/span;
    const axisAt=x=>start+(clamp(x,left,right)-left)*span/(right-left);
    const valueAt=y=>low+(bottom-clamp(y,top,bottom))*(high-low)/(bottom-top);
    const X=i=>axisX(axes[i]);
    const Y=p=>bottom-(priceCoordinate(p)-low)*(bottom-top)/(high-low);
    plot={left,right,top,bottom,low,high,X,Y,axisX,axisAt,valueAt,priceAt:y=>validChartPrice(priceFromCoordinate(valueAt(y)))};
    for (let tick=0;tick<=4;tick++) {
        const y=top+(bottom-top)*tick/4;
        line([[left,y],[right,y]],style.grid,1);
        ctx.save();
        ctx.font='10px system-ui';
        text(format.format(priceFromCoordinate(high-(high-low)*tick/4)),left-5,y+3,style.ink,'right');
        ctx.restore();
    }
    for(let tick=0;tick<3;tick++){
        const i=nearest(start+span*tick/2);
        text(String(cash[i].stamp).slice(0,25),clamp(X(i),65,width-65),bottom+25,style.ink,'center');
    }
    ctx.save();
    ctx.beginPath();ctx.rect(left,0,right-left,bottom+9);ctx.clip();
    ctx.setLineDash(lineDashes[style.stroke]);
    line(cash.map((point,i)=>[X(i),Y(point.price)]),style.color,style.weight);
    ctx.setLineDash([]);
    for(const [index,box] of boxes.entries()){
        if(view!=='review' && box.reviewOnly)continue;
        const bounds=rangeBounds(box);
        const {x,y,w,h}=bounds;
        if(x+w<left || x>right)continue;
        const selected=index===activeBox && selectionKind==='box';
        paintBox(box,bounds,selected);
        const [labelX,labelY]=rangeCaption(box,bounds);
        if(view==='review' || !selected || w<Math.min(132,width*.34)+32){
            text(box.name,labelX,labelY+4,'#b9ffff','center');
        }
        if(index===activeBox) {
            for(const name of ['A','B']){
                const i=box[name];
                if(!Number.isInteger(i))continue;
                text(name,X(i),Y(cash[i].price)-9,'#ffdf9b','center');
            }
        }
    }
    const pendingRange=boxStart ?? (mode==='box' && gesture ? rangeIndex(gesture.point) : null);
    if(pendingRange!==null){
        line([[X(pendingRange),top],[X(pendingRange),bottom]],'#f7cb73',1);
        if(candidate!==null && candidate!==pendingRange){
            const bounds=rangeBounds({from:Math.min(pendingRange,candidate),to:Math.max(pendingRange,candidate)});
            ctx.fillStyle='#59d5df33';
            ctx.fillRect(bounds.x,bounds.y,bounds.w,bounds.h);
            line(polygon(bounds),'#8bfcfc',1.5);
        }
    }
    annotations.forEach((drawing,index)=>drawAnnotation(drawing,selectionKind==='annotation'&&index===selectedTool));
    if(draftAnchors.length || draftPoint){
        const points=draftPoint?[...draftAnchors,draftPoint]:draftAnchors;
        const positions=points.map(([axis,price])=>[plot.axisX(axis),Y(price)]);
        line(positions,toolColor[mode],1.5);
        positions.forEach(point=>drawHandle(...point));
    }
    line(count.map(i=>[X(i),Y(cash[i].price)]),'#f7cb73',2);
    count.forEach((i,j)=>{
        const x=X(i),y=Y(cash[i].price);
        ctx.beginPath();ctx.arc(x,y,4,0,2*Math.PI);ctx.fillStyle='#f7cb73';ctx.fill();
        text(labels[family][j],x,y-9,'#ffdf9b','center');
    });
    if (candidate !== null) {
        const x=X(candidate), y=Y(cash[candidate].price);
        ctx.setLineDash([4,4]);
        line([[x,top],[x,bottom]],'#d4fbff',1);
        line([[left,y],[right,y]],'#d4fbff',1);
        ctx.setLineDash([]);
        ctx.beginPath();ctx.arc(x,y,6,0,2*Math.PI);ctx.strokeStyle='#ffffff';ctx.stroke();
        text(format.format(cash[candidate].price),clamp(x,90,width-60),Math.max(top+14,y-16),'#ffffff','center');
    }
    ctx.restore();
    paintZoomAxes(plot);
    syncChartLabel();
}
function nearest(axis) {
    return axes.reduce((best,x,i)=>Math.abs(x-axis)<Math.abs(axes[best]-axis)?i:best,0);
}
function extremes(box) {
    const values=cash.slice(box.from,box.to+1).map(p=>p.price);
    return [Math.min(...values),Math.max(...values)];
}
function saveWorkspace(message) {
    persistWorkspace();
    refresh(message);
}

function report(box) {
    if(!box)return 'یک بازه در صفحهٔ تحلیل من ثبت و انتخاب کن.';
    const [floor,ceiling]=extremes(box);
    const [first,last]=[cash[box.from],cash[box.to]];
    const changes=100*(last.price-first.price)/first.price;
    const info=[box.name,
        'شروع · '+first.stamp+' · '+format.format(first.price),
        'پایان · '+last.stamp+' · '+format.format(last.price),
        'دامنهٔ قیمت · '+format.format(floor)+' تا '+format.format(ceiling),
        'تغییر کل · '+format.format(changes)+'٪',
        'تعداد نقاط Cash · '+format.format(box.to-box.from+1)];
    if(!isZigzag(box)){
        return [...info,'','نظر اولیهٔ برنامه · بررسی اختصاصی این الگو در انتظار افزودن قواعد است.'].join('\n');
    }
    if(!Number.isInteger(box.A) || !Number.isInteger(box.B)){
        const missing=['A','B'].filter(name=>!Number.isInteger(box[name])).join(' و ');
        return [...info,'','R2.1 · در انتظار پیوت '+missing,
            'نظر اولیهٔ برنامه · برای بررسی زیگزاگ، پیوت‌های داخلی را روی نمودار ثبت کن.'].join('\n');
    }
    const [a,b,c]=[cash[box.A].price-first.price,cash[box.B].price-cash[box.A].price,last.price-cash[box.B].price];
    const alternate=(a*b<0 && b*c<0);
    const ratio=a===0?null:Math.abs(b/a);
    const ratioOK=ratio!==null && ratio>0 && ratio<.618;
    const cOK=a!==0 && (last.price-cash[box.A].price)*a>0;
    const state=passed=>passed?'برقرار':'نقض‌شده';
    return [...info,'','تناوب جهت A، B و C · '+state(alternate),
        'R2.1 · B/A کمتر از ۶۱٫۸٪ · '+state(ratioOK)+(ratio===null?'':' · '+format.format(100*ratio)+'٪'),
        'R2.1 · عبور C از انتهای A · '+state(cOK),
        'نسبت C/A · '+(a===0?'نامشخص':format.format(100*Math.abs(c/a))+'٪'),
        'زمان موج‌ها و تأییدیهٔ نوع ۱ و ۲ · بررسی نشده',
        'نظر اولیهٔ برنامه · '+(alternate&&ratioOK&&cOK?
          'شرط‌های اولیه برقرارند. نتیجهٔ نهایی در انتظار تأییدیه است.':
          'حداقل یکی از شرط‌های اولیه برقرار نیست. پیوت‌ها و نام الگو را دوباره بررسی کن.')].join('\n');
}
function options(id,values,index){
    const select=get(id);
    select.replaceChildren(...values.map((label,i)=>{
        const option=document.createElement('option');option.value=String(i);option.textContent=label;return option;
    }));
    select.value=String(index);
}
function refreshPages(){
    const box=boxes[activeBox];
    get('analysisMode').value=view;
    const chartAvailable=view==='excel'?!!reference:cash.length>0;
    const selectingRange=['box','A','B'].includes(mode);
    get('reportPanel').hidden=view!=='review' || selectingRange || !chartAvailable;
    canvas.hidden=!chartAvailable;
    get('priceScale').hidden=!chartAvailable;
    get('priceScale').textContent=activePriceScale()==='linear'?'محور قیمت خطی':'محور قیمت لگاریتمی';
    get('review').hidden=view!=='cash' || !boxes.length || selectionKind!=='box';
    get('reportBack').hidden=view!=='review';
    get('reportPatternField').hidden=!box?.reviewOnly;
    get('reportPattern').value=box?.patternType ?? '';
    canvas.setAttribute('aria-label',symbol.name+' · '+(frameNames[timeframe] ?? timeframe));
    const hasDrawings = !!reference?.drawings.length;
    get('chartEmpty').hidden=chartAvailable;
    get('chartEmpty').textContent=!symbol.id?'از «نماد» یک نماد اضافه کن.':
        !timeframe?'از «نماد» دادهٔ این نماد را وارد کن.':
        view==='excel'?'نمودار اکسل موجود نیست. از منوی نماد، فایل اصلی را به نماد فعلی اضافه کن.':'این تایم‌فریم دادهٔ Cash ندارد.';
    get('export').disabled=!cash.length && !reference;
    get('exportExcel').disabled=!cash.length;
    get('reviewTools').hidden=view!=='review' || !box || !isZigzag(box);
    get('boxPickerRow').hidden=view!=='review';
    get('report').hidden=view!=='review';
    if(view==='review')get('report').textContent=report(box);
    options('boxPicker',boxes.length?boxes.map(b=>b.name+' · '+cash[b.from].stamp):['هنوز بازه‌ای ثبت نشده'],Math.max(0,activeBox));
    get('boxPicker').disabled=!boxes.length;
    const chartKeys=Object.keys(frame.excel.charts);
    if(view==='excel'){
        options('excelChart',chartKeys.map(key=>frame.excel.charts[key].excel_object || key),chartKeys.indexOf(excelChartKey));
        get('excelChartField').hidden=chartKeys.length<2;
        const omitted=frame.excel.omittedCount ?? 0;
        get('excelImportNote').hidden=!omitted;
        get('excelImportNote').textContent=omitted?format.format(omitted)+' شیء اکسل قابل اتصال یا نمایش نبود.':'';
    }
    if(view==='excel' && hasDrawings){
        options('excelObject',reference.drawings.map((d,i)=>d.label||d.source||('ترسیم '+(i+1))),excelIndex);
    }
}
function save() {
    saveWorkspace();
}
function refresh(message) {
    refreshPages();
    syncDrawingToolbar();
    if(canvas.hidden)get('onChartLabel').hidden=true;
    get('edit').setAttribute('aria-pressed',String(mode==='edit'));
    get('edit').disabled=!count.length;
    const picker=get('editPoint');
    picker.hidden=mode!=='edit' || view!=='cash';
    picker.replaceChildren(...count.map((index,j)=>{
        const option=document.createElement('option');
        option.value=String(j);
        option.textContent=labels[family][j]+' · '+format.format(cash[index].price);
        return option;
    }));
    picker.value=String(editIndex);
    get('undo').disabled=!count.length;
    get('clear').disabled=!count.length;
    get('excelMove').setAttribute('aria-pressed',String(moveExcel));
    get('labelset').value=family;
    const next=labels[family][count.length];
    let hint=view==='review' && mode==='pan'?'بازه را انتخاب یا ثبت کن تا قواعد روی تحلیلت بررسی شوند.':
        view==='excel'?(moveExcel?'ترسیم را بکش یا مقصدش را لمس کن.':
            reference?.drawings.length?'برای جابه‌جایی، ترسیم را مستقیم بکش. برای زوم از دو انگشت استفاده کن.':
            reference?'برای جابه‌جایی نمودار بکش و برای زوم از دو انگشت استفاده کن.':''):
        mode==='box'?(boxStart===null?'از شروع تا پایان بکش، یا نقطهٔ شروع را لمس کن.':'نقطهٔ پایان را لمس کن.'):
        mode==='trend'?(draftAnchors.length?'نقطهٔ دوم خط را لمس کن.':'خط را بکش یا دو نقطه را لمس کن.'):
        mode==='text'?'محل متن را روی نمودار لمس کن.':
        mode==='fib'?(get('fibKind').value==='projection'?'سه نقطهٔ فیبو را تعیین کن.':'فیبو را بکش یا دو نقطه را لمس کن.'):
        mode==='A'||mode==='B'?'پیوت '+mode+' را داخل بازه انتخاب کن.':
        mode==='pan'?'فضای خالی نمودار را در هر جهت بکش. ترسیم‌ها را از روی خودشان حرکت بده.':
        mode==='edit'?'موج '+labels[family][editIndex]+' را انتخاب کردی. انگشتت را روی نقطهٔ جدید رها کن.':
        next===undefined?'شمارش کامل شد.':'برای ثبت '+next+' لمس کن و روی قله یا کف رها کن.';
    if (!storageOK) hint+=' ذخیرهٔ مرورگر در دسترس نیست. خروجی بگیرید.';
    get('status').textContent=message||hint;
    get('marks').hidden=view!=='cash';
    get('marks').textContent=count.map((i,j)=>labels[family][j]+' · '+format.format(cash[i].price)).join('   |   ');
    queueRender();
}
function canvasPoint(event){
    const rect = canvas.getBoundingClientRect();
    return {x:event.clientX-rect.left, y:event.clientY-rect.top};
}

function excelRegion(){
    const left=54,right=width-12,top=22,bottom=height-38;
    return {left,right,top,bottom,cx:(left+right)/2,cy:(top+bottom)/2};
}

function excelSize({scaleX,scaleY}) {
    const region=excelRegion();
    const ratio=reference?.preview.aspect ?? 840/510;
    const base=Math.min((region.right-region.left)/ratio,region.bottom-region.top);
    return {w:ratio*base*scaleX,h:base*scaleY};
}

function paintZoomAxes({left,right,top,bottom}){
    line([[left,top],[left,bottom],[right,bottom]],'#52728e',1);
    const color='#6b9eaf',x=left-9,y=bottom-15;
    line([[x,y-6],[x,y+6]],color,1);
    line([[x-2.5,y-3],[x,y-6],[x+2.5,y-3]],color,1);
    line([[x-2.5,y+3],[x,y+6],[x+2.5,y+3]],color,1);
    const arrowX=right-10,arrowY=bottom+31;
    line([[arrowX-6,arrowY],[arrowX+6,arrowY]],color,1);
    line([[arrowX-3,arrowY-2.5],[arrowX-6,arrowY],[arrowX-3,arrowY+2.5]],color,1);
    line([[arrowX+3,arrowY-2.5],[arrowX+6,arrowY],[arrowX+3,arrowY+2.5]],color,1);
}

function axisZoomAt(point){
    const area=view==='excel'?excelRegion():plot;
    if(point.x<area.left && point.y>=area.top && point.y<=area.bottom)return 'price';
    if(point.y>=area.bottom+5 && point.x>=area.left && point.x<=area.right)return 'time';
    return null;
}

function dragZoomAxis(action,point){
    const {axis,point:origin}=action;
    const distance=axis==='price'?origin.y-point.y:point.x-origin.x;
    const factor=Math.exp(clamp(distance/135,-4,4));
    if(view!=='excel'){
        const {left,right,top,bottom,low,high}=action.pricePlot;
        if(axis==='price'){
            const fraction=clamp((bottom-origin.y)/(bottom-top),0,1);
            const anchor=low+fraction*(high-low);
            const extent=Math.max(dataPriceLimits[1]-dataPriceLimits[0],Math.abs(anchor)*.01,Number.MIN_VALUE);
            const range=chartStyle.scale==='log'?clamp((high-low)/factor,.035,35):
                clamp((high-low)/factor,extent*.001,extent*8);
            cashPriceRange={low:anchor-fraction*range,high:anchor+(1-fraction)*range};
            viewportDirty=true;
            queueRender();
        }else{
            const fraction=clamp((origin.x-left)/(right-left),0,1);
            const nextSpan=clamp(action.span/factor,Math.min(2,end),end);
            cashPriceRange={low,high};
            setCashViewport(action.start+fraction*(action.span-nextSpan),nextSpan);
        }
    }else{
        const old=action.excel;
        const limit=value=>clamp(value,1,9);
        const scaleX=axis==='time'?limit(old.scaleX*factor):old.scaleX;
        const scaleY=axis==='price'?limit(old.scaleY*factor):old.scaleY;
        const region=excelRegion();
        const before=excelSize(old),after=excelSize({scaleX,scaleY});
        const x=old.x+(origin.x-region.cx)*(1/before.w-1/after.w);
        const y=old.y+(origin.y-region.cy)*(1/before.h-1/after.h);
        setExcelViewport(scaleX,scaleY,x,y);
    }
}

function clampCashStart(position,windowSize){
    const margin=windowSize*.35;
    return clamp(position,-margin,end-windowSize+margin);
}

function panCash(action,dx,dy){
    const {left,right,top,bottom,low,high}=action.pricePlot;
    const range=high-low;
    const center=(low+high)/2;
    const drift=dy*range/(bottom-top);
    const [min,max]=dataPriceLimits;
    const nextCenter=clamp(center+drift,min-range*.35,max+range*.35);
    cashPriceRange={low:nextCenter-range/2,high:nextCenter+range/2};
    setCashViewport(action.start-dx*action.span/(right-left),action.span);
}

function setCashViewport(nextStart,nextSpan){
    span = clamp(nextSpan,Math.min(2,end),end);
    start = clampCashStart(nextStart,span);
    viewportDirty = true;
    queueRender();
}

function setExcelViewport(scaleX,scaleY,x,y){
    excelViewport = {scaleX,scaleY,x:clamp(x,.16/scaleX,1-.16/scaleX),y:clamp(y,.16/scaleY,1-.16/scaleY)};
    viewportDirty = true;
    queueRender();
}

function flushViewport(){
    if (!viewportDirty) return;
    viewportDirty = false;
    persistWorkspace();
}

function zoom(factor) {
    if (view==='excel' && reference) {
        const {scaleX,scaleY,x,y} = excelViewport;
        setExcelViewport(clamp(scaleX/factor,1,9),clamp(scaleY/factor,1,9),x,y);
    } else if (cash.length) {
        const nextSpan = clamp(span*factor,Math.min(2,end),end);
        setCashViewport(start+(span-nextSpan)/2,nextSpan);
    }
    flushViewport();
}

function pick(point) {
    if (!plot) return null;
    const x=clamp(point.x,plot.left,plot.right);
    const y=clamp(point.y,plot.top,plot.bottom);
    const axisGap=Math.max(22,(plot.right-plot.left)/span);
    let best=null, score=Infinity;
    for(let i=0;i<cash.length;i++){
        const px=plot.X(i);
        const dx=Math.abs(px-x);
        if(dx>axisGap || px<plot.left || px>plot.right) continue;
        const price=cash[i].price;
        const pivot=i>0 && i<cash.length-1 &&
            (price-cash[i-1].price)*(price-cash[i+1].price)>0;
        const distance=Math.hypot(dx,(plot.Y(price)-y)*.7)-(pivot?5:0);
        if(distance<score){best=i;score=distance;}
    }
    return best;
}

function lineDistance({x,y},[a,b],[c,d]){
    const dx=c-a,dy=d-b;
    const t=clamp(((x-a)*dx+(y-b)*dy)/(dx*dx+dy*dy || 1),0,1);
    return Math.hypot(x-(a+t*dx),y-(b+t*dy));
}

function excelHit(point){
    if (!refBounds) return -1;
    const region=excelRegion();
    if(point.x<region.left || point.x>region.right || point.y<region.top || point.y>region.bottom)return -1;
    const {x,y,w,h,axis} = refBounds;
    let best=-1, distance=15;
    reference.drawings.forEach((drawing,index)=>{
        if (drawing.visible===false || !drawing.anchors.length) return;
        let points=drawing.anchors.map(([a,b])=>[x+a*w,y+axis.project(b)*h]);
        const [first,last]=points;
        if (drawing.kind==='rect' && last) {
            points=[first,[last[0],first[1]],last,[first[0],last[1]],first];
        }
        let score;
        if (drawing.kind==='text' || !last) {
            const right=first[0]+Math.max(8,ctx.measureText(drawing.label || '').width);
            score=lineDistance(point,[first[0],first[1]-5],[right,first[1]-5]);
        } else {
            score=Math.min(...points.slice(1).map((anchor,i)=>lineDistance(point,points[i],anchor)));
        }
        if (score<=distance) {distance=score;best=index;}
    });
    return best;
}

function loadExcelLabel(){
    get('excelLabel').value = reference?.drawings[excelIndex]?.label ?? '';
}

function moveDrawing(index,anchors,dx,dy){
    const {project,unproject}=refBounds.axis;
    const xs=anchors.map(point=>point[0]),ys=anchors.map(point=>project(point[1]));
    dx=clamp(dx,-Math.min(...xs),1-Math.max(...xs));
    dy=clamp(dy,-Math.min(...ys),1-Math.max(...ys));
    reference.drawings[index].anchors=anchors.map(([a,b])=>[a+dx,unproject(project(b)+dy)]);
    queueRender();
}

function pairGeometry(){
    const [a,b]=pointers.values();
    return {x:(a.x+b.x)/2,y:(a.y+b.y)/2,distance:Math.max(8,Math.hypot(a.x-b.x,a.y-b.y))};
}

function resetGesture(){
    if (gesture?.anchors) reference.drawings[gesture.index].anchors=gesture.anchors;
    restoreCashTarget(gesture);
    draftPoint=null;
    pointers.clear();
    gesture=pinch=undefined;
    candidate=null;
}

canvas.addEventListener('pointerdown', event=>{
    if (pointers.size>=2 || (event.pointerType==='mouse' && event.button!==0)) return;
    const point=canvasPoint(event);
    if(view==='excel'?!refBounds:!plot)return;
    pointers.set(event.pointerId,point);
    canvas.setPointerCapture(event.pointerId);
    if (pointers.size===2){
        if (gesture?.anchors) reference.drawings[gesture.index].anchors=gesture.anchors;
        restoreCashTarget(gesture);
        draftPoint=null;
        pinch={...pairGeometry(),start,span,excel:{...excelViewport}};
        gesture=undefined;
        candidate=null;
        queueRender();
        return;
    }
    if (pinch) return;
    const axis=axisZoomAt(point);
    if(axis){
        gesture={id:event.pointerId,point,axis,start,span,pricePlot:plot,excel:{...excelViewport}};
        return;
    }
    const index=view==='excel'?excelHit(point):-1;
    const canMove=index>=0 && !reference.drawings[index].locked;
    const hit=view==='cash'?(mode==='pan'?hitCash(point):mode==='mark'?waveHit(point):null):null;
    const target=mode==='pan'||hit?.type==='wave'?hit:null;
    let before;
    if(target?.type==='box')before={...boxes[target.index]};
    else if(target?.type==='wave')before=count[target.index];
    else if(target)before=annotations[target.index].anchors;
    gesture={id:event.pointerId,point,start,span,pricePlot:plot,excel:{...excelViewport},index,target,before,
        anchors:canMove ? reference.drawings[index].anchors : null};
    if(target){
        selectCashTarget(target);
        // Keep an in-progress rename separate from the drag and ensuing selection.
        refresh();
    } else if(view==='cash' && drawModes.has(mode)){
        draftPoint=plotAnchor(point);
        queueRender();
    } else if (view!=='excel' && mode!=='pan' && !(mode==='mark' && count.length===labels[family].length)) {
        candidate=mode==='box'?rangeIndex(point):pick(point);
        queueRender();
    }
});

canvas.addEventListener('pointermove',event=>{
    if (!pointers.has(event.pointerId)) return;
    const point=canvasPoint(event);
    pointers.set(event.pointerId,point);
    if (pinch && pointers.size===2){
        const pair=pairGeometry();
        const ratio=pair.distance/pinch.distance;
        if (view!=='excel'){
            const w=plot.right-plot.left;
            const anchor=pinch.start+(pinch.x-plot.left)*pinch.span/w;
            const nextSpan=clamp(pinch.span/ratio,Math.min(2,end),end);
            setCashViewport(anchor-(pair.x-plot.left)*nextSpan/w,nextSpan);
        } else {
            const scaleX=clamp(pinch.excel.scaleX*ratio,1,9),scaleY=clamp(pinch.excel.scaleY*ratio,1,9);
            const {cx,cy}=excelRegion();
            const old=excelSize(pinch.excel), next=excelSize({scaleX,scaleY});
            setExcelViewport(scaleX,scaleY,
                pinch.excel.x+(pinch.x-cx)/old.w-(pair.x-cx)/next.w,
                pinch.excel.y+(pinch.y-cy)/old.h-(pair.y-cy)/next.h);
        }
        return;
    }
    if (gesture?.id!==event.pointerId) return;
    const dx=point.x-gesture.point.x,dy=point.y-gesture.point.y;
    if (Math.hypot(dx,dy)>6) gesture.moved=true;
    if (gesture.axis){
        if(gesture.moved)dragZoomAxis(gesture,point);
    } else if (view==='excel'){
        if (!gesture.moved) return;
        const {w,h}=excelSize(gesture.excel);
        if (gesture.anchors) moveDrawing(gesture.index,gesture.anchors,dx/w,dy/h);
        else setExcelViewport(gesture.excel.scaleX,gesture.excel.scaleY,gesture.excel.x-dx/w,gesture.excel.y-dy/h);
    } else if (gesture.target){
        if(gesture.moved)moveCashTarget(gesture,point);
    } else if (mode==='pan'){
        if (gesture.moved) panCash(gesture,dx,dy);
    } else if (drawModes.has(mode)){
        draftPoint=plotAnchor(point);
        queueRender();
    } else {
        candidate=mode==='box'?rangeIndex(point):pick(point);
        queueRender();
    }
});

function finishExcel(point,finished){
    if (finished.anchors && finished.moved){
        moveExcel=false;
        excelIndex=finished.index;
        loadExcelLabel();
        saveWorkspace('موقعیت ترسیم ذخیره شد.');
        return;
    }
    if (finished.moved) return;
    const hit=excelHit(point);
    if (moveExcel && hit<0){
        const {x,y,w,h}=refBounds;
        const targetX=(point.x-x)/w,targetY=(point.y-y)/h;
        const drawing=reference.drawings[excelIndex];
        if (!drawing || drawing.locked || targetX<0 || targetX>1 || targetY<0 || targetY>1) return;
        const [a,b]=drawing.anchors[0];
        moveDrawing(excelIndex,drawing.anchors,targetX-a,targetY-refBounds.axis.project(b));
        moveExcel=false;
        saveWorkspace('موقعیت ترسیم ذخیره شد.');
        return;
    }
    if (hit>=0) selectDrawing(hit);
}

function finishCash(point,action){
    if(mode==='pan' || (action.target && action.moved)){
        if(action.target && action.moved){
            moveCashTarget(action,point);
            saveWorkspace('موقعیت ترسیم ذخیره شد.');
        }else if(!action.moved){
            if(!action.target)selectCashTarget(null);
            refresh();
            if(action.target?.caption){
                if(action.target.type==='box'){
                    boxSettingsTab='pattern';
                    openToolPanel='settings';
                    loadBoxSettings();
                    refresh();
                }else editChartLabel();
            }
        }
        return;
    }
    if(drawModes.has(mode)){finishAnnotation(point,action);return;}
    if(mode==='mark' && count.length===labels[family].length)return;
    const i=mode==='box'?rangeIndex(point):pick(point);
    if(i===null)return;
    if(mode==='box'){
        if(boxStart===null && action.moved)boxStart=rangeIndex(action.point);
        if(boxStart===null){boxStart=i;refresh();return;}
        if(i===boxStart){refresh('شروع و پایان باید دو نقطهٔ متفاوت باشند.');return;}
        const range={from:Math.min(boxStart,i),to:Math.max(boxStart,i),...nextPattern,style:{...nextBoxStyle}};
        if(view==='review')Object.assign(range,{reviewOnly:true,name:'بازهٔ بررسی',patternFamily:'custom',patternType:''});
        boxes.push(range);
        boxStart=null;
        mode='pan';
        selectCashTarget({type:'box',index:boxes.length-1});
        saveWorkspace(view==='review'?'نوع الگو را برای بررسی انتخاب کن.':'نام الگو را در تنظیمات مستطیل انتخاب کن.');
        return;
    }
    if(mode==='A'||mode==='B'){
        const box=boxes[activeBox];
        const low=mode==='B'?(box.A??box.from):box.from;
        const high=mode==='A'?(box.B??box.to):box.to;
        if(i<=low || i>=high){refresh('پیوت باید داخل بازه و با ترتیب A سپس B باشد.');return;}
        box[mode]=i;view='review';mode='pan';saveWorkspace();return;
    }
    const slot=mode==='edit'?editIndex:count.length;
    if(i<=(count[slot-1]??-1) || i>=(count[slot+1]??cash.length)){
        refresh('ترتیب زمانی نقاط موج را حفظ کن.');
        return;
    }
    count[slot]=i;
    if(mode==='edit')mode='mark';
    save();
}

function finishGesture(event,cancelled){
    if (!pointers.delete(event.pointerId)) return;
    if (pinch){
        if (!pointers.size){
            pinch=undefined;
            flushViewport();
        }
        return;
    }
    const finished=gesture;
    gesture=undefined;
    candidate=draftPoint=null;
    if(cancelled){
        if(finished?.anchors)reference.drawings[finished.index].anchors=finished.anchors;
        restoreCashTarget(finished);
    }
    if(finished?.axis && finished.moved && !cancelled)dragZoomAxis(finished,canvasPoint(event));
    flushViewport();
    queueRender();
    if (cancelled || !finished || finished.axis) return;
    const point=canvasPoint(event);
    if (view==='excel') finishExcel(point,finished);
    else finishCash(point,finished);
}
canvas.addEventListener('pointerup',event=>finishGesture(event,false));
canvas.addEventListener('pointercancel',event=>finishGesture(event,true));
canvas.addEventListener('lostpointercapture',event=>finishGesture(event,true));

function switchPage(page){
    resetGesture();
    flushViewport();
    view=page;
    chartStyle=viewStyles[view==='excel'?'excel':'cash'];
    mode='pan';
    boxStart=null;
    draftAnchors=[];
    selectionKind=null;
    openToolPanel=null;
    moveExcel=false;
    plot=refBounds=undefined;
    if(page==='excel')loadExcelLabel();
    refresh();
}
get('analysisMode').onchange=event=>switchPage(event.target.value);
get('review').onclick=get('savedReports').onclick=()=>switchPage('review');
get('reportBack').onclick=()=>switchPage('cash');
get('reportNewRange').onclick=()=>{
    mode='box';
    boxStart=null;
    refresh('شروع و پایان بازه را روی نمودار مشخص کن.');
};
for(const pattern of [...patternTypes.corrective,...patternTypes.impulsive]){
    const option=document.createElement('option');
    option.value=option.textContent=pattern;
    get('reportPattern').append(option);
}
get('reportPattern').onchange=event=>{
    const box=boxes[activeBox],type=event.target.value;
    if(!box?.reviewOnly)return;
    box.patternType=type;
    box.patternFamily=patternTypes.corrective.includes(type)?'corrective':type?'impulsive':'custom';
    box.name=type||'بازهٔ بررسی';
    saveWorkspace();
};
get('excelChart').onchange=event=>{
    resetGesture();
    flushViewport();
    rememberExcelChart();
    loadExcelChart(Object.keys(frame.excel.charts)[Number(event.target.value)]);
    saveWorkspace();
};
for(const [id,tool] of Object.entries({pan:'pan',mark:'mark',addBox:'box',lineTool:'trend',fibTool:'fib',textTool:'text'})){
    get(id).onclick=()=>changeMode(tool);
}
get('boxPicker').onchange=e=>{
    selectCashTarget({type:'box',index:Number(e.target.value)});
    saveWorkspace();
};
get('onChartLabel').onblur=commitChartLabel;
get('onChartLabel').onkeydown=e=>{
    if(e.key==='Enter')e.target.blur();
};
get('fibLevels').onchange=()=>loadStrokeSettings('fib');
get('fibKind').onchange=e=>{
    draftAnchors=[];
    get('fibLevels').value=fibDefaults[e.target.value].join(', ');
    loadStrokeSettings('fib','all');
    refresh();
};
get('applyFib').onclick=()=>{
    const levels=parsedFibLevels();
    if(!levels){refresh('سطوح فیبو را با ویرگول جدا کن.');return;}
    const drawing=selectionKind==='annotation'?annotations[selectedTool]:null;
    if(!drawing){openToolPanel=null;refresh('سطوح برای ترسیم بعدی آماده‌اند.');return;}
    const kind=get('fibKind').value;
    if(kind!==drawing.fibKind && (kind==='projection'||drawing.fibKind==='projection')){
        get('fibKind').value=drawing.fibKind;
        get('fibLevels').value=drawing.levels.join(', ');
        refresh('برای تغییر به فیبوی دو یا سه‌نقطه‌ای، یک فیبوی تازه رسم کن.');
        return;
    }
    drawing.fibKind=kind;
    drawing.levels=levels;
    if(drawing.levelStyles)for(const level of Object.keys(drawing.levelStyles)){
        if(!levels.includes(Number(level)))delete drawing.levelStyles[level];
    }
    openToolPanel=null;
    saveWorkspace('سطوح فیبو ذخیره شدند.');
};
for(const pivot of ['A','B']){
    get('set'+pivot).onclick=()=>{mode=pivot;refresh();};
}
function selectDrawing(index){
    excelIndex=index;
    loadExcelLabel();
    saveWorkspace();
}
get('excelObject').onchange=e=>selectDrawing(Number(e.target.value));
get('excelRename').onclick=()=>{
    reference.drawings[excelIndex].label=get('excelLabel').value.trim();
    saveWorkspace('متن ترسیم ذخیره شد.');
};
get('excelMove').onclick=()=>{moveExcel=!moveExcel;refresh();};
get('excelReset').onclick=()=>{
    reference.drawings[excelIndex]=clone(originalDrawings[excelIndex]);
    loadExcelLabel();
    saveWorkspace('ترسیم به موقعیت اولیه برگشت.');
};
get('edit').onclick=()=>{
    if(!count.length)return;
    editIndex=count.length-1;
    mode='edit';
    refresh();
};
get('editPoint').onchange=e=>{editIndex=Number(e.target.value);refresh();};
get('fit').onclick=()=>{
    if (view==='excel') setExcelViewport(1,1,.5,.5);
    else {cashPriceRange=null;setCashViewport(0,end);}
    flushViewport();
};
get('in').onclick=()=>zoom(.7);
get('out').onclick=()=>zoom(1/.7);
get('undo').onclick=()=>{count.pop();mode='mark';save();};
get('clear').onclick=()=>{if(confirm('نقاط شمارش فعلی پاک شوند؟')){count=[];mode='mark';save();}};
get('labelset').onchange=e=>{
    if(count.length && !confirm('برای تغییر نوع برچسب، شمارش تازه آغاز شود؟')){refresh();return;}
    family=e.target.value;count=[];mode='mark';save();
};
get('export').onclick=()=>{
    const exported={
        name:symbol.name,timeframe,cash,drawings:[],
        excel:{...frame.excel,charts:Object.fromEntries(Object.entries(frame.excel.charts).map(([key,chart])=>{
            const entry=key===excelChartKey?reference:makeChartReference(chart,key);
            return [key,{...entry,drawings:entry.drawings.map(({id,fill,...drawing})=>drawing)}];
        }))},
        notes:boxes.map(report).join('\n\n')
    };
    const project={format:'neowave-studio',version:5,symbols:[exported]};
    for(const box of boxes){
        if(box.reviewOnly)continue;
        const {low,high}=boxPrices(box);
        const style=boxStyle(box);
        exported.drawings.push({kind:'rect',anchors:[[box.from,low],[box.to,high]],
            color:style.color,width:style.weight,style:style.stroke});
        exported.drawings.push({kind:'text',anchors:[[(box.from+box.to)/2,box.side==='bottom'?low:high]],label:box.name,color:'#63cbd2'});
    }
    for(const drawing of annotations){
        const anchors=drawing.anchors.map(([axis,price])=>[nearest(axis),price]);
        if(drawing.kind!=='fib'){
            const style=drawingStyle(drawing);
            exported.drawings.push({kind:drawing.kind,anchors,label:drawing.label??'',
                color:style.color,width:style.weight,style:style.stroke});
            continue;
        }
        // A Studio trend line preserves each custom level in the existing export format.
        const first=Math.min(...anchors.map(([index])=>index));
        for(const [level,price] of fibRows(drawing)){
            const style=drawingStyle(drawing,level);
            exported.drawings.push({kind:'trend',anchors:[[first,price],[cash.length-1,price]],
                label:format.format(level)+'٪',color:style.color,width:style.weight,style:style.stroke});
        }
    }
    exported.drawings.push(...count.map((i,j)=>({
        kind:'text',anchors:[[i,cash[i].price]],label:labels[family][j],color:'#e7c968'
    })));
    for(let j=1;j<count.length;j++){
        exported.drawings.push({
            kind:'trend',anchors:count.slice(j-1,j+1).map(i=>[i,cash[i].price]),color:'#e7c968'
        });
    }
    const filename=symbol.id+'-mobile-'+timeframe.toLowerCase()+'.nwjson';
    if (window.NeoWaveAndroid) {
        window.NeoWaveAndroid.saveProject(JSON.stringify(project),filename);
        return;
    }
    const url=URL.createObjectURL(new Blob([JSON.stringify(project)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;link.download=filename;
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
function rememberSelection(){
    const frames={...readStorage(libraryKey)?.frames,[symbol.id]:timeframe};
    writeStorage(libraryKey,{symbol:symbol.id,frames});
}

function fillTimeframes(){
    const frames=Object.keys(symbol.frames);
    options('timeframe',frames.length?frames.map(key=>frameNames[key] ?? key):['بدون داده'],Math.max(0,frames.indexOf(timeframe)));
    get('timeframe').disabled=!frames.length;
}

function openWorkspace(nextSymbol,nextFrame){
    resetGesture();
    flushViewport();
    loadWorkspace(nextSymbol,nextFrame);
    fillTimeframes();
    rememberSelection();
    refresh();
}

function preferredFrame(entry){
    const saved=readStorage(libraryKey)?.frames?.[entry.id];
    return Object.prototype.hasOwnProperty.call(entry.frames,saved)?saved:'1M' in entry.frames?'1M':Object.keys(entry.frames)[0] ?? '';
}

wireToolSettings();
wireChartSettings();
document.addEventListener('pointerdown',event=>{
    if(!get('symbolManager').hidden && !get('symbolManager').contains(event.target) &&
        !get('symbolToggle').contains(event.target) && !pendingImport){
        editSymbol(null);
        setManagerOpen(false);
    }
    if(openToolPanel && !get('chartTools').contains(event.target)){
        openToolPanel=null;
        refresh();
    }
},true);
wireSymbolManagement();
const chosen=symbolEntries.find(item=>item.id===readStorage(libraryKey)?.symbol) ?? symbolEntries[0] ?? noSymbol;
get('timeframe').onchange=e=>openWorkspace(symbol,Object.keys(symbol.frames)[Number(e.target.value)]);
new ResizeObserver(queueRender).observe(canvas);
window.addEventListener('resize',queueRender);
document.addEventListener('visibilitychange',()=>{
    if (document.hidden) {
        resetGesture();
        flushViewport();
        queueRender();
    }
});
loadWorkspace(chosen,preferredFrame(chosen));
updateSymbolSelect();
fillTimeframes();
refresh();
