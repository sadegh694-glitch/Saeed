'use strict';

const patternTypes = {
    corrective:['زیگزاگ','فلت','مثلث انقباضی','مثلث انبساطی','مثلث خنثی','دیامتریک','سیمتریکال','ترکیبی'],
    impulsive:['ایمپالس','ایمپالس امتداددار','دیاگونال پیشرو','دیاگونال پایانی'],
    custom:[]
};
const boxStyleDefaults = {color:'#63cbd2',stroke:'solid',weight:2,fillColor:'#59d5df',fill:15,magnet:'weak'};
const styleControls = {boxColor:'color',boxStroke:'stroke',boxWeight:'weight',boxFillColor:'fillColor',boxFill:'fill',boxMagnet:'magnet'};
const toolNames = {pan:'نمودار',box:'مستطیل',fib:'فیبو',trend:'خط',mark:'حروف موج',text:'متن',excel:'اکسل'};
let openToolPanel=null, boxSettingsTab='appearance', selectedWave=-1;
let nextBoxStyle={...boxStyleDefaults};
let nextPattern={name:'نامشخص',patternFamily:'custom',patternType:'',side:'top'};

const nextStrokeStyles={trend:{},fib:{}};
let nextFibLevelStyles={};
const strokeInputs={drawingColor:'color',drawingWeight:'weight',drawingStroke:'stroke',drawingFont:'fontSize'};
const lineDashes={solid:[],dash:[7,5],dot:[2,4]};

function drawingStyle(drawing,level){
    return {color:toolColor[drawing.kind],weight:drawing.kind==='fib'?1:1.7,stroke:'solid',fontSize:12,
        ...drawing.style,...(level===undefined?null:drawing.levelStyles?.[level])};
}

function strokeTarget(kind){
    const drawing=selectionKind==='annotation'?annotations[selectedTool]:null;
    if(drawing?.kind===kind)return drawing;
    return {kind,style:nextStrokeStyles[kind],levelStyles:nextFibLevelStyles};
}

function loadStrokeSettings(kind,preferred){
    const drawing=strokeTarget(kind);
    const level=get('fibLevelStyle');
    if(kind==='fib'){
        const levels=parsedFibLevels() ?? drawing.levels ?? [];
        const requested=preferred ?? level.value;
        level.replaceChildren(...['all',...levels.map(String)].map(key=>{
            const option=document.createElement('option');
            option.value=key;
            option.textContent=key==='all'?'همهٔ سطوح':format.format(Number(key))+'٪';
            return option;
        }));
        level.value=levels.map(String).includes(requested)?requested:'all';
    }
    const selected=kind==='fib' && level.value!=='all'?level.value:undefined;
    const style=drawingStyle(drawing,selected);
    for(const [id,key] of Object.entries(strokeInputs))get(id).value=style[key];
    get('inheritFibStyle').hidden=selected===undefined || !drawing.levelStyles?.[selected];
}

function wireStrokeSettings(){
    get('fibLevelStyle').onchange=()=>loadStrokeSettings('fib');
    for(const [id,key] of Object.entries(strokeInputs)){
        get(id).onchange=e=>{
            if(!e.target.checkValidity() || !e.target.value){loadStrokeSettings(activeSettings());return;}
            const kind=activeSettings();
            if(kind!=='trend' && kind!=='fib')return;
            const target=strokeTarget(kind);
            const value=e.target.type==='number'?Number(e.target.value):e.target.value;
            const level=get('fibLevelStyle').value;
            if(kind==='fib' && level!=='all'){
                const styles=target.levelStyles ?? (target.levelStyles={});
                styles[level]={...styles[level],[key]:value};
            }else Object.assign(target.style ?? (target.style={}),{[key]:value});
            if(target===annotations[selectedTool])saveWorkspace();
            loadStrokeSettings(kind);
        };
    }
    get('inheritFibStyle').onclick=()=>{
        const target=strokeTarget('fib');
        if(target.levelStyles)delete target.levelStyles[get('fibLevelStyle').value];
        if(target===annotations[selectedTool])saveWorkspace();
        loadStrokeSettings('fib');
    };
}

function activeSettings(){
    if(view==='excel')return 'excel';
    if(selectionKind==='box')return 'box';
    if(selectionKind==='wave')return 'mark';
    if(selectionKind==='annotation')return annotations[selectedTool]?.kind ?? 'pan';
    return ['mark','edit'].includes(mode)?'mark':toolNames[mode]?mode:'pan';
}

function activeBoxSettings(){
    return selectionKind==='box'?boxes[activeBox]:null;
}

function boxStyle(box){
    return {...boxStyleDefaults,...box?.style};
}

function activeToolDeletion(){
    if(view==='excel'){
        const drawing=reference?.drawings[excelIndex];
        return drawing && drawing.visible!==false && !drawing.locked;
    }
    return selectionKind==='box' || selectionKind==='annotation' || (selectionKind==='wave' && selectedWave>=0);
}

function patternDetails(box){
    if(box.patternFamily)return {family:box.patternFamily,type:box.patternType};
    for(const [family,types] of Object.entries(patternTypes)){
        if(types.includes(box.name))return {family,type:box.name};
    }
    return {family:'custom',type:''};
}

function isZigzag(box){
    return patternDetails(box).type==='زیگزاگ';
}

function fillPatternTypes(family,type=''){
    const select=get('patternType');
    select.replaceChildren(...['',...patternTypes[family]].map(value=>{
        const option=document.createElement('option');
        option.value=value;
        option.textContent=value||'انتخاب نوع';
        return option;
    }));
    select.value=type;
    select.disabled=family==='custom';
}

function loadBoxSettings(){
    const box=activeBoxSettings() ?? nextPattern;
    const style=activeBoxSettings()?boxStyle(box):nextBoxStyle;
    for(const [id,key] of Object.entries(styleControls))get(id).value=style[key];
    const {family,type}=patternDetails(box);
    get('patternFamily').value=family;
    fillPatternTypes(family,type);
    get('patternTitle').value=box.name==='نامشخص'?'':box.name;
    get('labelSide').value=box.side;
}

function toggleToolPanel(panel){
    openToolPanel=openToolPanel===panel?null:panel;
    if(openToolPanel==='settings'){
        const kind=activeSettings();
        if(kind==='box')loadBoxSettings();
        if(['trend','fib'].includes(kind))loadStrokeSettings(kind,'all');
    }
    refresh();
}

function syncToolPanel(){
    const hasChart=!canvas.hidden;
    const kind=activeSettings();
    const settings=openToolPanel==='settings';
    const showSettings=hasChart && settings;
    get('chartTools').hidden=!hasChart;
    get('toolPanel').hidden=!hasChart || !openToolPanel;
    get('toolsToggle').hidden=view!=='cash';
    get('chartSettings').hidden=!hasChart || openToolPanel!=='chart';
    get('chartSettingsToggle').setAttribute('aria-expanded',String(openToolPanel==='chart'));
    get('savedReports').hidden=!boxes.length;
    get('settingsToggle').hidden=kind==='pan';
    get('toolsToggle').setAttribute('aria-expanded',String(openToolPanel==='menu'));
    get('settingsToggle').setAttribute('aria-expanded',String(settings));
    get('settingsToggle').textContent='تنظیمات '+toolNames[kind];
    get('settingsHeader').hidden=!showSettings;
    get('settingsTitle').textContent=toolNames[kind];
    get('tools').hidden=!hasChart || view!=='cash' || openToolPanel!=='menu';
    get('boxTools').hidden=!showSettings || kind!=='box';
    get('boxAppearance').hidden=boxSettingsTab!=='appearance';
    get('patternSettings').hidden=boxSettingsTab!=='pattern';
    get('appearanceTab').setAttribute('aria-pressed',String(boxSettingsTab==='appearance'));
    get('patternTab').setAttribute('aria-pressed',String(boxSettingsTab==='pattern'));
    get('fibTools').hidden=!showSettings || kind!=='fib';
    get('strokeTools').hidden=!showSettings || !['trend','fib'].includes(kind);
    get('fibLevelStyleRow').hidden=kind!=='fib';
    get('fibFontRow').hidden=kind!=='fib';
    if(kind!=='fib')get('inheritFibStyle').hidden=true;
    get('waveTools').hidden=!showSettings || kind!=='mark';
    get('excelTools').hidden=!showSettings || kind!=='excel' || !reference;
    for(const id of ['excelObject','excelLabel','excelRename','excelMove','excelReset']){
        get(id).hidden=!reference?.drawings.length;
    }
    get('deleteTool').hidden=!showSettings || !activeToolDeletion();
    const hints={
        pan:'ترسیم را روی نمودار لمس کن تا تنظیماتش در همین قسمت باز شود.',
        trend:'برای حرکت، بدنهٔ خط را بکش. دسته‌ها نقطه‌های خط را تغییر می‌دهند.',
        text:'برای ویرایش، متن را روی نمودار لمس کن.'
    };
    get('settingsNote').hidden=!showSettings || !hints[kind];
    get('settingsNote').textContent=hints[kind] ?? '';
}

function deleteActiveTool(){
    if(!activeToolDeletion() || !confirm('ترسیم انتخاب‌شده حذف شود؟'))return;
    if(view==='excel'){
        reference.drawings[excelIndex].visible=false;
    }else if(selectionKind==='box'){
        boxes.splice(activeBox,1);
        activeBox=Math.min(activeBox,boxes.length-1);
    }else if(selectionKind==='wave'){
        count.splice(selectedWave,1);
    }else{
        annotations.splice(selectedTool,1);
    }
    mode='pan';
    selectCashTarget(null);
    openToolPanel=null;
    saveWorkspace('ترسیم حذف شد.');
}

function wireToolSettings(){
    wireStrokeSettings();
    get('toolsToggle').onclick=()=>toggleToolPanel('menu');
    get('settingsToggle').onclick=()=>toggleToolPanel('settings');
    get('appearanceTab').onclick=()=>{boxSettingsTab='appearance';refresh();};
    get('patternTab').onclick=()=>{boxSettingsTab='pattern';refresh();};
    get('deleteTool').onclick=deleteActiveTool;
    for(const [id,key] of Object.entries(styleControls)){
        get(id).onchange=e=>{
            const value=['weight','fill'].includes(key)?Number(e.target.value):e.target.value;
            const box=activeBoxSettings();
            if(box){
                box.style={...boxStyle(box),[key]:value};
                saveWorkspace();
            }else nextBoxStyle[key]=value;
        };
    }
    get('patternFamily').onchange=e=>fillPatternTypes(e.target.value);
    get('patternType').onchange=e=>{
        if(e.target.value)get('patternTitle').value=e.target.value;
    };
    get('applyPattern').onclick=()=>{
        const patternFamily=get('patternFamily').value,patternType=get('patternType').value;
        const name=get('patternTitle').value.trim() || patternType || 'نامشخص';
        if(patternFamily!=='custom' && !patternType){refresh('نوع الگو را انتخاب کن.');return;}
        const updated={name,patternFamily,patternType,side:get('labelSide').value};
        const box=activeBoxSettings();
        if(box){Object.assign(box,updated);saveWorkspace('نام الگو ثبت شد.');}
        else nextPattern=updated;
        openToolPanel=null;
        refresh('نام الگو ثبت شد.');
    };
}
