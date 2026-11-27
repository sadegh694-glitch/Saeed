'use strict';

const symbolChangesKey='neowave-symbols-v1';
const emptyFrame={cash:[],excel:{charts:{}},chart:null};
const noSymbol={id:'',name:'',frames:{}};
const workspacePrefix='neowave-mobile-v3:';
let symbolChanges, symbolEntries, symbolEditMode;
let pendingImport, importedWorkbook;
const importParts=new Map();
const importRequestKey='neowave-import-request-v2';

function symbolLibrary(){
    const changes=symbolChanges;
    const hidden=new Set(changes.hidden);
    return [...catalog,...changes.added].filter(item=>!hidden.has(item.id)).map(item=>({
        ...item,name:changes.names[item.id] ?? item.name,frames:{...item.frames,...changes.frames[item.id]}
    }));
}

function updateSymbolSelect(){
    get('activeSymbolName').textContent=symbol.name || 'انتخاب نماد';
    const rows=symbolEntries.map(entry=>{
        const button=document.createElement('button');
        button.type='button';
        button.dataset.symbol=entry.id;
        button.setAttribute('aria-current',String(entry.id===symbol.id));
        const name=document.createElement('span');
        name.textContent=entry.name;
        const detail=document.createElement('small');
        const timeframeCount=Object.keys(entry.frames).length;
        detail.textContent=(entry.id===symbol.id?'✓  ':'')+format.format(timeframeCount)+' تایم‌فریم';
        button.append(name,detail);
        button.onclick=()=>{
            clearPendingImport();
            editSymbol(null);
            symbolMessage('');
            showSymbol(entry.id);
            setManagerOpen(false);
        };
        return button;
    });
    if(!rows.length){
        const line=document.createElement('p');
        line.textContent='برای شروع یک فایل داده وارد کن.';
        rows.push(line);
    }
    get('symbolList').replaceChildren(...rows);
    for(const id of ['renameSymbol','removeSymbol','addFrameFile'])get(id).disabled=!symbol.id;
}

function showSymbol(id,selectedFrame){
    const entry=symbolEntries.find(item=>item.id===id) ?? symbolEntries[0] ?? noSymbol;
    openWorkspace(entry,selectedFrame ?? preferredFrame(entry));
    updateSymbolSelect();
}

function saveSymbols(next,id,selectedFrame){
    writeStorage(symbolChangesKey,next);
    if(!storageOK){symbolMessage('فضای کافی برای ذخیرهٔ اطلاعات نماد وجود ندارد.');return false;}
    symbolChanges=next;
    symbolEntries=symbolLibrary();
    showSymbol(id,selectedFrame);
    return true;
}

function symbolMessage(message){
    get('symbolMessage').textContent=message;
}

function editSymbol(mode){
    symbolEditMode=mode;
    get('symbolEdit').hidden=!mode;
    if(!mode)return;
    const input=get('symbolName');
    input.value=mode==='rename'?symbol.name:'';
    input.focus();
}

function normalizedName(value){
    return String(value ?? '').trim().replace(/[يى]/g,'ی').replace(/ك/g,'ک').replace(/\s+/g,' ').toLowerCase();
}

function newSymbolId(){
    return 'user-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
}

function submitSymbol(event){
    event.preventDefault();
    const name=get('symbolName').value.trim();
    const adding=symbolEditMode==='new';
    if(!name || symbolEntries.some(entry=>(adding||entry.id!==symbol.id) && normalizedName(entry.name)===normalizedName(name))){
        symbolMessage('یک نام تازه و غیرتکراری وارد کن.');
        return;
    }
    const next=clone(symbolChanges);
    const id=adding?newSymbolId():symbol.id;
    if(adding)next.added.push({id,name,frames:{}});
    else next.names[id]=name;
    if(saveSymbols(next,id)){
        editSymbol(null);
        symbolMessage(adding?'نماد ساخته شد. برای شروع دادهٔ یک تایم‌فریم را اضافه کن.':'نام نماد ویرایش شد.');
    }
}

function removeActiveSymbol(){
    if(!symbol.id)return;
    const name=symbol.name,id=symbol.id;
    const frames=Object.keys(symbol.frames).map(key=>frameNames[key] ?? key);
    const description=frames.length?'تایم‌فریم‌ها: '+frames.join('، ')+'\nتمام تحلیل‌ها و ترسیم‌های این نماد هم حذف می‌شوند.':'این نماد هیچ تایم‌فریم یا تحلیلی ندارد.';
    if(!confirm('نماد «'+name+'» حذف شود؟\n'+description))return;
    const next=clone(symbolChanges);
    next.added=next.added.filter(entry=>entry.id!==id);
    if(catalog.some(entry=>entry.id===id))next.hidden.push(id);
    delete next.names[id];
    delete next.frames[id];
    if(!saveSymbols(next,null))return;
    try{
        for(const key of Object.keys(localStorage)){
            if(key.startsWith(workspacePrefix+id+':'))localStorage.removeItem(key);
        }
        if(id==='kechad'){
            localStorage.removeItem('neowave-kechad-1m-v1');
            localStorage.removeItem('neowave-kechad-workspace-v2');
        }
        const selection=readStorage(libraryKey);
        if(selection?.frames){
            delete selection.frames[id];
            writeStorage(libraryKey,selection);
        }
    }catch{}
    clearPendingImport();
    editSymbol(null);
    symbolMessage('نماد «'+name+'» حذف شد.');
}

function asciiDigits(value){
    return String(value ?? '').replace(/[۰-۹٠-٩]/g,ch=>String(ch.charCodeAt(0)-(ch<'۰'?0x660:0x6f0)));
}

function frameCode(value){
    const cleaned=asciiDigits(value).trim();
    const key=cleaned.toLowerCase();
    const names={'ماهانه':'1M','شش ماهه':'6M','شش‌ماهه':'6M','هفتگی':'w1','روزانه':'d1','یک ساعته':'1h'};
    if(Object.prototype.hasOwnProperty.call(names,key))return names[key];
    if(/^\d+(?:\.\d+)?[MY]$/.test(cleaned))return cleaned;
    if(/^(d1|1d)$/.test(key))return 'd1';
    if(/^(w1|1w)$/.test(key))return 'w1';
    if(/^\d+(?:\.\d+)?[my]$/.test(key) && (key==='6m'||key.endsWith('y')))return key.toUpperCase();
    if(key==='monthly')return '1M';
    if(key==='daily')return 'd1';
    if(key==='weekly')return 'w1';
    if(/^h\d+$/.test(key))return key.slice(1)+'h';
    if(/^\d+h$/.test(key))return key;
    if(/^\d+min$/.test(key))return key.slice(0,-2);
    if(/^m\d+$/.test(key))return key.slice(1)+'m';
    return cleaned;
}

function parseDelimited(source){
    const text=source.replace(/^\ufeff/,'');
    const heading=text.split(/\r?\n/).find(value=>value.trim()) ?? '';
    const delimiter=heading.includes('\t')?'\t':heading.includes(';')?';':',';
    let quoted=false,cell='',row=[];
    const rows=[];
    for(let i=0;i<text.length;i++){
        const ch=text[i];
        if(ch==='"'){
            if(quoted && text[i+1]==='"'){cell+='"';i++;}
            else quoted=!quoted;
        }else if(!quoted && ch===delimiter){
            row.push(cell);cell='';
        }else if(!quoted && (ch==='\r'||ch==='\n')){
            if(ch==='\r' && text[i+1]==='\n')i++;
            rows.push([...row,cell]);row=[];cell='';
        }else cell+=ch;
    }
    if(quoted)throw Error('علامت نقل‌قول در فایل CSV کامل نیست.');
    if(row.length || cell)rows.push([...row,cell]);
    return rows;
}

function positivePrice(value){
    const raw=asciiDigits(value).trim().replace(/[,٬،\s]/g,'').replace(/٫/g,'.');
    if(!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw))return null;
    const number=Number(raw);
    return Number.isFinite(number) && number>0?number:null;
}

function priceColumnLabel(index){
    let label='';
    for(let value=index+1;value>0;value=Math.floor((value-1)/26)){
        label=String.fromCharCode(65+(value-1)%26)+label;
    }
    return label;
}

function priceChoices(rows){
    const seen=new Map();
    for(const row of rows)row.forEach((value,column)=>{
        const price=positivePrice(value);
        if(price===null)return;
        if(!seen.has(column))seen.set(column,{column,count:0,sample:[]});
        const entry=seen.get(column);
        entry.count++;
        if(entry.sample.length<3)entry.sample.push(price);
    });
    return [...seen.values()].filter(entry=>entry.count>=2).sort((a,b)=>b.count-a.count || a.column-b.column);
}

function analyzePriceSheet(name,rows,excel=false){
    try{
        return {name,cash:rowsToCash(rows,excel)};
    }catch(error){
        if(error.code!=='missingPriceHeader')return {name,error:error.message};
        const choices=priceChoices(rows);
        return choices.length?{name,rows,choices}:{name,error:'ستونی با دست‌کم دو قیمت مثبت پیدا نشد.'};
    }
}

function rowsToCash(rows,excel=false,manualColumn=null){
    const prices=new Set(['cash','close','price','قیمت','قیمت پایانی','پایانی']);
    const stamps=new Set(['date','time','datetime','timestamp','تاریخ','زمان']);
    const hints=new Set(['hint','hh','hhh','توضیح','یادداشت']);
    const headers=rows.slice(0,30).map(row=>row.map(normalizedName));
    const heading=manualColumn===null?headers.findIndex(row=>row.some(value=>prices.has(value))):-1;
    if(heading<0 && manualColumn===null){
        const error=Error('سربرگ قیمت پیدا نشد.');
        error.code='missingPriceHeader';
        throw error;
    }
    const fields=headers[heading] ?? [];
    const cashIndex=fields.indexOf('cash');
    const priceIndex=manualColumn ?? (cashIndex>=0?cashIndex:fields.findIndex(value=>prices.has(value)));
    const dateColumns=fields.flatMap((value,index)=>stamps.has(value)?[index]:[]);
    const hintIndex=fields.findIndex(value=>hints.has(value));
    const cash=[];
    rows.slice(heading+1).forEach((row,index)=>{
        const price=positivePrice(row[priceIndex]);
        if(price===null)return;
        const line=heading+index+2;
        const dateIndex=dateColumns.find(index=>String(row[index] ?? '').trim());
        const dateHeading=fields[dateIndex];
        let stamp=String(row[dateIndex] ?? '').trim().slice(0,48);
        if(excel && ['date','تاریخ','datetime'].includes(dateHeading) && /^\d+(?:\.\d+)?$/.test(stamp)){
            const serial=Number(stamp);
            if(serial>20000 && serial<100000)stamp=new Date(Date.UTC(1899,11,30)+Math.floor(serial)*86400000).toISOString().slice(0,10);
        }
        cash.push({stamp:stamp||String(line),price,hint:String(row[hintIndex] ?? '').slice(0,80),row:line});
    });
    if(cash.length<2)throw Error('فایل باید دست‌کم دو قیمت مثبت داشته باشد.');
    return cash;
}

function xmlFile(content){
    const doc=new DOMParser().parseFromString(content ?? '','application/xml');
    if(doc.getElementsByTagName('parsererror').length)throw Error('ساختار فایل اکسل خوانده نشد.');
    return doc;
}

function xmlNodes(node,name){
    return [...node.getElementsByTagNameNS('*',name)];
}

function xlsxSheets(files){
    const book=xmlFile(files['xl/workbook.xml']);
    const links=xmlFile(files['xl/_rels/workbook.xml.rels']);
    const paths=new Map(xmlNodes(links,'Relationship').filter(link=>link.getAttribute('TargetMode')!=='External')
        .map(link=>[link.getAttribute('Id'),link.getAttribute('Target')]));
    return xmlNodes(book,'sheet').map(sheet=>{
        const id=sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id') ||
            sheet.getAttribute('r:id');
        const target=paths.get(id) ?? '';
        const file=target.startsWith('/')?target.slice(1):'xl/'+target.replace(/^\.\//,'');
        return {name:sheet.getAttribute('name'),file};
    }).filter(sheet=>files[sheet.file]);
}

function xlsxSheetRows(files,file){
    const shared=files['xl/sharedStrings.xml']?xmlNodes(xmlFile(files['xl/sharedStrings.xml']),'si')
        .map(item=>xmlNodes(item,'t').map(part=>part.textContent).join('')):[];
    return xmlNodes(xmlFile(files[file]),'row').map(row=>{
        const values=[];
        for(const cell of xmlNodes(row,'c')){
            const letters=(cell.getAttribute('r') ?? '').match(/^[A-Z]+/)?.[0] ?? '';
            const col=letters?Array.from(letters).reduce((total,ch)=>total*26+ch.charCodeAt(0)-64,0)-1:values.length;
            if(col>255)continue;
            const type=cell.getAttribute('t'),raw=xmlNodes(cell,'v')[0]?.textContent ?? '';
            values[col]=type==='s'?shared[Number(raw)] ?? '':
                type==='inlineStr'?xmlNodes(cell,'t').map(item=>item.textContent).join(''):
                type==='e'||type==='b'?'':raw;
        }
        return values;
    });
}

function setManagerOpen(open){
    get('symbolManager').hidden=!open;
    get('symbolToggle').setAttribute('aria-expanded',String(open));
}

function clearPendingImport(){
    pendingImport=importedWorkbook=null;
    importParts.clear();
    get('sheetChooser').hidden=true;
    try{localStorage.removeItem(importRequestKey);}catch{}
}

function suggestedSymbolName(filename){
    return String(filename ?? '').split(/[\\/]/).at(-1).replace(/\.(xlsx|csv|tsv)$/i,'').trim().slice(0,48);
}

function inferredFrame(sheetName){
    const code=frameCode(sheetName.replace(/\s*\([^)]*\)\s*$/,''));
    return /^(w1|d1|\d+(?:\.\d+)?[MY]|\d+[hm])$/.test(code)?code:'';
}

function validFrame(key){
    return key.length>0 && key.length<=24 && /^[\p{L}\p{N} ._\-‌]+$/u.test(key) &&
        !Object.prototype.hasOwnProperty.call(Object.prototype,key);
}

function importPreview(name,sheets){
    const existing=symbolEntries.find(entry=>entry.id===pendingImport.id);
    if(pendingImport.id && !existing)throw Error('نماد مقصد پیدا نشد.');
    importedWorkbook=sheets;
    get('importNameField').hidden=!!existing;
    const nameField=get('importSymbolName');
    nameField.required=!existing;
    nameField.value=existing?.name ?? (suggestedSymbolName(name)||'');
    nameField.readOnly=!!existing;
    let valid=0;
    const defaults=new Set(Object.keys(existing?.frames ?? {}));
    const entries=sheets.map((sheet,index)=>{
        const row=document.createElement('div');
        row.className='importSheet';
        const use=document.createElement('input');
        use.type='checkbox';
        use.setAttribute('aria-label','ورود '+sheet.name);
        const importable=!!(sheet.cash || sheet.choices || sheet.chart);
        use.disabled=!importable;
        const frameInput=document.createElement('input');
        frameInput.type='text';
        frameInput.maxLength=24;
        frameInput.setAttribute('list','frameChoices');
        frameInput.setAttribute('aria-label','تایم‌فریم '+sheet.name);
        frameInput.placeholder='تایم‌فریم';
        frameInput.disabled=!importable;
        const detail=document.createElement('output');
        detail.textContent=sheet.name+' · '+(sheet.cash?format.format(sheet.cash.length):sheet.choices?'تأیید ستون قیمت':sheet.chart?'نمودار اکسل':sheet.error);
        if(sheet.cash && sheet.chart)detail.textContent+=' · اکسل';
        if(importable){
            valid++;
            const key=inferredFrame(sheet.name);
            frameInput.value=key || '';
            const canAttach=!!(sheet.chart && existing?.frames[key]);
            use.checked=canAttach || (!!(sheet.cash || !sheet.choices && sheet.chart) &&
                ((!!key && !defaults.has(key)) || (!key && sheets.length===1)));
            if(use.checked && key)defaults.add(key);
            if(sheet.cash)frameInput.oninput=()=>{use.checked=true;};
        }
        row.dataset.sheet=String(index);
        row.append(use,detail,frameInput);
        if(sheet.choices){
            const priceInput=document.createElement('select');
            priceInput.className='priceColumn';
            priceInput.setAttribute('aria-label','ستون قیمت '+sheet.name);
            for(const [rank,entry] of sheet.choices.entries()){
                const option=document.createElement('option');
                option.value=String(entry.column);
                option.textContent=(rank===0?'پیشنهاد: ':'')+priceColumnLabel(entry.column)+' · '+
                    entry.sample.map(value=>format.format(value)).join('، ');
                priceInput.append(option);
            }
            // Reviewing the suggestion and checking the sheet are separate from importing it.
            priceInput.onchange=()=>{use.checked=true;};
            row.append(priceInput);
        }
        return row;
    });
    get('importSheets').replaceChildren(...entries);
    get('useSheet').disabled=!valid;
    get('sheetChooser').hidden=false;
    setManagerOpen(true);
    const manual=sheets.some(sheet=>sheet.choices);
    symbolMessage(valid?(manual?'برای برگه‌های بدون سربرگ، نمونهٔ ستون قیمت را ببین و برگه را علامت بزن.':
        format.format(valid)+' برگهٔ قابل ورود پیدا شد. موارد انتخاب‌شده را ثبت کن.'): 
        'هیچ برگهٔ معتبری پیدا نشد. دلیل هر برگه در فهرست آمده است.');
}

function commitWorkbook(event){
    event.preventDefault();
    if(!pendingImport || !importedWorkbook)return;
    const existing=symbolEntries.find(entry=>entry.id===pendingImport.id);
    if(pendingImport.id && !existing){symbolMessage('نماد مقصد پیدا نشد.');return;}
    const name=existing?.name ?? get('importSymbolName').value.trim();
    if(!name){symbolMessage('نام نماد را وارد کن.');return;}
    if(!existing && symbolEntries.some(entry=>normalizedName(entry.name)===normalizedName(name))){
        symbolMessage('این نام از قبل وجود دارد. نام دیگری بده یا از «افزودن تایم‌فریم به نماد فعلی» استفاده کن.');
        return;
    }
    const frames={};
    for(const row of get('importSheets').children){
        const [use,,field,priceInput]=row.children;
        const item=importedWorkbook[Number(row.dataset.sheet)];
        if(!use.checked || (!item.cash && !item.choices && !item.chart))continue;
        const key=frameCode(field.value);
        if(!validFrame(key)){symbolMessage('تایم‌فریم معتبر برای «'+item.name+'» وارد کن.');field.focus();return;}
        const previousFrame=existing?.frames[key];
        if((previousFrame && !item.chart) || Object.prototype.hasOwnProperty.call(frames,key)){
            symbolMessage('تایم‌فریم «'+key+'» تکراری است. نامش را تغییر بده یا انتخابش را بردار.');
            field.focus();
            return;
        }
        const cashRows=previousFrame?.cash.length?previousFrame.cash:item.cash ??
            (item.choices?rowsToCash(item.rows,false,Number(priceInput.value)):[]);
        const charts={...previousFrame?.excel.charts,...item.excel?.charts};
        frames[key]={...emptyFrame,...previousFrame,cash:cashRows,
            excel:{...previousFrame?.excel,...item.excel,charts},chart:previousFrame?.chart ?? item.chart ?? null};
    }
    const keys=Object.keys(frames);
    if(!keys.length){symbolMessage('دست‌کم یک برگه را انتخاب کن.');return;}
    const id=existing?.id ?? newSymbolId();
    const next=clone(symbolChanges);
    if(!existing)next.added.push({id,name,frames:{}});
    next.frames[id]={...next.frames[id],...frames};
    if(saveSymbols(next,id,keys.includes('1M')?'1M':keys[0])){
        clearPendingImport();
        setManagerOpen(false);
        switchPage('cash');
        refresh('«'+name+'» با '+format.format(keys.length)+' تایم‌فریم ثبت شد.');
    }
}

function receiveSymbolPart(token,path,chunk){
    if(!pendingImport || pendingImport.token!==token)return;
    if(!importParts.has(path))importParts.set(path,[]);
    importParts.get(path).push(chunk);
}

function finishSymbolImport(token,kind,error,filename){
    if(!pendingImport || pendingImport.token!==token)return;
    setManagerOpen(true);
    if(error){clearPendingImport();symbolMessage(error);return;}
    const files=Object.fromEntries([...importParts].map(([path,chunks])=>[path,chunks.join('')]));
    importParts.clear();
    try{
        if(kind==='csv'){
            importPreview(filename,[analyzePriceSheet(suggestedSymbolName(filename)||'CSV',parseDelimited(files.csv ?? ''))]);
            return;
        }
        const sheets=xlsxSheets(files);
        if(!sheets.length)throw Error('برگهٔ قابل‌خواندن در فایل اکسل پیدا نشد.');
        const data=new Map(sheets.map(sheet=>[sheet.name,xlsxSheetRows(files,sheet.file)]));
        const theme=workbookColors(files);
        importPreview(filename,sheets.map(sheet=>{
            const candidate=analyzePriceSheet(sheet.name,data.get(sheet.name),true);
            try{return {...candidate,...excelSheetCharts(files,sheet,name=>data.get(name),theme)};}
            catch(failure){return {...candidate,error:failure.message};}
        }));
    }catch(failure){
        clearPendingImport();
        symbolMessage(failure.message);
    }
}

function beginImport(id){
    clearPendingImport();
    editSymbol(null);
    pendingImport={id,token:Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)};
    try{localStorage.setItem(importRequestKey,JSON.stringify(pendingImport));}catch{}
    symbolMessage('فایل XLSX یا CSV را انتخاب کن.');
    if(window.NeoWaveAndroid?.openSymbolFile)window.NeoWaveAndroid.openSymbolFile(pendingImport.token);
    else get('csvFile').click();
}

function wireSymbolManagement(){
    symbolChanges=readStorage(symbolChangesKey) ?? {added:[],names:{},hidden:[],frames:{}};
    symbolEntries=symbolLibrary();
    pendingImport=readStorage(importRequestKey);
    get('symbolToggle').onclick=()=>{
        const open=get('symbolManager').hidden;
        setManagerOpen(open);
        if(!open){editSymbol(null);clearPendingImport();}
    };
    get('closeSymbols').onclick=()=>{editSymbol(null);clearPendingImport();setManagerOpen(false);};
    get('newSymbol').onclick=()=>editSymbol('new');
    get('renameSymbol').onclick=()=>editSymbol('rename');
    get('cancelSymbolEdit').onclick=()=>editSymbol(null);
    get('symbolEdit').onsubmit=submitSymbol;
    get('removeSymbol').onclick=removeActiveSymbol;
    get('importData').onclick=()=>beginImport(null);
    get('addFrameFile').onclick=()=>beginImport(symbol.id);
    get('cancelImport').onclick=()=>{clearPendingImport();symbolMessage('ورود داده لغو شد.');};
    get('sheetChooser').onsubmit=commitWorkbook;
    get('csvFile').onchange=async event=>{
        const [file]=event.target.files;
        event.target.value='';
        if(!file || !pendingImport)return;
        const {token}=pendingImport;
        if(file.size>3000000){finishSymbolImport(token,null,'حجم فایل بیش از حد مجاز است.');return;}
        if(/\.xlsx$/i.test(file.name)){
            finishSymbolImport(token,null,'برای باز کردن اکسل، فایل را از نسخهٔ اندروید انتخاب کن.');
            return;
        }
        try{
            receiveSymbolPart(token,'csv',await file.text());
            finishSymbolImport(token,'csv',null,file.name);
        }catch(error){finishSymbolImport(token,null,error.message);}
    };
    get('exportExcel').onclick=()=>{
        if(!cash.length)return;
        const filename=(symbol.name+'-'+timeframe).replace(/[\\/:*?"<>|]/g,'_')+'.xlsx';
        if(window.NeoWaveAndroid?.saveWorkbook){
            const rows=cash.map(({stamp,price,hint})=>[stamp,price,hint]);
            window.NeoWaveAndroid.saveWorkbook(JSON.stringify(rows),filename,timeframe);
        }else symbolMessage('ذخیرهٔ فایل XLSX در نسخهٔ اندروید انجام می‌شود.');
    };
}
