export const planError=(code,message)=>Object.assign(new Error(message),{code});
export function docPath(path){const p=typeof path==='string'?path.split('/'):[];return p.length>0&&p.length%2===0&&p.every(x=>x&&!/^[.]{1,2}$/.test(x)&&!/[\u0000-\u001f]/.test(x));}
