'use strict';
// Versioned, explicit backup of user state. Bundled market data is NOT duplicated.
const BACKUP_SCHEMA='ir.neowave.mobile.backup';
const BACKUP_VERSION=1;
const BACKUP_MAX_BYTES=20_000_000;
const BACKUP_KEYS=new Set(['neowave-symbols-v1','neowave-mobile-library-v3',
    'neowave-kechad-1m-v1','neowave-kechad-workspace-v2']);
let backupChunks=[];
function isUserBackupKey(key){
    return key.startsWith('neowave-mobile-v3:') || BACKUP_KEYS.has(key) ||
        /^neowave-mobile-(?:library|selection|settings)/.test(key);
}
function backupSnapshot(){
    if(typeof persistWorkspace==='function' && typeof symbol!=='undefined' && symbol?.id) persistWorkspace();
    const entries={};
    for(let i=0;i<localStorage.length;i++){
        const key=localStorage.key(i);
        if(isUserBackupKey(key)) entries[key]=localStorage.getItem(key);
    }
    return {schema:BACKUP_SCHEMA,version:BACKUP_VERSION,createdAt:new Date().toISOString(),entries};
}
function backupExport(){
    try{
        const snapshot=backupSnapshot();
        if(!Object.keys(snapshot.entries).length){alert('هنوز اطلاعات شخصی برای پشتیبان‌گیری وجود ندارد.');return;}
        const name='NeoWave-Backup-'+new Date().toISOString().slice(0,10)+'.json';
        const content=JSON.stringify(snapshot);
        if(new Blob([content]).size>BACKUP_MAX_BYTES) throw Error('حجم پشتیبان از ۲۰ مگابایت بیشتر است.');
        if(window.NeoWaveAndroid?.saveProject){
            window.NeoWaveAndroid.saveProject(content,name);
        }else{
            const url=URL.createObjectURL(new Blob([content],{type:'application/json'}));
            const a=document.createElement('a');a.href=url;a.download=name;a.click();
            setTimeout(()=>URL.revokeObjectURL(url),3000);
        }
    }catch(error){alert('ساخت پشتیبان ناموفق بود: '+error.message);}
}
function backupRestore(){
    if(!confirm('فایل پشتیبان را انتخاب کن. قبل از جایگزینی اطلاعات فعلی، تأیید جداگانه گرفته می‌شود.'))return;
    if(window.NeoWaveAndroid?.openBackupFile)window.NeoWaveAndroid.openBackupFile();
    else document.getElementById('backupFile').click();
}
function beginBackupImport(){backupChunks=[];}
function receiveBackupPart(chunk){backupChunks.push(chunk);}
function finishBackupImport(){
    const raw=backupChunks.join('');backupChunks=[];
    if(new Blob([raw]).size>BACKUP_MAX_BYTES){alert('فایل پشتیبان بیش از حد بزرگ است.');return;}
    try{restoreBackupObject(JSON.parse(raw));}
    catch(error){alert('بازیابی پشتیبان انجام نشد: '+error.message);}
}
function restoreBackupObject(snapshot){
    if(!snapshot || snapshot.schema!==BACKUP_SCHEMA || snapshot.version!==BACKUP_VERSION ||
        !snapshot.entries || typeof snapshot.entries!=='object' || Array.isArray(snapshot.entries))
        throw Error('ساختار یا نسخه فایل پشتیبان معتبر نیست.');
    if(new Blob([JSON.stringify(snapshot)]).size>BACKUP_MAX_BYTES)
        throw Error('فایل پشتیبان بیش از حد بزرگ است.');
    const keys=Object.keys(snapshot.entries);
    if(!keys.length || keys.length>10000 || keys.some(k=>!isUserBackupKey(k) || typeof snapshot.entries[k]!=='string'))
        throw Error('کلیدهای ذخیره‌شده معتبر نیستند.');
    // Parse all JSON first, before touching user data.
    for(const key of keys)JSON.parse(snapshot.entries[key]);
    const importedSymbols=(()=>{try{return JSON.parse(snapshot.entries['neowave-symbols-v1']||'{}').added?.length||0;}catch{return 0;}})();
    const preview='تاریخ پشتیبان: '+(snapshot.createdAt||'نامشخص')+'\nبخش‌های ذخیره‌شده: '+keys.length+'\nنمادهای افزوده‌شده: '+importedSymbols+'\n\nاطلاعات فعلی برنامه جایگزین شوند؟';
    if(!confirm(preview))return false;
    const previous={};
    for(let i=0;i<localStorage.length;i++){
        const key=localStorage.key(i);
        if(isUserBackupKey(key))previous[key]=localStorage.getItem(key);
    }
    try{
        for(const key of Object.keys(previous))localStorage.removeItem(key);
        for(const key of keys)localStorage.setItem(key,snapshot.entries[key]);
    }catch(error){
        // Best-effort transaction rollback if quota or another storage failure occurs.
        for(const key of keys){try{localStorage.removeItem(key);}catch{}}
        let rollbackFailed=false;
        for(const [key,value] of Object.entries(previous)){
            try{localStorage.setItem(key,value);}catch{rollbackFailed=true;}
        }
        throw Error(rollbackFailed?'بازیابی و بازگردانی قبلی ناقص ماند؛ از پشتیبان خارجی استفاده کن.':'فضای ذخیره‌سازی کافی نیست؛ اطلاعات قبلی بازگردانده شد.');
    }
    alert('پشتیبان بازیابی شد. برنامه برای بارگذاری داده‌ها دوباره باز می‌شود.');
    location.reload();
    return true;
}
document.addEventListener('DOMContentLoaded',()=>{
    document.getElementById('backupAll').onclick=backupExport;
    document.getElementById('restoreAll').onclick=backupRestore;
    const file=document.createElement('input');
    file.type='file';file.accept='.json,application/json';file.hidden=true;file.id='backupFile';
    file.onchange=async()=>{
        const chosen=file.files[0];file.value='';if(!chosen)return;
        if(chosen.size>20000000){alert('فایل پشتیبان بیش از حد بزرگ است.');return;}
        beginBackupImport();receiveBackupPart(await chosen.text());finishBackupImport();
    };
    document.body.appendChild(file);
});
