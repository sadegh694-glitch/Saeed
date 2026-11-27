'use strict';

const fibDefaults = {
    retracement:[0,23.6,38.2,50,61.8,78.6,100],
    extension:[100,127.2,161.8,200,261.8],
    projection:[61.8,100,127.2,161.8,200]
};
const toolColor = {trend:'#f5bc78',fib:'#c4a9fc',text:'#f5d49b'};
const drawModes = new Set(['trend','fib','text']);
let annotations, selectedTool, selectionKind, draftAnchors, draftPoint;

function resetDrawingTools(saved){
    annotations=Array.isArray(saved?.annotations)?saved.annotations:[];
    selectedTool=selectedWave=-1;
    openToolPanel=null;
    selectionKind=null;
    draftAnchors=[];
    draftPoint=null;
}

function changeMode(next){
    resetGesture();
    flushViewport();
    mode=next;
    openToolPanel=null;
    boxStart=null;
    draftAnchors=[];
    draftPoint=null;
    if(next!=='pan')selectionKind=null;
    if(next==='fib'){
        get('fibLevels').value=fibDefaults[get('fibKind').value].join(', ');
    }
    refresh();
}

function syncDrawingToolbar(){
    for (const [id,tool] of Object.entries({pan:'pan',addBox:'box',lineTool:'trend',fibTool:'fib',textTool:'text'})){
        get(id).setAttribute('aria-pressed',String(mode===tool));
    }
    get('mark').setAttribute('aria-pressed',String(mode==='mark'||mode==='edit'));
    syncToolPanel();
}

function polygon(bounds){
    const {x,y,w,h}=bounds;
    return [[x,y],[x+w,y],[x+w,y+h],[x,y+h],[x,y]];
}

function boxPrices(box){
    if(box.priceBounds)return box.priceBounds;
    const [low,high]=extremes(box);
    return {low,high};
}

function boxAxes(box){
    return box.edgeAxes ?? {left:axes[box.from],right:axes[box.to]};
}

function rangeBounds(box){
    const {low,high}=boxPrices(box),{left,right}=boxAxes(box);
    const x=plot.axisX(left),y=plot.Y(high);
    return {x,y,w:plot.axisX(right)-x,h:Math.max(3,plot.Y(low)-y)};
}

function boxCorners({x,y,w,h}){
    return [
        {edge:'left',price:'high',point:[x,y]},
        {edge:'right',price:'high',point:[x+w,y]},
        {edge:'right',price:'low',point:[x+w,y+h]},
        {edge:'left',price:'low',point:[x,y+h]}
    ];
}

function paintBox(box,bounds,selected){
    const style=boxStyle(box);
    const {x,y,w,h}=bounds;
    ctx.save();
    ctx.globalAlpha=style.fill/100;
    ctx.fillStyle=style.fillColor;
    if(style.fill)ctx.fillRect(x,y,w,h);
    ctx.globalAlpha=1;
    ctx.strokeStyle=style.color;
    ctx.lineWidth=style.weight;
    ctx.setLineDash(style.stroke==='dash'?[7,5]:style.stroke==='dot'?[2,4]:[]);
    ctx.strokeRect(x,y,w,h);
    ctx.restore();
    if(selected)boxCorners(bounds).forEach(corner=>drawHandle(...corner.point));
}

function rangeCaption(box,bounds){
    const {x,y,w,h}=bounds;
    return [
        clamp((Math.max(plot.left,x)+Math.min(plot.right,x+w))/2,68,width-68),
        clamp(box.side==='bottom'?y+h:y,17,plot.bottom-12)
    ];
}

function drawHandle(x,y){
    ctx.fillStyle='#102335';
    ctx.strokeStyle='#f2ffff';
    ctx.lineWidth=1.5;
    ctx.fillRect(x-5,y-5,10,10);
    ctx.strokeRect(x-5,y-5,10,10);
}

function screenPositions(drawing){
    return drawing.anchors.map(([axis,price])=>[plot.axisX(axis),plot.Y(price)]);
}

function fibRows(drawing){
    const [[,a],[,b],third]=drawing.anchors;
    const origin=drawing.fibKind==='projection' ? third[1] : a;
    const originCoordinate=priceCoordinate(origin);
    const leg=priceCoordinate(b)-priceCoordinate(a);
    return drawing.levels.map(level=>[level,priceFromCoordinate(originCoordinate+leg*level/100)])
        .filter(([,price])=>Number.isFinite(price) && price>0);
}

function annotationLines(drawing){
    const points=screenPositions(drawing);
    if(drawing.kind!=='fib')return [points];
    const left=Math.max(plot.left,Math.min(...points.map(([x])=>x)));
    const right=plot.right;
    if(left>=right)return [points];
    return [points,...fibRows(drawing).map(([,price])=>[[left,plot.Y(price)],[right,plot.Y(price)]])];
}

function drawAnnotation(drawing,selected){
    const style=drawingStyle(drawing);
    const color=style.color;
    const points=screenPositions(drawing);
    if(drawing.kind==='text'){
        text(drawing.label,points[0][0]+8,points[0][1]+4,color);
        if(selected)drawHandle(...points[0]);
        return;
    }
    const [guide,...levels]=annotationLines(drawing);
    ctx.setLineDash(drawing.kind==='fib'?[4,4]:lineDashes[style.stroke]);
    line(guide,color,drawing.kind==='fib'?1:style.weight);
    ctx.setLineDash([]);
    const rows=drawing.kind==='fib'?fibRows(drawing):[];
    levels.forEach((path,i)=>{
        const [level]=rows[i];
        const levelStyle=drawingStyle(drawing,level);
        ctx.save();
        ctx.setLineDash(lineDashes[levelStyle.stroke]);
        line(path,levelStyle.color,levelStyle.weight);
        ctx.font=levelStyle.fontSize+'px system-ui';
        text(format.format(level)+'٪',plot.right-4,path[1][1]-4,levelStyle.color,'right');
        ctx.restore();
    });
    if(selected){
        points.forEach(point=>drawHandle(...point));
        const grip=fibGrip(levels);
        if(grip){
            ctx.fillStyle=color;
            ctx.fillRect(grip[0]-9,grip[1]-3,18,6);
        }
    }
}

function fibGrip(levels){
    const visible=levels.filter(([[,y]])=>y>=plot.top+5 && y<=plot.bottom-5);
    if(!visible.length)return null;
    const [[left,y],[right]]=visible[Math.floor(visible.length/2)];
    return [left+(right-left)*.65,y];
}

function syncChartLabel(){
    const input=get('onChartLabel');
    let point,value,label;
    if (view==='cash' && plot && selectionKind==='box' && boxes[activeBox]){
        const box=boxes[activeBox],bounds=rangeBounds(box);
        const labelFits=bounds.w>=Math.min(132,width*.34)+32;
        if(labelFits && bounds.x+bounds.w>=plot.left && bounds.x<=plot.right && bounds.y+bounds.h>=0 && bounds.y<=plot.bottom){
            point=rangeCaption(box,bounds);
            value=box.name==='نامشخص'?'':box.name;
            label='نام الگو روی مستطیل';
        }
    } else if(view==='cash' && plot && selectionKind==='annotation' && annotations[selectedTool]?.kind==='text'){
        const drawing=annotations[selectedTool];
        const [[x,y]]=screenPositions(drawing);
        if(x>=plot.left && x<=plot.right && y>=0 && y<=plot.bottom){
            point=[clamp(x+66,68,width-68),clamp(y,18,plot.bottom-12)];
            value=drawing.label;
            label='متن روی نمودار';
        }
    }
    input.hidden=!point;
    if(!point)return;
    input.style.left=point[0]+'px';
    input.style.top=point[1]+'px';
    input.placeholder=label;
    input.setAttribute('aria-label',label);
    if(document.activeElement!==input)input.value=value;
}

function editableLabelTarget(){
    if(view!=='cash')return null;
    if(selectionKind==='box' && boxes[activeBox])return [boxes[activeBox],'name'];
    if(selectionKind==='annotation' && annotations[selectedTool]?.kind==='text')return [annotations[selectedTool],'label'];
    return null;
}

function commitChartLabel(){
    const target=editableLabelTarget();
    if(!target)return;
    const [drawing,key]=target;
    const value=get('onChartLabel').value.trim() || (key==='name'?'نامشخص':'متن');
    if(value===drawing[key])return;
    drawing[key]=value;
    saveWorkspace('متن ترسیم ذخیره شد.');
}

function editChartLabel(){
    const input=get('onChartLabel');
    syncChartLabel();
    if(input.hidden)return;
    input.focus();
    input.select();
}

function hitCash(point){
    const distance=([x,y])=>Math.hypot(point.x-x,point.y-y);
    if(selectionKind==='box' && boxes[activeBox]){
        const corners=boxCorners(rangeBounds(boxes[activeBox]));
        const corner=corners.reduce((best,item)=>distance(item.point)<distance(best.point)?item:best);
        if(distance(corner.point)<=17)return {type:'box',index:activeBox,corner};
    }
    const order=annotations.map((_,i)=>i).reverse();
    if(selectionKind==='annotation'){
        order.splice(order.indexOf(selectedTool),1);
        order.unshift(selectedTool);
    }
    let drawingHit=null, nearestStroke=14;
    for(const index of order){
        const drawing=annotations[index];
        const positions=screenPositions(drawing);
        const selected=selectionKind==='annotation' && index===selectedTool;
        const paths=annotationLines(drawing);
        const grip=drawing.kind==='fib' && fibGrip(paths.slice(1));
        if(selected && grip && distance(grip)<15)return {type:'annotation',index,anchor:-1};
        const anchor=positions.reduce((best,item,i)=>distance(item)<distance(positions[best])?i:best,0);
        const anchorDistance=distance(positions[anchor]);
        if(selected && drawing.kind!=='text' && anchorDistance<=14)return {type:'annotation',index,anchor};
        if(drawing.kind==='text'){
            const [[x,y]]=positions;
            const overLabel=point.x>=x && point.x<=x+ctx.measureText(drawing.label).width+15 && Math.abs(point.y-y)<=15;
            if(anchorDistance<=14 || overLabel)return {type:'annotation',index,anchor:-1,caption:overLabel};
        }
        for(const path of paths){
            for(let i=1;i<path.length;i++){
                const score=lineDistance(point,path[i-1],path[i]);
                if(score<nearestStroke){
                    nearestStroke=score;
                    drawingHit={type:'annotation',index,anchor:-1};
                }
            }
        }
    }
    const wave=waveHit(point);
    if(wave && (!drawingHit || nearestStroke>7))return wave;
    if(drawingHit)return drawingHit;
    for(let index=boxes.length-1;index>=0;index--){
        const box=boxes[index];
        if(box.reviewOnly)continue;
        const bounds=rangeBounds(box);
        const {x,y,w,h}=bounds;
        if(x+w<plot.left || x>plot.right)continue;
        const [labelX,labelY]=rangeCaption(box,bounds);
        const halfWidth=Math.max(26,ctx.measureText(box.name).width/2+9);
        if(Math.abs(point.x-labelX)<halfWidth && Math.abs(point.y-labelY)<13){
            return {type:'box',index,caption:true};
        }
        if(point.x>=x-8 && point.x<=x+w+8 && point.y>=y-8 && point.y<=y+h+8)return {type:'box',index};
    }
    return null;
}

function waveHit(point){
    const index=count.findIndex(i=>Math.hypot(point.x-plot.X(i),point.y-plot.Y(cash[i].price)+5)<=19);
    return index<0?null:{type:'wave',index};
}

function boxAnchor(point,style){
    const axis=clamp(plot.axisAt(point.x),0,end);
    const radius={off:0,weak:9,strong:24}[style.magnet];
    let best=null, distance=radius;
    if(radius){
        for(let i=1;i<cash.length-1;i++){
            const price=cash[i].price;
            if((price-cash[i-1].price)*(price-cash[i+1].price)<=0)continue;
            const score=Math.hypot(plot.X(i)-point.x,plot.Y(price)-point.y);
            if(score<distance){best=i;distance=score;}
        }
    }
    return best===null?[axis,plot.priceAt(point.y)]:[axes[best],cash[best].price];
}

function rangeIndex(point){
    return nearest(boxAnchor(point,nextBoxStyle)[0]);
}

function moveBox(action,point){
    const {target,before,point:origin}=action;
    const box={...before};
    const edgeAxes={...boxAxes(before)};
    const priceBounds={...boxPrices(before)};
    if(target.corner){
        const {edge,price}=target.corner;
        const base=target.corner.point;
        const [axis,nextPrice]=boxAnchor({x:base[0]+point.x-origin.x,y:base[1]+point.y-origin.y},boxStyle(before));
        const index=nearest(axis);
        if(edge==='left'){
            box.from=Math.min(index,box.to-1);
            edgeAxes.left=index===box.from?Math.min(axis,edgeAxes.right):axes[box.from];
        }else{
            box.to=Math.max(index,box.from+1);
            edgeAxes.right=index===box.to?Math.max(axis,edgeAxes.left):axes[box.to];
        }
        if(price==='high')priceBounds.high=Math.max(nextPrice,priceBounds.low*1.003);
        else priceBounds.low=Math.min(nextPrice,priceBounds.high/1.003);
        box.edgeAxes=edgeAxes;
        box.priceBounds=priceBounds;
        keepValidPivots(box);
    }else{
        const axisShift=plot.axisAt(point.x)-plot.axisAt(origin.x);
        const shift=clamp(nearest(axes[before.from]+axisShift)-before.from,-before.from,cash.length-1-before.to);
        box.from+=shift;
        box.to+=shift;
        if(before.edgeAxes){
            box.edgeAxes={
                left:clamp(edgeAxes.left+axes[box.from]-axes[before.from],0,end),
                right:clamp(edgeAxes.right+axes[box.to]-axes[before.to],0,end)
            };
        }
        for(const name of ['A','B'])if(Number.isInteger(box[name]))box[name]+=shift;
        if(before.priceBounds || Math.abs(point.y-origin.y)>3){
            const delta=plot.valueAt(point.y)-plot.valueAt(origin.y);
            box.priceBounds={low:priceShift(priceBounds.low,delta),high:priceShift(priceBounds.high,delta)};
        }
    }
    boxes[target.index]=box;
}

function keepValidPivots(box){
    for(const name of ['A','B']){
        if(box[name]<=box.from || box[name]>=box.to)delete box[name];
    }
}

function moveCashTarget(action,point){
    const {target,point:origin,before}=action;
    if(target.type==='wave'){
        const index=pick(point);
        if(index!==null && index>(count[target.index-1]??-1) && index<(count[target.index+1]??cash.length)){
            count[target.index]=index;
        }
    } else if(target.type==='box'){
        moveBox(action,point);
    } else {
        const drawing=annotations[target.index];
        const dx=plot.axisAt(point.x)-plot.axisAt(origin.x);
        const dy=plot.valueAt(point.y)-plot.valueAt(origin.y);
        const axesBefore=before.map(([axis])=>axis);
        const shift=clamp(dx,-Math.min(...axesBefore),end-Math.max(...axesBefore));
        drawing.anchors=before.map(([axis,price],i)=>{
            if(target.anchor<0)return [axis+shift,priceShift(price,dy)];
            return i===target.anchor?plotAnchor(point):[axis,price];
        });
    }
    queueRender();
}

function restoreCashTarget(action){
    if(!action?.target)return;
    const {target,before}=action;
    if(target.type==='box')boxes[target.index]=before;
    else if(target.type==='wave')count[target.index]=before;
    else annotations[target.index].anchors=before;
}

function selectCashTarget(target){
    selectionKind=target?.type ?? null;
    selectedWave=target?.type==='wave'?target.index:-1;
    if(target?.type==='box'){
        activeBox=target.index;
        loadBoxSettings();
    }
    if(target?.type==='annotation'){
        selectedTool=target.index;
        const drawing=annotations[selectedTool];
        if(drawing.kind==='fib'){
            get('fibKind').value=drawing.fibKind;
            get('fibLevels').value=drawing.levels.join(', ');
        }
    }
}

function plotAnchor(point){
    const axis=plot.axisAt(point.x);
    const snapped=nearest(axis);
    const price=plot.priceAt(point.y);
    const snapX=plot.X(snapped),snapY=plot.Y(cash[snapped].price);
    if(Math.hypot(snapX-point.x,snapY-point.y)<=9)return [axes[snapped],cash[snapped].price];
    return [clamp(axis,0,end),price];
}

function parsedFibLevels(){
    const arabic='٠١٢٣٤٥٦٧٨٩',persian='۰۱۲۳۴۵۶۷۸۹';
    const value=get('fibLevels').value.replace(/[۰-۹٠-٩]/g,ch=>String(Math.max(arabic.indexOf(ch),persian.indexOf(ch))))
        .replace(/٫/g,'.').replace(/[−]/g,'-').trim();
    const entries=value?value.split(/[,،;؛\s]+/).map(Number):[];
    const levels=[...new Set(entries)];
    return levels.length && levels.length<=20 && levels.every(level=>Number.isFinite(level)&&Math.abs(level)<=1000)?levels:null;
}

function finishAnnotation(point,action){
    const kind=mode;
    const endAnchor=plotAnchor(point);
    const fibKind=get('fibKind').value;
    const required=kind==='text'?1:kind==='fib'&&fibKind==='projection'?3:2;
    if(action.moved && !draftAnchors.length && required>1)draftAnchors.push(plotAnchor(action.point));
    draftAnchors.push(endAnchor);
    if(draftAnchors.length<required){refresh();return;}
    const drawing={kind,anchors:draftAnchors.slice(0,required)};
    if(kind==='fib'){
        const levels=parsedFibLevels();
        if(!levels){draftAnchors.pop();refresh('سطوح فیبو را با ویرگول جدا کن.');return;}
        Object.assign(drawing,{fibKind,levels});
    }
    if(kind==='trend' || kind==='fib')drawing.style={...nextStrokeStyles[kind]};
    if(kind==='fib'){
        drawing.levelStyles=Object.fromEntries(drawing.levels
            .filter(level=>nextFibLevelStyles[level]).map(level=>[level,{...nextFibLevelStyles[level]}]));
    }
    if(kind==='text')drawing.label='متن';
    draftAnchors=[];
    annotations.push(drawing);
    mode='pan';
    selectCashTarget({type:'annotation',index:annotations.length-1});
    saveWorkspace('ترسیم ذخیره شد.');
    if(kind==='text')editChartLabel();
}
