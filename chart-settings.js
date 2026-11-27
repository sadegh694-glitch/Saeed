'use strict';

const chartDefaults={color:null,background:null,weight:null,stroke:'solid',scale:'log'};
const excelChartDefaults={...chartDefaults,stroke:null,scale:'source'};
const chartControls={chartLineColor:'color',chartBackground:'background',
    chartWeight:'weight',chartStroke:'stroke',chartScale:'scale'};
const chartPresets={night:{background:'#112135',color:'#61e0d2',weight:2},
    paper:{background:'#f4f8fc',color:'#155d83',weight:2}};
let chartStyle={...chartDefaults};

function activePriceScale(){
    if(chartStyle.scale==='source'){
        return reference?.preview.priceDomain?reference.preview.priceDomain.log?'log':'linear':
            Number(reference?.scale.logBase)>1?'log':'linear';
    }
    if(view==='excel' && chartStyle.scale==='log' && reference?.preview.priceDomain?.low<=0)return 'linear';
    return chartStyle.scale;
}

function appearance(){
    const background=chartStyle.background ?? (view==='excel'?'#f7f9fc':'#111e2e');
    const rgb=Number.parseInt(background.slice(1),16);
    const luminance=.213*((rgb>>16)&255)+.715*((rgb>>8)&255)+.072*(rgb&255);
    return {background,color:chartStyle.color ?? (view==='excel'?reference?.preview.paths[0]?.color ?? '#27748c':'#67d8d7'),
        weight:chartStyle.weight ?? (view==='excel'?1.5:2),stroke:chartStyle.stroke ?? 'solid',scale:activePriceScale(),
        ink:luminance>128?'#344e66':'#afc8dc',grid:luminance>128?'#cad8e6':'#2d4359'};
}

function priceCoordinate(price,scale=chartStyle.scale){
    return scale==='linear'?price:Math.log(price);
}

function priceFromCoordinate(value,scale=chartStyle.scale){
    return scale==='linear'?value:Math.exp(value);
}

function validChartPrice(price){
    const floor=chartStyle.scale==='linear'?Math.max(Number.MIN_VALUE,(cash[0]?.price ?? 1)*1e-9):Number.MIN_VALUE;
    return Math.max(floor,price);
}

function priceShift(price,delta){
    return validChartPrice(priceFromCoordinate(priceCoordinate(price)+delta));
}

function loadChartControls(){
    const style=appearance();
    get('sourceScale').hidden=view!=='excel';
    for(const [id,key] of Object.entries(chartControls))get(id).value=key==='scale'?chartStyle.scale:style[key];
}

function applyChartStyle(patch){
    const previous=chartStyle.scale;
    Object.assign(chartStyle,patch);
    if(previous!==chartStyle.scale){
        resetGesture();
        if(view!=='excel' && cashPriceRange){
            const low=priceFromCoordinate(cashPriceRange.low,previous);
            const high=priceFromCoordinate(cashPriceRange.high,previous);
            cashPriceRange=low>0 && high>low && Number.isFinite(high)?
                {low:priceCoordinate(low),high:priceCoordinate(high)}:null;
        }
        updateDataPriceLimits();
    }
    saveWorkspace();
}

function wireChartSettings(){
    get('chartSettingsToggle').onclick=()=>{
        if(openToolPanel!=='chart')loadChartControls();
        toggleToolPanel('chart');
    };
    get('closeChartSettings').onclick=()=>toggleToolPanel('chart');
    for(const [id,key] of Object.entries(chartControls)){
        const control=get(id);
        control.onchange=()=>{
            if(!control.checkValidity() || !control.value){loadChartControls();return;}
            const value=control.type==='number'?Number(control.value):control.value;
            applyChartStyle({[key]:value});
        };
        if(control.type==='color'){
            control.oninput=()=>{
                chartStyle[key]=control.value;
                queueRender();
            };
        }
    }
    for(const button of get('chartPresets').querySelectorAll('button')){
        button.onclick=()=>{
            applyChartStyle(chartPresets[button.dataset.chartPreset] ?? (view==='excel'?excelChartDefaults:chartDefaults));
            loadChartControls();
        };
    }
}
