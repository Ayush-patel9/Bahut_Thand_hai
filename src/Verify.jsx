import {useEffect,useState} from 'react';
import {Button} from './ui.jsx';
import { msg, t, tm } from './i18n.mjs';

export function DriverCode({code}) {
  const [image,setImage]=useState('');
  useEffect(()=>{
    let active=true;
    import('qrcode').then(({default:qr})=>qr.toDataURL(code,{scale:6})).then(url=>{if(active)setImage(url)});
    return ()=>{active=false};
  },[code]);
  return <details><summary>{t("Show handoff QR")}</summary>
    {image && <img src={image} width="174" height="174" alt={t("Delivery verification QR")}/>}
    <code style={{display:'block'}}>{code}</code></details>;
}

export function ScanCode(){
  const [code,setCode]=useState('');
  const [notice,setNotice]=useState('');
  async function scan(e){
    const file=e.target.files[0];
    if(!file)return;
    try{
      const {default:decode}=await import('jsqr');
      const bitmap=await createImageBitmap(file);
      const scale=Math.min(1,1200/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement('canvas');
      canvas.width=bitmap.width*scale;
      canvas.height=bitmap.height*scale;
      const ctx=canvas.getContext('2d');
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      bitmap.close();
      const pixels=ctx.getImageData(0,0,canvas.width,canvas.height);
      const result=decode(pixels.data,pixels.width,pixels.height);
      if(!/^[a-f0-9]{12}$/.test(result?.data))throw Error();
      setCode(result.data);
      setNotice(msg('Code read. Verify the count before saving.'));
    }catch{setCode('');setNotice(msg('Could not read the image. Enter the driver code manually.'))}
  }
  return <><label>{t("Scan a photo of the driver QR")}<input type="file" accept="image/*" capture="environment" onChange={scan}/></label>
    <label>{t("Driver code")}<input name="handoff" value={code} required pattern="[a-f0-9]{12}" onChange={e=>setCode(e.target.value.trim().toLowerCase())}/></label>
    <small role="status">{tm(notice)}</small></>;
}

export function Passkey({id,register=false}){
  const [notice,setNotice]=useState('');
  async function run(){
    const mode=register?'register':'login';
    const call=async fields=>{
      const response=await fetch('/api/workspaces/'+id+'/passkey',{method:'POST',
        headers:{'Content-Type':'application/json',authorization:'Bearer '+sessionStorage.getItem('access-'+id)},
        body:JSON.stringify({mode,...fields})});
      const data=await response.json();
      if(!response.ok)throw Error(data.error);
      return data;
    };
    try{
      const {startRegistration,startAuthentication}=await import('@simplewebauthn/browser');
      const {options,nonce}=await call({});
      const response=await (register?startRegistration:startAuthentication)({optionsJSON:options});
      const {key}=await call({response,nonce});
      sessionStorage.setItem('access-'+id,key);
      location.hash='workspace='+id;
      location.reload();
    }catch(e){setNotice(e.message)}
  }
  return <div>{register && <p>{t("Enrolling replaces this invitation. Save the drive URL and use your passkey for future sign-ins.")}</p>}
    <Button onClick={run}>{register?t('Protect my role with a passkey'):t('Sign in with passkey')}</Button>
    <small role="status">{tm(notice)}</small></div>;
}
