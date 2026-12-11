// API timestamps are Unix seconds. Format in Vietnam time, never the device zone.
const vietnamTime=new Intl.DateTimeFormat('vi-VN',{
  timeZone:'Asia/Ho_Chi_Minh',hourCycle:'h23',
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'
});
export function formatTimestamp(seconds){
  if(seconds===null||seconds===undefined||seconds==='')return '—';
  const value=Number(seconds);
  if(!Number.isFinite(value))return '—';
  const date=new Date(value*1000);
  if(!Number.isFinite(date.getTime()))return '—';
  const parts=Object.fromEntries(vietnamTime.formatToParts(date).map(part=>[part.type,part.value]));
  return `${parts.hour}:${parts.minute} ${parts.day}/${parts.month}/${parts.year}`;
}
