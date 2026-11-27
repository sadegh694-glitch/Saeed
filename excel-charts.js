'use strict';

function parts(node,name){
    return Array.from(node?.children ?? []).filter(child=>child.localName===name);
}

function branch(node,...names){
    return names.reduce((root,name)=>parts(root,name)[0],node);
}

function attr(node,key){return node?.getAttribute(key) ?? '';}
function value(node,...path){return branch(node,...path)?.textContent ?? '';}
function numeric(raw){
    const number=String(raw ?? '').trim();
    return number!=='' && Number.isFinite(Number(number))?Number(number):null;
}
function relationshipId(node){
    return attr(node,'r:id') || Array.from(node?.attributes ?? []).find(item=>item.localName==='id')?.value;
}

function workbookLinks(files,path,type){
    const split=path.lastIndexOf('/');
    const folder=path.slice(0,split+1);
    const name=path.slice(split+1);
    const rels=files[folder+'_rels/'+name+'.rels'];
    if(!rels)return new Map();
    return new Map(xmlNodes(xmlFile(rels),'Relationship').filter(node=>
        attr(node,'TargetMode')!=='External' && attr(node,'Type').endsWith('/'+type)).map(node=>{
        const target=attr(node,'Target');
        const segments=(target.startsWith('/')?target.slice(1):folder+target).split('/');
        const resolved=[];
        for(const segment of segments){
            if(segment==='..')resolved.pop();
            else if(segment && segment!=='.')resolved.push(segment);
        }
        return [attr(node,'Id'),resolved.join('/')];
    }).filter(([,resolved])=>Object.prototype.hasOwnProperty.call(files,resolved)));
}

function workbookColors(files){
    const path=workbookLinks(files,'xl/workbook.xml','theme').values().next().value;
    const scheme=path?xmlNodes(xmlFile(files[path]),'clrScheme')[0]:null;
    return Object.fromEntries(Array.from(scheme?.children ?? []).map(node=>
        [node.localName,attr(node.firstElementChild,'val') || attr(node.firstElementChild,'lastClr')]));
}

function excelPaint(node,theme,fallback){
    const color=branch(node,'solidFill')?.firstElementChild;
    const raw=color?.localName==='srgbClr'?attr(color,'val'):theme[attr(color,'val')];
    return /^[a-f0-9]{6}$/i.test(raw ?? '')?'#'+raw:fallback;
}

function excelStroke(node,theme,fallback){
    const dash=attr(branch(node,'prstDash'),'val');
    return {color:excelPaint(node,theme,fallback),
        width:(numeric(attr(node,'w')) ?? 12700)/9525,
        style:dash.includes('Dot')||dash==='dot'?'dot':dash && dash!=='solid'?'dash':'solid'};
}

function positionFromCells(sheet){
    const sizing=branch(sheet,'sheetFormatPr');
    const defaultWidth=numeric(attr(sizing,'defaultColWidth'));
    const defaultRow=(numeric(attr(sizing,'defaultRowHeight')) ?? 15)*12700;
    const defaultCol=defaultWidth?Math.round(defaultWidth*7)*9525:609600;
    const cols=[];
    for(const col of parts(branch(sheet,'cols'),'col')){
        const width=numeric(attr(col,'width'));
        if(width!==null)cols.push([Number(attr(col,'min'))-1,Number(attr(col,'max')),
            (attr(col,'hidden')==='1'?0:Math.round(width*7)*9525)-defaultCol]);
    }
    const rows=new Map();
    for(const row of parts(branch(sheet,'sheetData'),'row')){
        const height=numeric(attr(row,'ht'));
        if(attr(row,'hidden')==='1'||height!==null){
            rows.set(Number(attr(row,'r'))-1,(attr(row,'hidden')==='1'?0:height*12700)-defaultRow);
        }
    }
    return marker=>{
        if(!marker)return null;
        const x=numeric(value(marker,'col')),y=numeric(value(marker,'row'));
        if(x===null || y===null)return null;
        const widthOffset=cols.reduce((sum,[start,end,delta])=>sum+Math.max(0,Math.min(end,x)-start)*delta,0);
        let rowOffset=0;
        for(const [position,delta] of rows)if(position<y)rowOffset+=delta;
        return [x*defaultCol+widthOffset+Number(value(marker,'colOff')),
            y*defaultRow+rowOffset+Number(value(marker,'rowOff'))];
    };
}

function chartShape(object,anchors,path,theme){
    const props=branch(object,'spPr');
    const geometry=attr(branch(props,'prstGeom'),'prst');
    const transform=branch(props,'xfrm');
    const rotation=Number(attr(transform,'rot'));
    const info=xmlNodes(object,'cNvPr')[0];
    const tx=branch(object,'txBody');
    const kind=geometry==='rect'?'rect':['line','straightConnector1'].includes(geometry)?'trend':'';
    if(rotation || (!kind && !tx))return null;
    const textbox=attr(xmlNodes(object,'cNvSpPr')[0],'txBox');
    if(['1','true'].includes(attr(transform,'flipH')))[anchors[0][0],anchors[1][0]]=[anchors[1][0],anchors[0][0]];
    if(['1','true'].includes(attr(transform,'flipV')))[anchors[0][1],anchors[1][1]]=[anchors[1][1],anchors[0][1]];
    const stroke=branch(props,'ln');
    const textColor=tx?xmlNodes(tx,'srgbClr')[0]:null;
    const drawing={...excelStroke(stroke,theme,'#202020'),
        id:attr(info,'id')?path+'#'+attr(info,'id'):undefined,source:attr(info,'name'),anchors,
        kind:!kind || ['1','true'].includes(textbox)?'text':kind,
        label:parts(tx,'p').map(p=>xmlNodes(p,'t').map(node=>node.textContent).join('')).join('\n'),
        arrows:['headEnd','tailEnd'].filter(end=>!['','none'].includes(attr(branch(stroke,end),'type')))};
    const fill=excelPaint(props,theme,null);
    if(fill && drawing.kind==='rect')drawing.fill=fill;
    if(textColor && drawing.kind==='text' && /^[a-f0-9]{6}$/i.test(attr(textColor,'val')))drawing.color='#'+attr(textColor,'val');
    return drawing;
}

function readChartShapes(files,path,theme){
    const root=xmlFile(files[path]).documentElement;
    const result=[];
    let skipped=0;
    for(const anchor of root.children){
        const coordinates=['from','to'].map(end=>['x','y'].map(key=>numeric(value(anchor,end,key))));
        const objects=Array.from(anchor.children).filter(node=>!['from','to','ext'].includes(node.localName));
        for(const object of objects){
            const shape=anchor.localName==='relSizeAnchor' && coordinates.flat().every(point=>point!==null)?
                chartShape(object,coordinates.map(pair=>[...pair]),path,theme):null;
            if(shape)result.push(shape);else skipped++;
        }
    }
    return {drawings:result,skipped};
}

function referenceCells(formula,readSheet){
    const match=String(formula).match(/^(.+)!\$?([A-Z]+)\$?(\d+)(?::\$?\2\$?(\d+))?$/);
    if(!match)return [];
    const [,token,letters,start,end]=match;
    const column=Array.from(letters).reduce((sum,ch)=>sum*26+ch.charCodeAt(0)-64,0)-1;
    const data=readSheet(token.replace(/^'|'$/g,'').replace(/''/g,"'"));
    if(!data)return [];
    return data.slice(Number(start)-1,Number(end??start)).map((row,index)=>[index,row?.[column]]);
}

function seriesData(node,readSheet){
    if(!node)return {points:[],count:0};
    const reference=branch(node,'numRef') ?? branch(node,'strRef');
    const store=branch(reference,'numCache') ?? branch(reference,'strCache') ??
        branch(node,'numLit') ?? branch(node,'strLit');
    if(store && parts(store,'pt').length){
        const points=parts(store,'pt').map(point=>[Number(attr(point,'idx')),value(point,'v')]);
        return {points,count:numeric(attr(branch(store,'ptCount'),'val')) ?? points.length};
    }
    const points=referenceCells(value(reference,'f'),readSheet);
    return {points,count:points.length};
}

function chartPreview(xml,theme,readSheet){
    const plot=branch(xml.documentElement,'chart','plotArea');
    if(!plot)return null;
    const scale=Object.fromEntries(Array.from(branch(plot,'valAx','scaling')?.children ?? [])
        .map(node=>[node.localName,attr(node,'val')]));
    const base=numeric(scale.logBase)>1?Number(scale.logBase):null;
    const categories=new Map(),entries=[],labels=[];
    let count=0,low=Infinity,high=-Infinity;
    for(const series of xmlNodes(plot,'ser')){
        const data=seriesData(branch(series,'val'),readSheet);
        const style=branch(series,'spPr','ln');
        if(branch(style,'noFill'))continue;
        const points=new Map(data.points.map(([id,value])=>[id,numeric(value)])
            .filter(([,price])=>price!==null && (!base || price>0)));
        if(!points.size)continue;
        for(const price of points.values()){low=Math.min(low,price);high=Math.max(high,price);}
        const cat=seriesData(branch(series,'cat'),readSheet);
        for(const [index,label] of cat.points)if(label)categories.set(index,label);
        count=Math.max(count,data.count);
        for(const key of points.keys())count=Math.max(count,key+1);
        entries.push({points,...excelStroke(style,theme,'#518bc0')});
        for(const label of parts(branch(series,'dLbls'),'dLbl')){
            const index=Number(attr(branch(label,'idx'),'val'));
            if(attr(branch(label,'showVal'),'val')==='1' && points.has(index))labels.push([index,points.get(index),label]);
        }
    }
    if(!entries.length)return null;
    low=numeric(scale.min) ?? low;
    high=numeric(scale.max) ?? high;
    if(base && low<=0)return null;
    if(high===low){low*=.95;high*=1.05;}
    if(high<=low)return null;
    let bounds=[.045,.054,.976,.933];
    const manual=branch(plot,'layout','manualLayout');
    const [x,y,w,h]=['x','y','w','h'].map(key=>numeric(attr(branch(manual,key),'val')));
    if([x,y,w,h].every(n=>n!==null) && x>=0 && y>=0 && w>0 && h>0 && x+w<=1 && y+h<=1)bounds=[x,y,x+w,y+h];
    const [l,t,r,b]=bounds,reversed=scale.orientation==='maxMin';
    const X=index=>l+(r-l)*(index+.5)/Math.max(count,1);
    const Y=price=>{
        const fraction=base?Math.log(price/low)/Math.log(high/low):(price-low)/(high-low);
        return reversed?t+(b-t)*fraction:b-(b-t)*fraction;
    };
    const hasPrice=price=>price>=low && price<=high;
    const paths=entries.map(({points,...style})=>({
        ...style,points:[...points].sort((a,b)=>a[0]-b[0]).filter(([,price])=>hasPrice(price))
            .map(([index,price])=>[X(index),Y(price)])
    })).filter(path=>path.points.length);
    if(!paths.length)return null;
    const ticks=Array.from({length:6},(_,i)=>{
        const price=base?low*Math.pow(high/low,i/5):low+(high-low)*i/5;
        return [Y(price),String(price)];
    });
    return {scale,preview:{bounds,paths,ticks,priceDomain:{low,high,log:!!base,reversed},
        annotations:labels.filter(([,price])=>hasPrice(price)).map(([index,price,label])=>{
            const layout=branch(label,'layout','manualLayout');
            return {point:[X(index),Y(price)],text:String(price),
                offset:[numeric(attr(branch(layout,'x'),'val')) ?? .012,numeric(attr(branch(layout,'y'),'val')) ?? -.025]};
        }),
        categories:[...categories].sort((a,b)=>a[0]-b[0]).map(([index,label])=>[X(index),label])}};
}

function excelSheetCharts(files,sheet,readSheet,theme){
    const root=xmlFile(files[sheet.file]).documentElement;
    const position=positionFromCells(root);
    const charts={};
    let skipped=0;
    for(const path of workbookLinks(files,sheet.file,'drawing').values()){
        const drawings=xmlFile(files[path]).documentElement;
        const related=workbookLinks(files,path,'chart');
        const targets=[];
        for(const anchor of drawings.children){
            const marker=branch(anchor,'graphicFrame','graphic','graphicData','chart');
            const file=related.get(relationshipId(marker));
            if(!file)continue;
            const chart=chartPreview(xmlFile(files[file]),theme,readSheet);
            if(!chart){skipped++;continue;}
            const key=file.split('/').pop().replace(/\.xml$/,'');
            chart.drawings=[];
            chart.excel_object=attr(xmlNodes(branch(anchor,'graphicFrame'),'cNvPr')[0],'name') || key;
            for(const shapePath of workbookLinks(files,file,'chartUserShapes').values()){
                const shapes=readChartShapes(files,shapePath,theme);
                chart.drawings.push(...shapes.drawings);
                skipped+=shapes.skipped;
            }
            charts[key]=chart;
            const a=position(branch(anchor,'from')),b=position(branch(anchor,'to'));
            if(a && b && a[0]<b[0] && a[1]<b[1]){
                chart.preview.aspect=(b[0]-a[0])/(b[1]-a[1]);
                targets.push({a,b,chart});
            }
        }
        for(const anchor of drawings.children){
            const object=Array.from(anchor.children).find(node=>['sp','cxnSp','grpSp','pic'].includes(node.localName));
            if(!object)continue;
            const a=position(branch(anchor,'from')),b=position(branch(anchor,'to'));
            const matches=a && b?targets.filter(target=>target.a[0]<=a[0] && target.a[1]<=a[1] &&
                b[0]<=target.b[0] && b[1]<=target.b[1]):[];
            if(matches.length!==1){skipped++;continue;}
            const target=matches[0];
            const points=[a,b].map(point=>point.map((coordinate,i)=>(coordinate-target.a[i])/(target.b[i]-target.a[i])));
            const shape=chartShape(object,points,path,theme);
            if(shape)target.chart.drawings.push(shape);else skipped++;
        }
    }
    const primary=Object.keys(charts).sort((a,b)=>charts[b].drawings.length-charts[a].drawings.length)[0] ?? null;
    return {excel:{charts,omittedCount:skipped},chart:primary};
}
